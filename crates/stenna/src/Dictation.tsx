import { Check, ChevronDown, ChevronUp, Cloud, Copy, History, Lock, Mic, RefreshCw, Settings as SettingsIcon, TriangleExclamationPoint, X } from "lucide-react";
import { useEffect, useRef, useState, type MouseEvent, type ReactNode, type RefObject } from "react";
import { api } from "./api";
import type { Dictated, LiveDictation, ModeInfo, Overview, Pasted } from "./bindings";
import { ModesArea } from "./Modes";
import type { NoteBoxHandle } from "./NoteEditor";
import { useShell } from "./shell";
import { appName, keyLabel, sentTo } from "./text";

type Run = (request: Promise<unknown>) => void;

/** Keeps the cursor in the text box, where the dictated text will go. */
const keepFocus = (event: MouseEvent) => event.preventDefault();

const textBoxes = "textarea, input:not([type]), input[type=text], input[type=search], [contenteditable='true']";

/** The text box used last, so finishing with the keyboard still puts the text in it. */
let lastBox: HTMLElement | null = null;
document.addEventListener("focusin", ({ target }) => {
  if (target instanceof HTMLElement && target.matches(textBoxes)) lastBox = target;
});
function returnToBox() {
  if (!document.activeElement?.matches(textBoxes) && lastBox?.checkVisibility() && !lastBox.closest("[inert]")) lastBox.focus();
}

/** Puts the cursor in `box` and starts listening, as the shortcut does hands-free. */
export function StartDictation({ overview, box, run, primary }: {
  overview: Overview;
  box: RefObject<HTMLTextAreaElement | NoteBoxHandle | null>;
  run: Run;
  primary?: boolean;
}) {
  function start() {
    const text = box.current;
    if (text instanceof HTMLTextAreaElement) {
      if (text !== document.activeElement) {
        text.focus();
        // A box nobody has used yet has its cursor before its text.
        if (text.selectionEnd === 0) text.setSelectionRange(text.value.length, text.value.length);
      }
    } else if (text && !text.isFocused()) {
      text.focus({ toEndIfStart: true });
    }
    run(api.startDictation());
  }
  return (
    <button type="button" className={primary ? "btn primary" : "btn"} onMouseDown={keepFocus} onClick={start}
      disabled={!overview.models.ready || overview.starting || overview.dictating !== null}>
      <Mic size={15} aria-hidden="true" /> Start dictation
    </button>
  );
}

/** The dictation under way, on every screen, with Finish and Cancel. It sits beside the recording's own strip. */
export function DictationStrip({ live, run }: { live: LiveDictation; run: Run }) {
  const listening = live.phase === "listening";
  return (
    <div className="recstrip dictstrip" role="group" aria-label="Dictation controls" onMouseDown={keepFocus}>
      <span className="dictstrip-state" role="status">
        <Mic size={13} aria-hidden="true" />
        {listening ? (live.command ? "Listening for a command" : "Dictating") : "Writing your words…"}
      </span>
      {listening && (
        <span className="recstrip-title">
          {live.command ? "Say how to change the selected text." : "Your words go where the cursor is."}
        </span>
      )}
      <span className="sp" />
      {live.canCancel && (
        <button type="button" className="btn ghost" onClick={() => { returnToBox(); run(api.cancelDictation()); }}>
          <X size={13} aria-hidden="true" /> Cancel
        </button>
      )}
      {listening && (
        <button type="button" className="btn primary" onClick={() => { returnToBox(); run(api.finishDictation()); }}>
          <Check size={13} aria-hidden="true" /> Finish
        </button>
      )}
    </div>
  );
}

/**
 * Dictation: a single calm workspace combining a talk-first practice canvas,
 * scannable mode cards with a tabbed editor, a collapsible Command mode row,
 * and a quiet latest-dictation bar with expandable recent history.
 */
