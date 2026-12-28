//! The settings in effect, and the only way to change them (ARCHITECTURE
//! D17).
//!
//! One change from the window and an import of many go the same way. The new
//! settings are worked out beside the old ones, the system is asked for any
//! new shortcuts, and the file is saved. Only then do they take effect. A
//! value that cannot be used keeps the old one, and [`Refused`] says why. A
//! save that fails changes nothing, and gives new shortcuts back.

use std::collections::HashSet;
use std::path::{Path, PathBuf};

use serde::Deserialize;
use stenna_core::Command;
use stenna_core::calendar::CalendarSource;
use stenna_core::models::{self, Pack};
use stenna_core::notes::TemplateId;
use stenna_core::notes::templates::Template;
#[cfg(test)]
use ts_rs::TS;

use crate::hotkeys::Shortcuts;
use crate::modes::{DictationMode, LanguageModel};
use crate::settings::{
    self, CalendarChoice, CalendarLinks, MOBILE, OWN_SHORTCUT, ObsidianSettings, OverlayAt,
    PasteWith, PerShortcut, SecretUrl, Settings, Shortcut,
};
use crate::settings_bundle::{ImportStrategy, ImportedModes, SettingsBundle, import_modes};
use crate::views::{ShortcutName, SpeechModel};

/// A preference the window may set directly. A new shortcut and the export
/// folder have their own commands, which check or ask for the value.
#[derive(Debug, Clone, Deserialize)]
#[cfg_attr(test, derive(TS))]
#[serde(tag = "kind", rename_all = "camelCase")]
#[cfg_attr(test, ts(export, export_to = "../../src/bindings.ts"))]
pub enum SettingChange {
    Mic {
        device: Option<String>,
    },
    Output {
        device: Option<String>,
    },
    ExportOff,
    Calendar {
        choice: CalendarChoice,
    },
    CalendarFileOff,
    CalendarUrl {
        #[cfg_attr(test, ts(type = "string"))]
        url: SecretUrl,
    },
    /// The whole Obsidian section, checked together.
    Obsidian {
        on: bool,
        vault: String,
        folder: String,
        name: String,
        template: Option<String>,
        create: bool,
        transcript: bool,
    },
    NotesModel {
        language: Option<LanguageModel>,
    },
    OllamaUrl {
        url: String,
    },
    AutoNotes {
        on: bool,
    },
    CommandModel {
        language: Option<LanguageModel>,
    },
    NotesTemplate {
        #[cfg_attr(test, ts(type = "string"))]
        template: TemplateId,
    },
    DefaultShortcut {
        which: ShortcutName,
    },
    PlaybackSpeed {
        percent: u16,
    },
    Chimes {
        on: bool,
    },
    ConsentReminder {
        on: bool,
    },
    CheckUpdates {
        on: bool,
    },
    ReleaseWindowMemory {
        on: bool,
    },
    PasteWith {
        with: PasteWith,
    },
    SetPasteApp {
        app: String,
        with: PasteWith,
    },
    RemovePasteApp {
        app: String,
    },
    PasteSpace {
        on: bool,
    },
    PasteEnter {
        on: bool,
    },
    DictationOverlay {
        on: bool,
    },
    OverlayAt {
        at: OverlayAt,
    },
    UnloadSpeechModel {
        minutes: Option<u16>,
    },
    /// One that is not downloaded is used once it is, while the one in use
    /// works meanwhile.
    SpeechModel {
        speech: SpeechModel,
    },
    /// Adds the mode if no mode has its id.
    SaveMode {
        mode: DictationMode,
    },
    DeleteMode {
        id: u32,
    },
    /// Makes an app use a mode, and no other.
    GiveApp {
        app: String,
        mode: u32,
    },
    /// Makes an app use Everyday again.
    TakeApp {
        app: String,
    },
    KeepPickedMode {
        on: bool,
    },
    RecordDictationInMeeting {
        on: bool,
    },
    SetupCompleted {
        done: bool,
    },
}

/// Any preference edit. The ones beside [`Self::Page`] are only made in
/// Rust, so the window can never name a path.
#[derive(Debug, Clone)]
pub enum Change {
    Page(SettingChange),
    ExportFolder(PathBuf),
    CalendarFile(PathBuf),
    Shortcut(Shortcut, String),
    /// Switches to a speech model whose download has finished, if it is
    /// still the one waited for.
    ActivatePendingSpeech(models::SpeechModel),
}

impl From<SettingChange> for Change {
    fn from(change: SettingChange) -> Self {
        Self::Page(change)
    }
}

/// Why the last value given for a setting was refused, shown beside it.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct Refused {
    pub shortcuts: PerShortcut<Option<String>>,
    pub obsidian: Option<String>,
    /// The calendar link was not valid, or could not be saved.
    pub calendar_link: Option<String>,
}

