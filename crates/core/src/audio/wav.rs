//! Reading WAV files, for `stenna-cli transcribe` and file replay.

use std::io;
use std::path::Path;

use super::resample::{Resampler, downmix};

/// A WAV file's audio as interleaved f32 samples.
#[derive(Debug, Clone, PartialEq)]
pub struct Wav {
    pub sample_rate: u32,
    pub channels: u16,
    pub samples: Vec<f32>,
}

impl Wav {
    /// Reads PCM (8–32 bit) or float WAV through the shared Symphonia decoder.
    pub fn read(path: &Path) -> io::Result<Self> {
        let mut sample_rate = 0;
        let mut channels = 0;
        let mut samples = Vec::new();
        super::decode::decode(path, &mut |block| {
            sample_rate = block.rate.get();
            channels = block.channels.get();
            samples.extend_from_slice(block.samples);
            Ok(())
        })
        .map_err(|error| io::Error::other(error.to_string()))?;
        if sample_rate == 0 || channels == 0 {
            return Err(io::Error::new(
                io::ErrorKind::InvalidData,
                "audio file has no samples",
            ));
        }
        Ok(Self {
            sample_rate,
            channels,
            samples,
        })
    }

    /// Mixed down to mono and resampled to `rate`.
    pub fn mono(&self, rate: u32) -> Vec<f32> {
        let mut mono = Vec::with_capacity(self.samples.len() / usize::from(self.channels));
        downmix(&self.samples, usize::from(self.channels), &mut mono);
        let mut resampler = Resampler::new(self.sample_rate, rate);
        let mut out = Vec::with_capacity(mono.len());
        resampler.process(&mono, &mut out);
        resampler.flush(&mut out);
        out
    }
}