export function DictationArea({ overview, run, bar }: {
  overview: Overview;
  run: Run;
  /** The bar above the main area. */
  bar: ReactNode;
}) {
  const { covered, openSettings } = useShell();
  const { settings, dictations, models } = overview;
  const hasKey = settings.shortcuts !== "external" && settings.dictate.keys !== "";
  const dictateKeys = keyLabel(settings.dictate.keys);
  const practice = useRef<HTMLTextAreaElement>(null);
  const { modes } = settings.dictation;
  const busy = overview.dictating !== null || dictations.some(({ again }) => again?.kind === "writing");
  const away = modes.filter(({ to }) => to !== "thisDevice");
  const activeVoice = models.speech.find(({ id }) => id === models.inUse)?.name ?? models.inUse;

  return (
    <>
      {bar}
      <main className="main-col dict-page" inert={covered}>
        <div className="note-scroll">
          <div className="note-doc dict-doc">
            <ModesArea overview={overview} run={run} home={(modesContent) => (
              <>
                <header className="dict-hero">
                  <div className="dict-hero-top">
                    <h1>Dictation</h1>
                    <button type="button" className="btn ghost" onClick={() => openSettings("dictation")}>
                      <SettingsIcon size={15} aria-hidden="true" /> Dictation settings
                    </button>
                  </div>

                  <p className="lead">
                    {hasKey
                      ? <>Hold <kbd>{dictateKeys}</kbd> in any app and speak. Stenna types where your cursor is.</>
                      : "Set a Dictate shortcut to speak instead of typing, in any app."}
                  </p>

                  <div className="dict-action-row">
                    <StartDictation overview={overview} box={practice} run={run} primary />
                    <div className="dict-trust-pills">
                      <span className="dict-trust-pill">
                        <Lock size={13} aria-hidden="true" />
                        <span>Voice on this device · {activeVoice}</span>
                      </span>
                      {away.length > 0 && (
                        <span className="dict-trust-pill cloud" title={`Sends text away: ${away.map(({ mode, to }) => `${mode.name} (${sentTo(to).replace("Sent to ", "to ")})`).join(", ")}`}>
                          <Cloud size={13} aria-hidden="true" />
                          <span>{away.length === 1 ? `1 cloud mode (${away[0]!.mode.name})` : `${away.length} cloud modes`}</span>
                        </span>
                      )}
                    </div>
                  </div>

                  <div className="dict-canvas">
                    <textarea
                      id="dictation-try"
                      ref={practice}
                      aria-label="Practise here"
                      placeholder={hasKey
                        ? "Click here and press Start dictation, or hold your shortcut anywhere…"
                        : settings.shortcuts === "portal"
                          ? settings.canConfigureShortcuts
                            ? "Set a Dictate shortcut in Settings → Shortcuts, then hold it here and speak."
                            : "Bind app.stenna.Stenna:dictate in your compositor, then hold it here and speak."
                          : "Click here, press your dictate key, speak, and press it again."}
                    />
                    <small className="dict-canvas-foot">Not saved · Also appears in recent dictations</small>
                  </div>
                </header>

                {modesContent}

                <RecentHistory dictations={dictations} modes={modes} busy={busy} run={run} />
              </>
            )} />
          </div>
        </div>
      </main>
    </>
  );
}

/** Calm latest-dictation strip that expands to show up to 10 recent dictations with on-demand Rewrite. */
function RecentHistory({ dictations, modes, busy, run }: {
  dictations: readonly Dictated[];
  modes: readonly ModeInfo[];
  busy: boolean;
  run: Run;
}) {
  const [expanded, setExpanded] = useState(false);
  const [copiedLatest, setCopiedLatest] = useState(false);
  const latest = dictations[0];

  useEffect(() => {
    if (!copiedLatest) return;
    const done = setTimeout(() => setCopiedLatest(false), 2000);
    return () => clearTimeout(done);
  }, [copiedLatest]);

  if (!latest) {
    return (
      <section className="dict-recent-empty" aria-label="Recent dictations">
        <History size={14} aria-hidden="true" />
        <span>Your last 10 dictations appear here so you can copy or rewrite them.</span>
      </section>
    );
  }

  const latestTime = new Date(latest.at).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
  const latestMode = modes.find(({ mode }) => mode.id === latest.mode)?.mode.name;
  const latestPlace = [latest.app !== null && appName(latest.app), latestMode].filter(Boolean).join(" · ");

  return (
    <section className="dict-recent-section" aria-label="Recent dictations">
      {!expanded ? (
        <div className="dict-latest-bar">
          <div className="dict-latest-copy">
            <div className="dict-latest-meta">
              <History size={13} aria-hidden="true" />
              <time dateTime={new Date(latest.at).toISOString()}>{latestTime}</time>
              {latestPlace && <span>{latestPlace}</span>}
            </div>
            <p className="dict-latest-text">{latest.text}</p>
          </div>
          <div className="dict-latest-acts">
            <button type="button" className="btn ghost" aria-label={`Copy latest dictation from ${latestTime}`}
              onClick={() => void navigator.clipboard.writeText(latest.text).then(() => setCopiedLatest(true))}>
              {copiedLatest ? <Check size={14} aria-hidden="true" /> : <Copy size={14} aria-hidden="true" />}
              {copiedLatest ? "Copied" : "Copy"}
            </button>
            <button type="button" className="btn" aria-expanded={expanded} onClick={() => setExpanded(true)}>
              <span>Recent ({dictations.length})</span>
              <ChevronDown size={14} aria-hidden="true" />
            </button>
          </div>
        </div>
      ) : (
        <div className="dict-history-panel">
          <div className="dict-history-head">
            <button type="button" className="btn ghost dict-history-toggle" aria-expanded={expanded} onClick={() => setExpanded(false)}>
              <History size={15} aria-hidden="true" />
              <span>Recent dictations ({dictations.length})</span>
              <ChevronUp size={15} aria-hidden="true" />
            </button>
            <button type="button" className="btn ghost" onClick={() => { run(api.clearDictations()); setExpanded(false); }}>
              Clear
            </button>
          </div>
          <ul className="recent">
            {dictations.map((dictated) => (
              <RecentDictation key={dictated.id} dictated={dictated} modes={modes} busy={busy} run={run} />
            ))}
          </ul>
        </div>
      )}
    </section>
  );
}