/// What a change depends on besides the settings.
pub struct Facts<'a> {
    pub installed: &'a [Pack],
    pub templates: &'a [Template],
    /// The speech model to switch to once it has downloaded.
    pub pending_speech: Option<models::SpeechModel>,
}

/// What follows from a change that took effect.
#[derive(Debug, Default, PartialEq, Eq)]
pub struct Applied {
    /// What the engine must be told.
    pub commands: Vec<Command>,
    /// Where calendar events now come from, if that changed.
    pub calendar: Option<CalendarSource>,
    /// Audio that is playing must carry on at the new speed.
    pub playback_speed_changed: bool,
    /// Replaces [`Facts::pending_speech`].
    pub pending_speech: Option<models::SpeechModel>,
}

/// What follows from an import that took effect.
#[derive(Debug)]
pub struct Imported {
    pub applied: Applied,
    pub modes: ImportedModes,
    /// The imported speech model, if it is not downloaded yet.
    pub download: Option<Pack>,
}

/// Settings worked out but not in effect yet.
struct Proposal {
    settings: Settings,
    links: CalendarLinks,
    refused: Refused,
    /// Shortcuts to ask the system for.
    keys: Vec<(Shortcut, String)>,
    pending_speech: Option<models::SpeechModel>,
}

#[derive(Debug)]
pub struct Preferences {
    settings: Settings,
    links: CalendarLinks,
    refused: Refused,
    settings_path: PathBuf,
    links_path: PathBuf,
}

impl Preferences {
    /// Takes the settings as they were read from the data folder `root`.
    pub fn new(settings: Settings, links: CalendarLinks, refused: Refused, root: &Path) -> Self {
        Self {
            settings,
            links,
            refused,
            settings_path: settings::path(root),
            links_path: settings::calendar_links_path(root),
        }
    }

    pub fn settings(&self) -> &Settings {
        &self.settings
    }

    pub fn links(&self) -> &CalendarLinks {
        &self.links
    }

    pub fn refused(&self) -> &Refused {
        &self.refused
    }

    /// Starts a test from settings that no change made.
    #[cfg(test)]
    pub fn edit(&mut self, f: impl FnOnce(&mut Settings)) {
        f(&mut self.settings);
    }

    /// Makes one change and saves it. An error means nothing changed.
    pub fn change(
        &mut self,
        change: Change,
        facts: &Facts<'_>,
        shortcuts: Option<&mut dyn Shortcuts>,
    ) -> Result<Applied, String> {
        let mut next = self.propose(facts);
        match change {
            Change::Page(change) => next.set(change, facts)?,
            Change::ExportFolder(folder) => next.settings.export_folder = Some(folder),
            Change::CalendarFile(file) => {
                next.settings.calendar_file = Some(file);
                next.refused.calendar_link = None;
            }
            Change::Shortcut(which, keys) => next.keys.push((which, keys)),
            Change::ActivatePendingSpeech(speech) => {
                if facts.pending_speech == Some(speech)
                    && facts.installed.contains(&Pack::Speech(speech))
                {
                    next.use_speech(speech.id(), facts);
                }
            }
        }
        self.commit(next, shortcuts)
    }

    /// Takes the settings, the modes or both from an export, and saves them.
    /// An error means nothing changed. `reserved_modes` are mode ids that
    /// recent dictations still name.
    pub fn import(
        &mut self,
        bundle: &SettingsBundle,
        include_settings: bool,
        modes: Option<ImportStrategy>,
        facts: &Facts<'_>,
        reserved_modes: &HashSet<u32>,
        shortcuts: Option<&mut dyn Shortcuts>,
    ) -> Result<Imported, String> {
        let mut next = self.propose(facts);
        let mut download = None;
        if include_settings && let Some(incoming) = bundle.overlay_settings(&self.settings)? {
            download = next.take(incoming, facts);
        }
        let modes = match (modes, &bundle.modes) {
            (Some(strategy), Some(modes)) => {
                import_modes(&mut next.settings.modes, modes, strategy, reserved_modes)
            }
            _ => ImportedModes::default(),
        };
        Ok(Imported {
            applied: self.commit(next, shortcuts)?,
            modes,
            download,
        })
    }

    fn propose(&self, facts: &Facts<'_>) -> Proposal {
        Proposal {
            settings: self.settings.clone(),
            links: self.links.clone(),
            refused: self.refused.clone(),
            keys: Vec::new(),
            pending_speech: facts.pending_speech,
        }
    }

