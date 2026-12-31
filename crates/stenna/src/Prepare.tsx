import { Download, Mic } from "lucide-react";
import { useRef, useState, type ReactNode } from "react";
import type { Overview } from "./bindings";
import { isImportRunning } from "./Import";
import { MeetingModels } from "./ModelPair";
import { loadDraft, saveDraft } from "./myNotes";
import { NoteBox, SourceModeToggle, useSourceMode, type NoteBoxHandle } from "./NoteEditor";
import { SwipeHint, useShell } from "./shell";
import { shortKeys } from "./text";

/** The shortcut's keys to show, if it works. */
export function shownKeys(settings: Overview["settings"], which: "record" | "dictate") {
  const { keys, error } = settings[which];
  return settings.shortcuts !== "external" && keys !== "" && error === null ? shortKeys(keys) : null;
}

/**
 * The next meeting, before it is recorded: its title, notes to bring, and what
 * will be recorded. The draft stays on this device and moves into the meeting
 * when a recording starts.
 */
export function Prepare({ overview, run, start, openLive, importFile, openRecordingSettings, calendar }: {
  overview: Overview;
  run: (request: Promise<unknown>) => void;
  start: (title: string) => void;
  openLive: () => void;
  importFile: () => void;
  openRecordingSettings: () => void;
  /** What is left of today, when a calendar is connected. Shown as a footer. */
  calendar: ReactNode;
}) {
  const { covered } = useShell();
  const { models, settings, recording } = overview;
  const { ready } = models;
  const [first] = useState(loadDraft);
  const draft = useRef(first);
  const notes = useRef<NoteBoxHandle>(null);
  const [sourceMode, toggleSourceMode] = useSourceMode();
  const recordKeys = shownKeys(settings, "record");
  const devices = [settings.mic ?? "Default microphone", ...(settings.mobile ? [] : [settings.output ?? "Default output"])];
  return (
    <main className="main-col" inert={covered}>
      <div className="note-scroll">
        <SwipeHint text="Swipe right for meetings." />
        <div className="note-doc prepare">
          <h1 className="sr-only">New meeting</h1>
          <div className="prepare-head">
            <input className="title" aria-label="Title of the next meeting" placeholder="New meeting" defaultValue={first.title}
              onInput={({ currentTarget }) => {
                draft.current = { ...draft.current, title: currentTarget.value };
                saveDraft(draft.current);
              }} />
            <div className="prepare-acts">
              {!settings.mobile && (
                <button type="button" className="btn ghost big" disabled={!ready || isImportRunning(overview.import)} onClick={importFile}>
                  <Download size={16} aria-hidden="true" /> Import
                </button>
              )}
              {recording ? (
                <button type="button" className="btn primary big" onClick={openLive}>Open recording</button>
              ) : (
                <button type="button" className="btn primary big" disabled={!ready || overview.starting}
                  title={recordKeys ? `${recordKeys} from anywhere` : undefined}
                  onClick={() => start(draft.current.title.trim())}>
                  <span className="rdot" aria-hidden="true" /> Start recording
                </button>
              )}
            </div>
          </div>
          {recording && <p className="mh-sub">Another meeting is recording. Stop it to start this one.</p>}

          <MeetingModels overview={overview} run={run} lead={
            <button type="button" className="pill" onClick={openRecordingSettings} title={devices.join(" · ")}>
              <Mic size={15} aria-hidden="true" />
              <span>{settings.mobile ? "Microphone" : "Mic and computer audio"}</span>
            </button>
          } />

          <section className="my-notes">
            <div className="my-notes-head">
              <h2 className="sr-only">My notes</h2>
              <SourceModeToggle sourceMode={sourceMode} toggle={toggleSourceMode} />
            </div>
            <NoteBox box={notes} label="Notes for the next meeting" initial={first.notes}
              sourceMode={sourceMode}
              placeholder="Agenda, questions, or anything to bring. These move into the meeting when you start recording."
              onText={(text) => {
                draft.current = { ...draft.current, notes: text };
                saveDraft(draft.current);
              }} />
          </section>
        </div>
      </div>
      {calendar && <footer className="prepare-foot">{calendar}</footer>}
    </main>
  );
}