function RecentDictation({ dictated, modes, busy, run }: {
  dictated: Dictated;
  modes: readonly ModeInfo[];
  /** Nothing can be written again just now. */
  busy: boolean;
  run: Run;
}) {
  const [copied, setCopied] = useState(false);
  const [rewriting, setRewriting] = useState(false);
  const [chosen, setChosen] = useState<number>();

  useEffect(() => {
    if (!copied) return;
    const done = setTimeout(() => setCopied(false), 2000);
    return () => clearTimeout(done);
  }, [copied]);

  const time = new Date(dictated.at).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
  const why = notPasted(dictated.pasted);
  const { again, unwritten } = dictated;
  const target = modes.find(({ mode }) => mode.id === chosen);
  const awayTo = (to: ModeInfo["to"]) => to === "thisDevice" ? "" : ` · ${sentTo(to)}`;
  const nameOf = (id: number | null) => modes.find(({ mode }) => mode.id === id)?.mode.name;
  const place = [dictated.app !== null && appName(dictated.app), nameOf(dictated.mode)].filter(Boolean).join(" · ");

  return (
    <li>
      <div className="recent-when">
        <time dateTime={new Date(dictated.at).toISOString()}>{time}</time>
        {place && <span>{place}</span>}
      </div>
      <div className="acts">
        {dictated.heard !== null && (
          <button type="button" className="btn ghost" aria-expanded={rewriting} disabled={busy}
            onClick={() => setRewriting((open) => !open)}>
            <RefreshCw size={13} aria-hidden="true" /> Rewrite
          </button>
        )}
        <button type="button" className="btn" aria-label={`Copy dictation from ${time}`}
          onClick={() => void navigator.clipboard.writeText(dictated.text).then(() => setCopied(true))}>
          {copied ? <Check size={14} aria-hidden="true" /> : <Copy size={14} aria-hidden="true" />}
          {copied ? "Copied" : "Copy"}
        </button>
      </div>
      <div className="recent-body">
        <p>{dictated.text}</p>
        {dictated.pasted === null && <div className="meta"><span>Pasting…</span></div>}
        {dictated.pasted === "copied" && (
          <div className="meta"><span className="badge">Copied</span><span>Left on the clipboard, as your settings ask.</span></div>
        )}
        {why !== null && (
          <div className="meta">
            <span className="badge fail"><TriangleExclamationPoint size={12} aria-hidden="true" /> Not pasted</span>
            <span>{why}</span>
          </div>
        )}
        {unwritten !== null && (
          <div className="meta">
            <span className="badge fail"><TriangleExclamationPoint size={12} aria-hidden="true" /> As you said it</span>
            <span>The language model did not write it: {unwritten}</span>
          </div>
        )}
        {rewriting && dictated.heard !== null && (
          <div className="meta recent-rewrite">
            <select aria-label={`Write the dictation from ${time} again as`} value={target?.mode.id ?? ""} disabled={busy}
              onChange={({ currentTarget }) => setChosen(Number(currentTarget.value))}>
              <option value="" disabled>Write again as…</option>
              {modes.map(({ mode, to }) => <option key={mode.id} value={mode.id}>{mode.name}{awayTo(to)}</option>)}
            </select>
            {target && (
              <button type="button" className="btn primary" disabled={busy} onClick={() => {
                setChosen(undefined);
                setRewriting(false);
                run(api.writeAgain(dictated.id, target.mode.id));
              }}>Write</button>
            )}
          </div>
        )}
        {again && (
          <div className="meta">
            <span role="status">
              {again.kind === "writing" ? `Writing as ${nameOf(again.mode) ?? "a deleted mode"}…`
                : again.kind === "copied" ? "Copied. Paste it where you want it."
                : again.kind === "notCopied" ? "Written, but Stenna couldn’t use the clipboard. Press Copy to try again."
                : `It did not work: ${again.why}`}
            </span>
          </div>
        )}
      </div>
    </li>
  );
}

/** Why a dictation was not pasted, or `null` if it was (or still may be). */
function notPasted(pasted: Pasted | null): string | null {
  switch (pasted) {
    case "blocked": return "That app runs as administrator, so Windows blocked the paste. The text was left on the clipboard.";
    case "notAllowed": return "macOS doesn’t let Stenna paste yet, so the text was left on the clipboard. Allow Stenna in System Settings → Privacy & Security → Accessibility.";
    case "noTool": return "Install wtype or ydotool to paste. The text was left on the clipboard.";
    case "refused": return "Your desktop blocked the paste, so the text was left on the clipboard.";
    case "keysHeld": return "Keys were still held down, so the text was left on the clipboard.";
    case "noClipboard": return "Stenna couldn’t use the clipboard.";
    case "windowChanged": return "Another window came in front, so the text was left on the clipboard instead.";
    case "unknownWindow": return "Your desktop doesn’t say which window has focus, so the text was left on the clipboard instead.";

    case "sent": case "copied": case null: return null;
  }
}