    /// Asks the system for new shortcuts, saves, and only then puts `next`
    /// into effect.
    fn commit(
        &mut self,
        mut next: Proposal,
        mut shortcuts: Option<&mut dyn Shortcuts>,
    ) -> Result<Applied, String> {
        let before = self.ask_for_keys(&mut next, &mut shortcuts);
        if next.settings != self.settings
            && let Err(error) = next.settings.save(&self.settings_path)
        {
            if let Some(shortcuts) = shortcuts {
                self.give_back(&before, shortcuts);
            }
            return Err(format!("Could not save settings: {error}"));
        }
        // No change writes both files, so this never leaves half of one.
        if next.links != self.links
            && let Err(error) = next.links.save(&self.links_path)
        {
            next.links = self.links.clone();
            next.refused.calendar_link = Some(format!("could not save calendar link: {error}"));
        }
        let commands = commands(&self.settings, &next.settings);
        let source = next.settings.calendar_source(&next.links);
        let calendar = (source != self.settings.calendar_source(&self.links)).then_some(source);
        if let Some(source) = &calendar {
            log::info!("calendar source: {source:?}");
        }
        let playback_speed_changed = next.settings.playback_speed != self.settings.playback_speed;
        self.settings = next.settings;
        self.links = next.links;
        self.refused = next.refused;
        Ok(Applied {
            commands,
            calendar,
            playback_speed_changed,
            pending_speech: next.pending_speech,
        })
    }

    /// Registers the shortcuts `next` wants. One the system refuses (usually
    /// because another app owns it) keeps its old keys. Returns the shortcuts
    /// asked for, and whether each had working keys before.
    fn ask_for_keys(
        &self,
        next: &mut Proposal,
        shortcuts: &mut Option<&mut dyn Shortcuts>,
    ) -> Vec<(Shortcut, bool)> {
        let mut wanted = Vec::new();
        for (which, keys) in std::mem::take(&mut next.keys) {
            if !OWN_SHORTCUT && shortcuts.is_none() {
                // The desktop owns the shortcuts, so there is none to register.
                *next.settings.hotkey_mut(which) = keys;
                continue;
            }
            match settings::validate_shortcut(&keys) {
                Ok(_) => wanted.push((which, keys)),
                Err(error) => {
                    *next.refused.shortcuts.get_mut(which) =
                        Some(format!("{keys} is invalid: {error}."));
                }
            }
        }
        if wanted.is_empty() {
            return Vec::new();
        }
        let Some(shortcuts) = shortcuts else {
            for (which, keys) in wanted {
                *next.refused.shortcuts.get_mut(which) = Some(format!(
                    "{keys} is unavailable: global shortcuts are unavailable."
                ));
            }
            return Vec::new();
        };
        let asked: Vec<_> = wanted
            .iter()
            .map(|(which, k)| (*which, k.as_str()))
            .collect();
        let before = wanted
            .iter()
            .map(|(which, _)| (*which, shortcuts.is_registered(*which)))
            .collect();
        let errors = shortcuts.set_all(&asked);
        for (which, keys) in wanted {
            let refused = next.refused.shortcuts.get_mut(which);
            let Some(error) = errors.get(which) else {
                log::info!("{} is now {keys}", which.name());
                *refused = None;
                *next.settings.hotkey_mut(which) = keys;
                continue;
            };
            log::error!("{keys} unavailable: {error}");
            let kept = if shortcuts.is_registered(which) {
                format!(" Still using {}.", self.settings.hotkey(which))
            } else {
                String::new()
            };
            *refused = Some(format!("{keys} is unavailable: {error}.{kept}"));
        }
        before
    }

    /// Registers the old keys again, as the new ones could not be saved. All
    /// the new ones go first, since they may include another's old keys. One
    /// that had no working keys gets none, or it could take another's.
    fn give_back(&mut self, before: &[(Shortcut, bool)], shortcuts: &mut dyn Shortcuts) {
        for &(which, _) in before {
            shortcuts.release(which);
        }
        for &(which, _) in before.iter().filter(|(_, worked)| *worked) {
            let keys = self.settings.hotkey(which);
            if let Err(error) = shortcuts.set(which, keys) {
                log::error!("could not go back to {keys}: {error}");
                *self.refused.shortcuts.get_mut(which) =
                    Some(format!("{keys} is unavailable: {error}."));
            }
        }
    }
}

