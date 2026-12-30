//! Which meetings have their transcript in use.
//!
//! Doing a transcript again replaces its lines, on the processor thread. A
//! summary cites the lines it read minutes earlier, on the notes thread. If
//! both ran at once, the summary would cite lines that are gone, or whose ids
//! now belong to other lines. Deleting the meeting frees its own id too, so the
//! summary could even land on the next recording.

use std::collections::HashMap;
use std::sync::{Arc, Mutex, MutexGuard, PoisonError};

use crate::meeting::MeetingId;

/// What a transcript is in use for.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum Task {
    Redo,
    Notes,
    Delete,
}

#[derive(Debug, Clone, Default)]
pub(crate) struct Claims(Arc<Mutex<Held>>);

/// What holds each meeting, and how many claims it has.
type Held = HashMap<MeetingId, (Task, usize)>;

impl Claims {
    /// Claims the meeting's transcript until the [`Claim`] is dropped, or
    /// says what is using it already. Notes share theirs: one thread writes
    /// them in turn, and each request holds the meeting until its own turn
    /// ends.
    pub(crate) fn claim(&self, meeting: MeetingId, task: Task) -> Result<Claim, Task> {
        let mut held = self.held();
        match held.get_mut(&meeting) {
            Some((Task::Notes, claims)) if task == Task::Notes => *claims += 1,
            Some((holder, _)) => return Err(*holder),
            None => {
                held.insert(meeting, (task, 1));
            }
        }
        Ok(Claim {
            claims: self.clone(),
            meeting,
        })
    }

    fn held(&self) -> MutexGuard<'_, Held> {
        self.0.lock().unwrap_or_else(PoisonError::into_inner)
    }
}

/// Travels with the work, so it is given back however the work ends.
#[derive(Debug)]
pub(crate) struct Claim {
    claims: Claims,
    meeting: MeetingId,
}

impl Drop for Claim {
    fn drop(&mut self) {
        let mut held = self.claims.held();
        if let Some((_, claims)) = held.get_mut(&self.meeting) {
            *claims -= 1;
            if *claims == 0 {
                held.remove(&self.meeting);
            }
        }
    }
}
