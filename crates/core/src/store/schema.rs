//! The database schema, as numbered migrations (D11).

/// Each entry upgrades the schema by one version. Never edit a released
/// entry; append a new one.
pub(super) const MIGRATIONS: &[&str] = &[
    r"
CREATE TABLE meetings (
    id            INTEGER PRIMARY KEY,
    title         TEXT,
    started_at_ms INTEGER NOT NULL,
    ended_at_ms   INTEGER,
    state         TEXT NOT NULL
                  CHECK (state IN ('recording', 'interrupted', 'processing', 'ready', 'failed')),
    error         TEXT,
    CHECK ((state IN ('recording', 'interrupted')) = (ended_at_ms IS NULL)),
    CHECK ((state = 'failed') = (error IS NOT NULL))
) STRICT;

CREATE TABLE tracks (
    meeting_id  INTEGER NOT NULL REFERENCES meetings(id) ON DELETE CASCADE,
    source      TEXT NOT NULL CHECK (source IN ('mic', 'system')),
    audio_path  TEXT NOT NULL,
    sample_rate INTEGER NOT NULL CHECK (sample_rate > 0),
    channels    INTEGER NOT NULL CHECK (channels > 0),
    PRIMARY KEY (meeting_id, source)
) STRICT;

CREATE TABLE speakers (
    id         INTEGER PRIMARY KEY,
    meeting_id INTEGER NOT NULL REFERENCES meetings(id) ON DELETE CASCADE,
    ordinal    INTEGER NOT NULL CHECK (ordinal > 0),
    name       TEXT,
    UNIQUE (meeting_id, ordinal)
) STRICT;

CREATE TABLE segments (
    id         INTEGER PRIMARY KEY,
    meeting_id INTEGER NOT NULL REFERENCES meetings(id) ON DELETE CASCADE,
    source     TEXT NOT NULL CHECK (source IN ('mic', 'system')),
    start_ms   INTEGER NOT NULL CHECK (start_ms >= 0),
    end_ms     INTEGER NOT NULL CHECK (end_ms >= start_ms),
    text       TEXT NOT NULL,
    speaker_id INTEGER REFERENCES speakers(id) ON DELETE SET NULL,
    CHECK (source = 'system' OR speaker_id IS NULL)
) STRICT;
CREATE INDEX segments_by_meeting ON segments (meeting_id, start_ms);

CREATE TABLE words (
    segment_id INTEGER NOT NULL REFERENCES segments(id) ON DELETE CASCADE,
    idx        INTEGER NOT NULL,
    start_ms   INTEGER NOT NULL,
    end_ms     INTEGER NOT NULL,
    text       TEXT NOT NULL,
    PRIMARY KEY (segment_id, idx)
) STRICT, WITHOUT ROWID;

CREATE VIRTUAL TABLE segments_fts USING fts5(
    text, content = 'segments', content_rowid = 'id',
    tokenize = 'unicode61 remove_diacritics 2'
);
CREATE TRIGGER segments_ai AFTER INSERT ON segments BEGIN
    INSERT INTO segments_fts (rowid, text) VALUES (new.id, new.text);
END;
CREATE TRIGGER segments_ad AFTER DELETE ON segments BEGIN
    INSERT INTO segments_fts (segments_fts, rowid, text) VALUES ('delete', old.id, old.text);
END;
CREATE TRIGGER segments_au AFTER UPDATE OF text ON segments BEGIN
    INSERT INTO segments_fts (segments_fts, rowid, text) VALUES ('delete', old.id, old.text);
    INSERT INTO segments_fts (rowid, text) VALUES (new.id, new.text);
END;
",
    r"
-- Where a recording paused (#15), on the meeting clock. length_ms is the
-- wall-clock time paused; NULL while paused or if the app stopped then.
CREATE TABLE pauses (
    meeting_id INTEGER NOT NULL REFERENCES meetings(id) ON DELETE CASCADE,
    at_ms      INTEGER NOT NULL CHECK (at_ms >= 0),
    length_ms  INTEGER CHECK (length_ms >= 0)
) STRICT;
CREATE INDEX pauses_by_meeting ON pauses (meeting_id, at_ms);
-- A meeting has at most one open pause, which end_pause closes.
CREATE UNIQUE INDEX one_open_pause ON pauses (meeting_id) WHERE length_ms IS NULL;
",
    r"
-- A meeting's notes: who wrote them, and whether the user edited them.
CREATE TABLE notes (
    meeting_id    INTEGER PRIMARY KEY REFERENCES meetings(id) ON DELETE CASCADE,
    provider      TEXT NOT NULL CHECK (provider IN ('ollama', 'claude', 'codex')),
    model         TEXT,
    written_at_ms INTEGER NOT NULL,
    edited        INTEGER NOT NULL DEFAULT 0 CHECK (edited IN (0, 1))
) STRICT;
-- One summary point, decision or action item.
CREATE TABLE note_items (
    id         INTEGER PRIMARY KEY,
    meeting_id INTEGER NOT NULL REFERENCES notes(meeting_id) ON DELETE CASCADE,
    kind       TEXT NOT NULL CHECK (kind IN ('summary', 'decision', 'action')),
    position   INTEGER NOT NULL,
    text       TEXT NOT NULL
) STRICT;
CREATE INDEX note_items_by_meeting ON note_items (meeting_id, position);
-- The transcript lines each item is based on, for source links.
CREATE TABLE note_sources (
    note_id    INTEGER NOT NULL REFERENCES note_items(id) ON DELETE CASCADE,
    segment_id INTEGER NOT NULL REFERENCES segments(id) ON DELETE CASCADE,
    PRIMARY KEY (note_id, segment_id)
) STRICT, WITHOUT ROWID;
CREATE INDEX note_sources_by_segment ON note_sources (segment_id);
",
    r"
-- The template the notes were written with (#13). NULL if not known.
ALTER TABLE notes ADD COLUMN template TEXT;
",
    r"
-- Tags group meetings by project or client. A meeting has any number.
-- Names compare without case, so 'Acme' and 'acme' are one tag.
CREATE TABLE meeting_tags (
    meeting_id INTEGER NOT NULL REFERENCES meetings(id) ON DELETE CASCADE,
    tag        TEXT NOT NULL COLLATE NOCASE CHECK (trim(tag) = tag AND tag <> ''),
    PRIMARY KEY (meeting_id, tag)
) STRICT, WITHOUT ROWID;
CREATE INDEX meeting_tags_by_tag ON meeting_tags (tag);

-- Notes are searched like transcripts.
CREATE VIRTUAL TABLE note_items_fts USING fts5(
    text, content = 'note_items', content_rowid = 'id',
    tokenize = 'unicode61 remove_diacritics 2'
);
CREATE TRIGGER note_items_ai AFTER INSERT ON note_items BEGIN
    INSERT INTO note_items_fts (rowid, text) VALUES (new.id, new.text);
END;
CREATE TRIGGER note_items_ad AFTER DELETE ON note_items BEGIN
    INSERT INTO note_items_fts (note_items_fts, rowid, text) VALUES ('delete', old.id, old.text);
END;
CREATE TRIGGER note_items_au AFTER UPDATE OF text ON note_items BEGIN
    INSERT INTO note_items_fts (note_items_fts, rowid, text) VALUES ('delete', old.id, old.text);
    INSERT INTO note_items_fts (rowid, text) VALUES (new.id, new.text);
END;
INSERT INTO note_items_fts (note_items_fts) VALUES ('rebuild');
",
    r"
-- The word list (#19, #61). A rule writes `replacement` wherever the model
-- wrote one of its phrases. `key` is the phrase as the matcher compares it
-- (`word_list::phrase_key`), so no two rules can claim the same words.
CREATE TABLE word_rules (
    id          INTEGER PRIMARY KEY,
    kind        TEXT NOT NULL CHECK (kind IN ('fix', 'snippet')),
    replacement TEXT NOT NULL CHECK (replacement <> '')
) STRICT;
CREATE TABLE word_heard (
    rule_id  INTEGER NOT NULL REFERENCES word_rules(id) ON DELETE CASCADE,
    position INTEGER NOT NULL,
    phrase   TEXT NOT NULL,
    key      TEXT NOT NULL UNIQUE,
    PRIMARY KEY (rule_id, position)
) STRICT, WITHOUT ROWID;

-- A segment's text is what the model wrote with the word list applied.
-- `heard` keeps what the model wrote when the list changed it, so the list
-- can be applied again after it changes. NULL: `text` is as heard.
ALTER TABLE segments ADD COLUMN heard TEXT;
",
    r"
-- A line the user corrected by hand. The word list leaves its text alone,
-- and separating speakers never splits it, since a split rebuilds the text
-- from the timed words, which keep what the model heard.
ALTER TABLE segments ADD COLUMN edited INTEGER NOT NULL DEFAULT 0 CHECK (edited IN (0, 1));
",
    r"
-- A mic line spoken while dictating during a meeting (#64). Kept in the
-- transcript so it can be filtered, and skipped by notes and exports.
ALTER TABLE segments ADD COLUMN dictation INTEGER NOT NULL DEFAULT 0 CHECK (dictation IN (0, 1));
",
    r"
-- The calendar event occurrence a meeting was recorded for. Many meetings
-- may share one (stop and start again).
ALTER TABLE meetings ADD COLUMN calendar_event TEXT;
CREATE INDEX meetings_calendar_event ON meetings(calendar_event)
    WHERE calendar_event IS NOT NULL;

-- A note in an Obsidian vault that Stenna made (store/vault.rs). `key` is
-- the hidden id in the note's `stenna-note` property; it finds the note
-- after renames and moves, so `path` is only a hint. The row is inserted
-- before the file is created: `created` = 0 means the file may not exist
-- yet. `day` is the local date the note is for. At most one note per
-- calendar event.
CREATE TABLE vault_notes (
    id             INTEGER PRIMARY KEY,
    key            TEXT NOT NULL UNIQUE CHECK (key <> ''),
    vault          TEXT NOT NULL CHECK (vault <> ''),
    path           TEXT NOT NULL CHECK (path <> ''),
    day            TEXT NOT NULL,
    calendar_event TEXT UNIQUE,
    created        INTEGER NOT NULL DEFAULT 0 CHECK (created IN (0, 1))
) STRICT;

-- One block per recording. `sent_hash`: hash of the block text note.js last
-- confirmed (NULL: never written). `waiting`: why the last write did not
-- happen; NULL once one succeeds. Deleting the meeting drops its row; the
-- note and its text stay in the vault.
CREATE TABLE vault_blocks (
    meeting_id INTEGER PRIMARY KEY REFERENCES meetings(id) ON DELETE CASCADE,
    note_id    INTEGER NOT NULL REFERENCES vault_notes(id) ON DELETE CASCADE,
    sent_hash  TEXT,
    waiting    TEXT
) STRICT;
",
    r"
-- What the person typed about a meeting, kept apart from the written notes
-- so writing those again never touches it. NULL: nothing typed.
ALTER TABLE meetings ADD COLUMN my_notes TEXT;
",
    r"
-- Search over what the person typed. Only meetings with typed notes are in
-- the index, and FTS5 must be told to delete exactly what it holds, so every
-- statement skips NULL.
CREATE VIRTUAL TABLE my_notes_fts USING fts5(
    my_notes, content='meetings', content_rowid='id',
    tokenize = 'unicode61 remove_diacritics 2'
);
CREATE TRIGGER my_notes_ai AFTER INSERT ON meetings WHEN new.my_notes IS NOT NULL BEGIN
    INSERT INTO my_notes_fts (rowid, my_notes) VALUES (new.id, new.my_notes);
END;
CREATE TRIGGER my_notes_ad AFTER DELETE ON meetings WHEN old.my_notes IS NOT NULL BEGIN
    INSERT INTO my_notes_fts (my_notes_fts, rowid, my_notes) VALUES ('delete', old.id, old.my_notes);
END;
CREATE TRIGGER my_notes_au AFTER UPDATE OF my_notes ON meetings BEGIN
    INSERT INTO my_notes_fts (my_notes_fts, rowid, my_notes)
        SELECT 'delete', old.id, old.my_notes WHERE old.my_notes IS NOT NULL;
    INSERT INTO my_notes_fts (rowid, my_notes)
        SELECT new.id, new.my_notes WHERE new.my_notes IS NOT NULL;
END;
INSERT INTO my_notes_fts (rowid, my_notes)
    SELECT id, my_notes FROM meetings WHERE my_notes IS NOT NULL;
",
    r"
-- Moments marked during a recording (#108), on the meeting clock.
CREATE TABLE moments (
    id         INTEGER PRIMARY KEY,
    meeting_id INTEGER NOT NULL REFERENCES meetings(id) ON DELETE CASCADE,
    at_ms      INTEGER NOT NULL CHECK (at_ms >= 0)
) STRICT;
CREATE INDEX moments_by_meeting ON moments (meeting_id, at_ms);
",
    r"
-- Notes may come from any provider, so a new one needs no rebuild: the
-- first CHECK refused Gemini (#4). SQLite cannot change a CHECK in place.
-- This runs with foreign keys off (Store::open), or dropping the old table
-- would delete every note item.
CREATE TABLE notes_new (
    meeting_id    INTEGER PRIMARY KEY REFERENCES meetings(id) ON DELETE CASCADE,
    provider      TEXT NOT NULL CHECK (provider <> ''),
    model         TEXT,
    written_at_ms INTEGER NOT NULL,
    edited        INTEGER NOT NULL DEFAULT 0 CHECK (edited IN (0, 1)),
    template      TEXT
) STRICT;
INSERT INTO notes_new (meeting_id, provider, model, written_at_ms, edited, template)
    SELECT meeting_id, provider, model, written_at_ms, edited, template FROM notes;
DROP TABLE notes;
ALTER TABLE notes_new RENAME TO notes;
",
    r"
-- The speech model that transcribed a meeting (#31), by id. NULL: not known,
-- such as for meetings from before this was kept, or after part of one was
-- transcribed again with another model.
ALTER TABLE meetings ADD COLUMN speech_model TEXT;
-- When the meeting was last transcribed again. Notes written before then
-- are out of date. NULL: never.
ALTER TABLE meetings ADD COLUMN transcribed_again_at_ms INTEGER;
",
    r"
-- A template declares the sections its notes have (ARCHITECTURE D4), so an
-- item keeps its section's heading, and whether the section holds tasks,
-- instead of one of three kinds. Item ids stay, so sources and search do too.
-- This runs with foreign keys off (Store::open), or dropping the old table
-- would delete every source. A checkbox a model wrote in front of an item,
-- `[ ] ` or `[x] `, is dropped as notes::clean now does, since the summary
-- shows items as Markdown and it would become a box of its own.
CREATE TABLE note_items_new (
    id         INTEGER PRIMARY KEY,
    meeting_id INTEGER NOT NULL REFERENCES notes(meeting_id) ON DELETE CASCADE,
    heading    TEXT NOT NULL CHECK (heading <> ''),
    tasks      INTEGER NOT NULL CHECK (tasks IN (0, 1)),
    position   INTEGER NOT NULL,
    text       TEXT NOT NULL
) STRICT;
INSERT INTO note_items_new (id, meeting_id, heading, tasks, position, text)
    SELECT id, meeting_id,
        CASE kind WHEN 'summary' THEN 'Summary' WHEN 'decision' THEN 'Decisions' ELSE 'Action items' END,
        kind = 'action', position,
        CASE WHEN text GLOB '[[][ xX][]] *' AND trim(substr(text, 5)) <> ''
            THEN trim(substr(text, 5)) ELSE text END
    FROM note_items;
DROP TABLE note_items;
ALTER TABLE note_items_new RENAME TO note_items;
CREATE INDEX note_items_by_meeting ON note_items (meeting_id, position);
CREATE TRIGGER note_items_ai AFTER INSERT ON note_items BEGIN
    INSERT INTO note_items_fts (rowid, text) VALUES (new.id, new.text);
END;
CREATE TRIGGER note_items_ad AFTER DELETE ON note_items BEGIN
    INSERT INTO note_items_fts (note_items_fts, rowid, text) VALUES ('delete', old.id, old.text);
END;
CREATE TRIGGER note_items_au AFTER UPDATE OF text ON note_items BEGIN
    INSERT INTO note_items_fts (note_items_fts, rowid, text) VALUES ('delete', old.id, old.text);
    INSERT INTO note_items_fts (rowid, text) VALUES (new.id, new.text);
END;
INSERT INTO note_items_fts (note_items_fts) VALUES ('rebuild');
",
    r"
-- AUTOINCREMENT, so a deleted meeting's id is never given to a later one
-- (ARCHITECTURE D11): work still waiting for the deleted meeting, or its
-- audio folder, would reach the new one. SQLite cannot add it in place.
-- Ids stay, so what refers to a meeting and the my notes index do too. This
-- runs with foreign keys off (Store::open), or dropping the old table would
-- delete everything in every meeting.
CREATE TABLE meetings_new (
    id            INTEGER PRIMARY KEY AUTOINCREMENT,
    title         TEXT,
    started_at_ms INTEGER NOT NULL,
    ended_at_ms   INTEGER,
    state         TEXT NOT NULL
                  CHECK (state IN ('recording', 'interrupted', 'processing', 'ready', 'failed')),
    error         TEXT,
    calendar_event TEXT,
    my_notes      TEXT,
    speech_model  TEXT,
    transcribed_again_at_ms INTEGER,
    CHECK ((state IN ('recording', 'interrupted')) = (ended_at_ms IS NULL)),
    CHECK ((state = 'failed') = (error IS NOT NULL))
) STRICT;
INSERT INTO meetings_new (id, title, started_at_ms, ended_at_ms, state, error,
        calendar_event, my_notes, speech_model, transcribed_again_at_ms)
    SELECT id, title, started_at_ms, ended_at_ms, state, error,
        calendar_event, my_notes, speech_model, transcribed_again_at_ms
    FROM meetings;
DROP TABLE meetings;
ALTER TABLE meetings_new RENAME TO meetings;
CREATE INDEX meetings_calendar_event ON meetings(calendar_event)
    WHERE calendar_event IS NOT NULL;
CREATE TRIGGER my_notes_ai AFTER INSERT ON meetings WHEN new.my_notes IS NOT NULL BEGIN
    INSERT INTO my_notes_fts (rowid, my_notes) VALUES (new.id, new.my_notes);
END;
CREATE TRIGGER my_notes_ad AFTER DELETE ON meetings WHEN old.my_notes IS NOT NULL BEGIN
    INSERT INTO my_notes_fts (my_notes_fts, rowid, my_notes) VALUES ('delete', old.id, old.my_notes);
END;
CREATE TRIGGER my_notes_au AFTER UPDATE OF my_notes ON meetings BEGIN
    INSERT INTO my_notes_fts (my_notes_fts, rowid, my_notes)
        SELECT 'delete', old.id, old.my_notes WHERE old.my_notes IS NOT NULL;
    INSERT INTO my_notes_fts (rowid, my_notes)
        SELECT new.id, new.my_notes WHERE new.my_notes IS NOT NULL;
END;
",
];

#[cfg(test)]
mod tests {
    use std::time::UNIX_EPOCH;

    use rusqlite::Connection;

    use super::MIGRATIONS;
    use crate::data_dir::DataDir;
    use crate::meeting::MeetingId;
    use crate::store::Store;

    /// How many migrations there were before meeting ids stopped being
    /// used again.
    const BEFORE_LASTING_IDS: usize = 15;

    /// What the schema holds besides table definitions, and each table's
    /// columns as (place, name, type, not null, default, key).
    fn shape(conn: &Connection) -> Vec<String> {
        let mut statement = conn
            .prepare(
                "SELECT type || ' ' || name || ' ' || coalesce(sql, '') FROM sqlite_schema
                 WHERE type IN ('index', 'trigger')
                 UNION ALL
                 SELECT 'column ' || t.name || ' ' || c.cid || ' ' || c.name || ' ' || c.type
                     || ' ' || c.\"notnull\" || ' ' || coalesce(c.dflt_value, '') || ' ' || c.pk
                 FROM sqlite_schema t, pragma_table_info(t.name) c
                 WHERE t.type = 'table' AND t.name <> 'sqlite_sequence'
                 UNION ALL
                 SELECT 'reference ' || t.name || ' ' || f.\"from\" || ' ' || f.\"table\"
                     || ' ' || f.on_delete
                 FROM sqlite_schema t, pragma_foreign_key_list(t.name) f
                 WHERE t.type = 'table'
                 ORDER BY 1",
            )
            .unwrap();
        statement
            .query_map([], |row| row.get(0))
            .unwrap()
            .collect::<Result<_, _>>()
            .unwrap()
    }

    #[test]
    fn an_older_database_keeps_its_meetings_and_stops_using_ids_again() {
        let dir = tempfile::tempdir().unwrap();
        let data = DataDir::new(dir.path());
        let old = Connection::open(data.database()).unwrap();
        for sql in &MIGRATIONS[..BEFORE_LASTING_IDS] {
            old.execute_batch(sql).unwrap();
        }
        old.pragma_update(
            None,
            "user_version",
            i64::try_from(BEFORE_LASTING_IDS).unwrap(),
        )
        .unwrap();
        old.execute_batch(
            "INSERT INTO meetings VALUES
                 (3, 'Standup', 1000, 2000, 'ready', NULL, 'evt', 'Ask about launch', 'v3', 3000),
                 (7, NULL, 4000, 5000, 'failed', 'no model', NULL, NULL, NULL, NULL);
             INSERT INTO tracks VALUES (3, 'mic', 'audio/3/mic.opus', 16000, 1);
             INSERT INTO speakers (id, meeting_id, ordinal) VALUES (1, 3, 1);
             INSERT INTO segments (id, meeting_id, source, start_ms, end_ms, text, speaker_id)
                 VALUES (1, 3, 'system', 0, 1000, 'Budget.', 1);
             INSERT INTO words (segment_id, idx, start_ms, end_ms, text)
                 VALUES (1, 0, 0, 1000, 'Budget.');
             INSERT INTO pauses VALUES (3, 10, 20);
             INSERT INTO moments (meeting_id, at_ms) VALUES (3, 10);
             INSERT INTO meeting_tags VALUES (3, 'Acme');
             INSERT INTO notes (meeting_id, provider, written_at_ms) VALUES (3, 'ollama', 1);
             INSERT INTO note_items (id, meeting_id, heading, tasks, position, text)
                 VALUES (1, 3, 'Summary', 0, 0, 'Fine.');
             INSERT INTO note_sources VALUES (1, 1);
             INSERT INTO vault_notes (id, key, vault, path, day)
                 VALUES (1, 'k', 'v', 'p', '2026-01-01');
             INSERT INTO vault_blocks (meeting_id, note_id) VALUES (3, 1);",
        )
        .unwrap();
        let rows = |conn: &Connection| -> Vec<Vec<rusqlite::types::Value>> {
            let mut statement = conn.prepare("SELECT * FROM meetings ORDER BY id").unwrap();
            let columns = statement.column_count();
            statement
                .query_map([], |row| (0..columns).map(|i| row.get(i)).collect())
                .unwrap()
                .collect::<Result<_, _>>()
                .unwrap()
        };
        // Everything that belongs to a meeting, straight or through another.
        let belongings = |conn: &Connection| -> Vec<i64> {
            [
                "tracks",
                "speakers",
                "segments",
                "words",
                "pauses",
                "moments",
                "meeting_tags",
                "notes",
                "note_items",
                "note_sources",
                "vault_blocks",
            ]
            .map(|table| {
                conn.query_row(&format!("SELECT count(*) FROM {table}"), [], |row| {
                    row.get(0)
                })
                .unwrap()
            })
            .into()
        };
        let before = (shape(&old), rows(&old), belongings(&old));
        assert_eq!(before.2, [1; 11]);
        drop(old);

        let store = Store::open(&data).unwrap();
        let after = (
            shape(&store.conn),
            rows(&store.conn),
            belongings(&store.conn),
        );
        assert_eq!(after, before);

        // The highest id is not given out again, even after a restart.
        store.delete_meeting(MeetingId::new(7)).unwrap();
        drop(store);
        let store = Store::open(&data).unwrap();
        assert_eq!(store.create_meeting(UNIX_EPOCH).unwrap(), MeetingId::new(8));

        // What was typed is still searched, and a delete still takes
        // everything with it.
        let found = |store: &Store| -> i64 {
            store
                .conn
                .query_row(
                    "SELECT count(*) FROM my_notes_fts WHERE my_notes_fts MATCH 'launch'",
                    [],
                    |row| row.get(0),
                )
                .unwrap()
        };
        assert_eq!(found(&store), 1);
        store.delete_meeting(MeetingId::new(3)).unwrap();
        assert_eq!(found(&store), 0);
        assert_eq!(belongings(&store.conn), [0; 11]);
    }
}