impl Proposal {
    /// Makes one change from the window. An error refuses it.
    fn set(&mut self, change: SettingChange, facts: &Facts<'_>) -> Result<(), String> {
        let new = &mut self.settings;
        match change {
            SettingChange::Mic { device } => new.mic = device,
            SettingChange::Output { device } => new.output = device,
            SettingChange::ExportOff => new.export_folder = None,
            SettingChange::Calendar { choice } => {
                new.calendar = choice;
                self.refused.calendar_link = None;
            }
            SettingChange::CalendarFileOff => {
                new.calendar_file = None;
                self.refused.calendar_link = None;
            }
            SettingChange::CalendarUrl { url } => self.use_link(&url),
            SettingChange::Obsidian {
                on,
                vault,
                folder,
                name,
                template,
                create,
                transcript,
            } => self.use_obsidian(ObsidianSettings {
                on,
                vault,
                folder,
                name,
                template,
                create_on_record: create,
                include_transcript: transcript,
            }),
            SettingChange::NotesModel { language } => new.notes_model = language,
            SettingChange::OllamaUrl { url } => {
                new.ollama_url = settings::normalize_ollama_url(&url, MOBILE);
            }
            SettingChange::AutoNotes { on } => new.auto_notes = on,
            SettingChange::CommandModel { language } => new.command_model = language,
            SettingChange::NotesTemplate { template } => new.notes_template = template.to_string(),
            SettingChange::DefaultShortcut { which } => {
                let which = Shortcut::from(which);
                self.keys.push((which, which.default_keys().to_owned()));
            }
            SettingChange::PlaybackSpeed { percent } => new.playback_speed = percent,
            SettingChange::Chimes { on } => new.chimes = on,
            SettingChange::ConsentReminder { on } => new.consent_reminder = on,
            SettingChange::CheckUpdates { on } => new.check_updates = on,
            SettingChange::ReleaseWindowMemory { on } => new.release_window_memory = on,
            SettingChange::PasteWith { with } => new.paste_with = with,
            SettingChange::SetPasteApp { app, with } => new.set_paste_app(&app, with),
            SettingChange::RemovePasteApp { app } => new.remove_paste_app(&app),
            SettingChange::PasteSpace { on } => new.paste_space = on,
            SettingChange::PasteEnter { on } => new.paste_enter = on,
            SettingChange::DictationOverlay { on } => new.dictation_overlay = on,
            SettingChange::OverlayAt { at } => new.overlay_at = at,
            SettingChange::UnloadSpeechModel { minutes } => new.unload_speech_model = minutes,
            SettingChange::SpeechModel { speech } => {
                self.use_speech(models::SpeechModel::from(speech).id(), facts);
            }
            SettingChange::SaveMode { mode } => new.modes.save(mode)?,
            SettingChange::DeleteMode { id } => new.modes.delete(id),
            SettingChange::GiveApp { app, mode } => new.modes.give_app(&app, mode),
            SettingChange::TakeApp { app } => new.modes.take_app(&app),
            SettingChange::KeepPickedMode { on } => new.modes.keep_picked = on,
            SettingChange::RecordDictationInMeeting { on } => new.record_dictation_in_meeting = on,
            SettingChange::SetupCompleted { done } => new.setup_completed = done,
        }
        Ok(())
    }

    /// Takes a whole file of settings. Returns the speech model to download,
    /// if it is not installed.
    fn take(&mut self, incoming: Settings, facts: &Facts<'_>) -> Option<Pack> {
        let old = std::mem::replace(&mut self.settings, incoming);
        let new = &mut self.settings;
        if let Some(url) = new.ollama_url.take() {
            new.ollama_url = settings::normalize_ollama_url(&url, MOBILE);
        }
        let template = new.notes_template();
        if !facts.templates.iter().any(|listed| listed.id == template) {
            new.notes_template = TemplateId::default().to_string();
        }
        for which in Shortcut::ALL {
            if new.hotkey(which) != old.hotkey(which) {
                let keys = std::mem::replace(new.hotkey_mut(which), old.hotkey(which).to_owned());
                self.keys.push((which, keys));
            }
        }
        let obsidian = std::mem::replace(&mut new.obsidian, old.obsidian);
        let speech = std::mem::replace(&mut new.speech_model, old.speech_model);
        self.use_obsidian(obsidian);
        // Imported settings end an earlier wait for a download.
        self.pending_speech = None;
        if speech == self.settings.speech_model {
            return None;
        }
        let pack = Pack::Speech(speech.parse().unwrap_or_default());
        self.use_speech(&speech, facts);
        (!facts.installed.contains(&pack)).then_some(pack)
    }

    /// Uses the speech model `id`. One that is not downloaded waits, as long
    /// as the one in use works.
    fn use_speech(&mut self, id: &str, facts: &Facts<'_>) {
        let installed = |speech| facts.installed.contains(&Pack::Speech(speech));
        let wanted = id.parse().unwrap_or_default();
        if installed(wanted) || !installed(self.settings.speech_model()) {
            self.pending_speech = None;
            id.clone_into(&mut self.settings.speech_model);
        } else {
            self.pending_speech = Some(wanted);
        }
    }

    fn use_obsidian(&mut self, next: ObsidianSettings) {
        self.refused.obsidian = next.setup().err();
        if self.refused.obsidian.is_none() {
            self.settings.obsidian = next;
        }
    }

    /// Reads calendar events from `url`. Blank forgets the link.
    fn use_link(&mut self, url: &SecretUrl) {
        self.refused.calendar_link = None;
        let url = url.as_str().trim();
        if url.is_empty() {
            self.links.url = None;
            return;
        }
        match stenna_core::calendar::validate_url(url) {
            Ok(valid) => self.links.url = Some(valid),
            Err(error) => self.refused.calendar_link = Some(error.to_string()),
        }
    }
}

/// What the engine must be told when `old` becomes `new`. New devices apply
/// from the next recording; playback reads the output each time it starts.
fn commands(old: &Settings, new: &Settings) -> Vec<Command> {
    let mut commands = Vec::new();
    if new.devices() != old.devices() {
        log::info!("devices: mic {:?}, output {:?}", new.mic, new.output);
        commands.push(Command::UseDevices(new.devices()));
    }
    let notes = new.notes_setup();
    if notes != old.notes_setup() {
        commands.push(Command::UseNotes(notes));
    }
    let obsidian = new.obsidian_setup();
    if obsidian != old.obsidian_setup() {
        log::info!(
            "Obsidian notes: {}",
            if obsidian.is_some() { "on" } else { "off" }
        );
        commands.push(Command::UseObsidian(obsidian));
    }
    if new.unload_speech_model != old.unload_speech_model {
        commands.push(Command::KeepSpeechModel(new.keep_speech_model()));
    }
    if new.speech_model() != old.speech_model() {
        log::info!("speech model: {}", new.speech_model());
        commands.push(Command::UseSpeechModel(new.speech_model()));
    }
    if new.record_dictation_in_meeting != old.record_dictation_in_meeting {
        log::info!(
            "record dictation in meeting: {}",
            new.record_dictation_in_meeting
        );
        commands.push(Command::RecordDictationInMeeting(
            new.record_dictation_in_meeting,
        ));
    }
    commands
}

#[cfg(test)]
mod tests {
    use std::cell::RefCell;
    use std::fs;

    use global_hotkey::hotkey::HotKey;
    use stenna_core::models::SpeechModel as Speech;

    use super::*;
    use crate::hotkeys::apply_shortcut_batch;
    use crate::modes::Runner;
    use crate::settings::parse_hotkey;
    use crate::settings_bundle::ExportSelection;

    const READY: &[Pack] = &[Pack::Speech(Speech::ParakeetUltra)];

    fn preferences() -> (tempfile::TempDir, Preferences) {
        let dir = tempfile::tempdir().unwrap();
        let preferences = Preferences::new(
            Settings::default(),
            CalendarLinks::default(),
            Refused::default(),
            dir.path(),
        );
        (dir, preferences)
    }

    fn facts(installed: &[Pack]) -> Facts<'_> {
        Facts {
            installed,
            templates: &[],
            pending_speech: None,
        }
    }

    /// Makes a change that needs no shortcuts and can be saved.
    fn change(preferences: &mut Preferences, change: impl Into<Change>) -> Applied {
        preferences
            .change(change.into(), &facts(READY), None)
            .unwrap()
    }

    fn mic(name: &str) -> SettingChange {
        SettingChange::Mic {
            device: Some(name.into()),
        }
    }

    /// An export of `settings`, with their modes.
    fn bundle(settings: &Settings) -> SettingsBundle {
        let selection = ExportSelection {
            settings: true,
            modes: false,
            word_list: false,
        };
        let mut bundle = SettingsBundle::build(&selection, settings, None, None, &[]).unwrap();
        bundle.modes = Some(settings.modes.clone());
        bundle
    }

    fn import(
        preferences: &mut Preferences,
        settings: &Settings,
        installed: &[Pack],
        shortcuts: Option<&mut dyn Shortcuts>,
    ) -> Result<Imported, String> {
        preferences.import(
            &bundle(settings),
            true,
            None,
            &facts(installed),
            &HashSet::new(),
            shortcuts,
        )
    }

    fn saved(dir: &tempfile::TempDir) -> Settings {
        let (saved, problem) = Settings::load(&settings::path(dir.path()));
        assert_eq!(problem, None);
        saved
    }

    /// Makes every save fail, until [`unblock`].
    fn block(file: &Path) {
        let _ = fs::remove_file(file);
        fs::create_dir(file).unwrap();
    }

    fn unblock(file: &Path) {
        fs::remove_dir(file).unwrap();
    }

    /// A system where other apps own some keys already.
    #[derive(Default)]
    struct System {
        taken: &'static [&'static str],
        /// The keys Stenna has.
        keys: PerShortcut<Option<HotKey>>,
    }

    impl System {
        /// Stenna has all the keys in `settings`.
        fn with(settings: &Settings, taken: &'static [&'static str]) -> Self {
            let mut system = Self {
                taken,
                ..Self::default()
            };
            for which in Shortcut::ALL {
                system.set(which, settings.hotkey(which)).unwrap();
            }
            system
        }

        fn has(&self, which: Shortcut, keys: &str) -> bool {
            *self.keys.get(which) == Some(parse_hotkey(keys).unwrap())
        }
    }

    impl Shortcuts for System {
        fn set(&mut self, which: Shortcut, text: &str) -> Result<(), String> {
            match self.set_all(&[(which, text)]).get_mut(which).take() {
                Some(error) => Err(error),
                None => Ok(()),
            }
        }

        fn set_all(&mut self, changes: &[(Shortcut, &str)]) -> PerShortcut<Option<String>> {
            let held: HashSet<HotKey> = Shortcut::ALL
                .into_iter()
                .filter_map(|which| *self.keys.get(which))
                .chain(self.taken.iter().map(|keys| parse_hotkey(keys).unwrap()))
                .collect();
            let held = RefCell::new(held);
            apply_shortcut_batch(
                &mut self.keys,
                |_| true,
                |keys| {
                    let free = held.borrow_mut().insert(keys);
                    free.then_some(()).ok_or_else(|| "taken".into())
                },
                |keys| {
                    held.borrow_mut().remove(&keys);
                    Ok(())
                },
                changes,
            )
        }

        fn release(&mut self, which: Shortcut) {
            *self.keys.get_mut(which) = None;
        }

        fn is_registered(&self, which: Shortcut) -> bool {
            self.keys.get(which).is_some()
        }
    }

    fn record(keys: &str) -> Change {
        Change::Shortcut(Shortcut::Record, keys.into())
    }

    #[test]
    fn a_change_is_saved_and_the_engine_told_only_what_changed() {
        let (dir, mut p) = preferences();
        let applied = change(&mut p, mic("Headset"));
        assert_eq!(
            applied.commands,
            [Command::UseDevices(p.settings().devices())]
        );
        assert_eq!(change(&mut p, mic("Headset")).commands, []);

        change(
            &mut p,
            SettingChange::NotesModel {
                language: Some(LanguageModel {
                    runs_on: Runner::Ollama,
                    model: "qwen3.5:2b".into(),
                    thinking: None,
                }),
            },
        );
        let url = |url: &str| SettingChange::OllamaUrl { url: url.into() };
        let applied = change(&mut p, url("100.64.0.5:11434"));
        assert_eq!(
            p.settings().ollama_url.as_deref(),
            Some("http://100.64.0.5:11434")
        );
        assert_eq!(
            applied.commands,
            [Command::UseNotes(p.settings().notes_setup())]
        );
        // The same address again, now with its scheme, is no change.
        let applied = change(&mut p, url("http://100.64.0.5:11434"));
        assert_eq!(applied.commands, []);
        assert_eq!(&saved(&dir), p.settings());
        assert_eq!(p.settings().mic.as_deref(), Some("Headset"));
    }

    #[test]
    fn a_change_that_cannot_be_saved_changes_nothing() {
        let (dir, mut p) = preferences();
        let file = settings::path(dir.path());
        block(&file);
        let before = p.settings().clone();
        let error = p
            .change(mic("Headset").into(), &facts(READY), None)
            .unwrap_err();
        assert!(error.starts_with("Could not save settings"), "{error}");
        assert_eq!(p.settings(), &before);

        let incoming = Settings {
            mic: Some("Headset".into()),
            chimes: true,
            ..Settings::default()
        };
        assert!(import(&mut p, &incoming, READY, None).is_err());
        assert_eq!(p.settings(), &before);

        // Once it can be saved, the engine still hears of it.
        unblock(&file);
        let commands = import(&mut p, &incoming, READY, None)
            .unwrap()
            .applied
            .commands;
        assert_eq!(commands, [Command::UseDevices(p.settings().devices())]);
        assert_eq!(saved(&dir).mic.as_deref(), Some("Headset"));
    }

    #[test]
    fn a_refused_shortcut_leaves_the_old_one_working_and_saved() {
        let (dir, mut p) = preferences();
        let mut system = System {
            taken: &["Ctrl+Alt+F8", "Ctrl+Alt+F9"],
            ..System::default()
        };
        p.change(record("Ctrl+Alt+F7"), &facts(READY), Some(&mut system))
            .unwrap();
        let refused = |p: &Preferences, system: &System| {
            assert_eq!(p.settings().hotkey, "Ctrl+Alt+F7");
            assert!(system.has(Shortcut::Record, "Ctrl+Alt+F7"));
            assert_eq!(saved(&dir).hotkey, "Ctrl+Alt+F7");
            let error = p.refused().shortcuts.record.clone().unwrap();
            assert!(error.ends_with("Still using Ctrl+Alt+F7."), "{error}");
        };
        p.change(record("Ctrl+Alt+F8"), &facts(READY), Some(&mut system))
            .unwrap();
        refused(&p, &system);

        // Choosing the working keys again clears the message.
        p.change(record("Ctrl+Alt+F7"), &facts(READY), Some(&mut system))
            .unwrap();
        assert_eq!(p.refused().shortcuts.record, None);

        // An import keeps them too, and its other settings still apply.
        let incoming = Settings {
            hotkey: "Ctrl+Alt+F9".into(),
            chimes: true,
            ..Settings::default()
        };
        import(&mut p, &incoming, READY, Some(&mut system)).unwrap();
        refused(&p, &system);
        assert!(saved(&dir).chimes);

        // Keys that are no shortcut never reach the system or the file.
        p.change(record("nonsense"), &facts(READY), Some(&mut system))
            .unwrap();
        assert_eq!(saved(&dir).hotkey, "Ctrl+Alt+F7");
        assert!(system.has(Shortcut::Record, "Ctrl+Alt+F7"));
        assert!(p.refused().shortcuts.record.is_some());
    }

    #[test]
    fn a_refused_shortcut_is_not_saved_even_when_none_works() {
        let (dir, mut p) = preferences();
        let mut system = System {
            taken: &["Ctrl+Alt+F9"],
            ..System::default()
        };
        p.change(record("Ctrl+Alt+F9"), &facts(READY), Some(&mut system))
            .unwrap();
        assert_eq!(p.settings().hotkey, Shortcut::Record.default_keys());
        assert_eq!(saved(&dir).hotkey, Shortcut::Record.default_keys());
        assert!(p.refused().shortcuts.record.is_some());
    }

    #[test]
    fn a_shortcut_that_cannot_be_saved_is_given_back() {
        let (dir, mut p) = preferences();
        let mut system = System::default();
        p.change(record("Ctrl+Alt+F7"), &facts(READY), Some(&mut system))
            .unwrap();
        block(&settings::path(dir.path()));

        let single = p.change(record("Ctrl+Alt+F8"), &facts(READY), Some(&mut system));
        assert!(single.is_err());
        assert_eq!(p.settings().hotkey, "Ctrl+Alt+F7");
        assert!(system.has(Shortcut::Record, "Ctrl+Alt+F7"));

        let incoming = Settings {
            hotkey: "Ctrl+Alt+F8".into(),
            ..Settings::default()
        };
        assert!(import(&mut p, &incoming, READY, Some(&mut system)).is_err());
        assert_eq!(p.settings().hotkey, "Ctrl+Alt+F7");
        assert!(system.has(Shortcut::Record, "Ctrl+Alt+F7"));

        // With no old keys to go back to, the new ones are still given up.
        system.taken = &["Ctrl+Alt+F7"];
        system.release(Shortcut::Record);
        let single = p.change(record("Ctrl+Alt+F8"), &facts(READY), Some(&mut system));
        assert!(single.is_err());
        assert!(!system.is_registered(Shortcut::Record));
    }

    /// Settings with these keys to record, pause and mark.
    fn with_keys([record, pause, mark]: [&str; 3]) -> Settings {
        Settings {
            hotkey: record.into(),
            pause_hotkey: pause.into(),
            mark_hotkey: mark.into(),
            ..Settings::default()
        }
    }

    #[test]
    fn swapped_shortcuts_that_cannot_be_saved_are_all_given_back() {
        let (dir, mut p) = preferences();
        let old = ["Ctrl+Alt+F6", "Ctrl+Alt+F7", "Ctrl+Alt+F8"];
        let mut system = System::with(&Settings::default(), &[]);
        import(&mut p, &with_keys(old), READY, Some(&mut system)).unwrap();
        block(&settings::path(dir.path()));

        let turned = with_keys(["Ctrl+Alt+F7", "Ctrl+Alt+F8", "Ctrl+Alt+F6"]);
        assert!(import(&mut p, &turned, READY, Some(&mut system)).is_err());
        for (which, keys) in [Shortcut::Record, Shortcut::Pause, Shortcut::Mark]
            .into_iter()
            .zip(old)
        {
            assert_eq!(p.settings().hotkey(which), keys);
            assert!(system.has(which, keys), "{}", which.name());
        }
    }

    #[test]
    fn an_import_never_takes_the_keys_a_refused_shortcut_goes_back_to() {
        let old = ["Ctrl+Alt+F6", "Ctrl+Alt+F7", "Ctrl+Alt+F8"];
        // The keys asked for, of which another app has F12, and those then used.
        for (wanted, used) in [
            // Record wants the keys Pause cannot leave. Mark is free to move.
            (
                ["Ctrl+Alt+F7", "Ctrl+Alt+F12", "Ctrl+Alt+F9"],
                ["Ctrl+Alt+F6", "Ctrl+Alt+F7", "Ctrl+Alt+F9"],
            ),
            // Mark wants Record's keys, and Record those Pause cannot leave.
            (["Ctrl+Alt+F7", "Ctrl+Alt+F12", "Ctrl+Alt+F6"], old),
        ] {
            let (dir, mut p) = preferences();
            let mut system = System::with(&Settings::default(), &["Ctrl+Alt+F12"]);
            import(&mut p, &with_keys(old), READY, Some(&mut system)).unwrap();
            import(&mut p, &with_keys(wanted), READY, Some(&mut system)).unwrap();
            for (i, which) in [Shortcut::Record, Shortcut::Pause, Shortcut::Mark]
                .into_iter()
                .enumerate()
            {
                assert_eq!(saved(&dir).hotkey(which), used[i]);
                assert!(system.has(which, used[i]), "{}", which.name());
                let refused = p.refused().shortcuts.get(which).is_some();
                assert_eq!(refused, used[i] != wanted[i], "{}", which.name());
            }
        }
    }

    #[test]
    fn a_change_says_when_the_playback_speed_is_new() {
        let (_dir, mut p) = preferences();
        let speed = |percent| SettingChange::PlaybackSpeed { percent };
        assert!(change(&mut p, speed(150)).playback_speed_changed);
        assert!(!change(&mut p, speed(150)).playback_speed_changed);
    }

    #[test]
    fn a_speech_model_not_downloaded_is_chosen_the_same_way_by_a_change_and_an_import() {
        let v2 = Speech::ParakeetV2;
        let incoming = Settings {
            speech_model: v2.id().into(),
            ..Settings::default()
        };
        // Installed packs, the model then in use, and the one waited for.
        for (installed, used, pending) in [
            (READY, Speech::ParakeetUltra, Some(v2)),
            (&[], v2, None),
            (&[Pack::Speech(v2)], v2, None),
        ] {
            let (_dir, mut single) = preferences();
            let speech = SettingChange::SpeechModel { speech: v2.into() };
            let applied = single
                .change(speech.into(), &facts(installed), None)
                .unwrap();
            let (_dir, mut many) = preferences();
            let imported = import(&mut many, &incoming, installed, None).unwrap();

            assert_eq!(single.settings().speech_model(), used);
            assert_eq!(applied.pending_speech, pending);
            assert_eq!(single.settings(), many.settings());
            assert_eq!(applied, imported.applied);
            let missing = !installed.contains(&Pack::Speech(v2));
            assert_eq!(imported.download, missing.then_some(Pack::Speech(v2)));
        }
    }

    #[test]
    fn a_calendar_link_that_cannot_be_saved_keeps_the_old_one() {
        let (dir, mut p) = preferences();
        let link = |url: &str| SettingChange::CalendarUrl { url: url.into() };
        change(
            &mut p,
            SettingChange::Calendar {
                choice: CalendarChoice::Url,
            },
        );
        assert!(
            change(&mut p, link("https://example.com/a.ics"))
                .calendar
                .is_some()
        );
        let before = p.links().clone();

        block(&settings::calendar_links_path(dir.path()));
        let applied = change(&mut p, link("https://example.com/b.ics"));
        assert_eq!(applied.calendar, None);
        assert_eq!(p.links(), &before);
        assert!(p.refused().calendar_link.is_some());
    }

    #[test]
    fn obsidian_settings_are_checked_before_they_reach_the_engine() {
        let (_dir, mut p) = preferences();
        let obsidian = |on, name: &str| {
            let default = ObsidianSettings::default();
            SettingChange::Obsidian {
                on,
                vault: default.vault,
                folder: "work\\meetings/".into(),
                name: name.into(),
                template: default.template,
                create: default.create_on_record,
                transcript: default.include_transcript,
            }
        };
        let name = ObsidianSettings::default().name;
        let applied = change(&mut p, obsidian(true, &name));
        let [Command::UseObsidian(Some(setup))] = applied.commands.as_slice() else {
            panic!("{applied:?}");
        };
        assert_eq!(setup.folder.as_str(), "work/meetings");
        assert_eq!(p.refused().obsidian, None);

        // A bad name is refused and shown; the last good settings stay.
        let good = p.settings().obsidian.clone();
        assert_eq!(change(&mut p, obsidian(true, "{day}")).commands, []);
        assert!(p.refused().obsidian.is_some());
        assert_eq!(p.settings().obsidian, good);

        let applied = change(&mut p, obsidian(false, &name));
        assert_eq!(applied.commands, [Command::UseObsidian(None)]);
        assert_eq!(p.refused().obsidian, None);

        // So is one from an import, whose other settings still apply.
        let good = p.settings().obsidian.clone();
        let mut incoming = p.settings().clone();
        incoming.obsidian.name = "{day}".into();
        incoming.chimes = true;
        import(&mut p, &incoming, READY, None).unwrap();
        assert!(p.refused().obsidian.is_some());
        assert_eq!(p.settings().obsidian, good);
        assert!(p.settings().chimes);
    }

    #[test]
    fn an_import_leaves_out_what_it_was_not_asked_for() {
        let (_dir, mut p) = preferences();
        let existing = DictationMode {
            id: 1,
            name: "Existing".into(),
            ..DictationMode::default()
        };
        change(&mut p, SettingChange::SaveMode { mode: existing });
        change(&mut p, SettingChange::SetupCompleted { done: true });
        let incoming = Settings {
            mic: Some("USB Mic".into()),
            chimes: true,
            setup_completed: false,
            ..Settings::default()
        };
        let imported = import(&mut p, &incoming, READY, None).unwrap();
        assert!(p.settings().setup_completed, "setup_completed stays true");
        assert!(p.settings().chimes);
        assert_eq!(p.settings().modes.others.len(), 1);
        assert_eq!(p.settings().modes.others[0].name, "Existing");
        assert_eq!(imported.modes.added, 0);
        assert_eq!(
            imported.applied.commands,
            [Command::UseDevices(p.settings().devices())]
        );
    }
}
