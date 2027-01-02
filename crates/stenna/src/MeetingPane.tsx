import { Menu, MenuContent, MenuItem, MenuSeparator } from "@ui-sdk/react/menu";
import { ArrowLeft, Bookmark, ChevronDown, ChevronUp, Mic, Pause, Play, Search, X } from "lucide-react";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { api } from "./api";
import type { Detail, Hit, Moment, Overview, Playhead, Redo, Term } from "./bindings";
import { StartDictation } from "./Dictation";
import type { MentionPerson } from "./livePreview";
import { MeetingHeader } from "./MeetingHeader";
import { Matches, MeetingNotes } from "./MeetingNotes";
import { MyNotes } from "./NoteEditor";
import { PlayerBar, usePlayhead } from "./PlayerBar";
import { RecordingDetails } from "./Recording";
import type { SettingsTab } from "./SettingsDialog";
import { useShell } from "./shell";
import { SpeakersPanel, type PersonLink } from "./SpeakersPanel";
import { clock, displayName, percent, shortClock, speakerNameColor, speechName } from "./text";
import { MomentMark, PauseMark, TranscriptLine, type Heard, type Line } from "./TranscriptLine";

export type MeetingTab = "summary" | "notes" | "transcript" | "speakers";

const tabLabels: Record<MeetingTab, string> = {
  summary: "Summary",
  notes: "My notes",
  transcript: "Transcript",
  speakers: "Speakers",
};

const exactly = (at: number) => at;

/** Remembers scroll position per meeting and tab so returning lands where you left off. */
const scrollMemory = new Map<string, number>();

/** Puts a row in the middle of its scroller, or its first words at the top if it is taller. */
function scrollToRow(scroller: HTMLElement, row: Element, smooth = false) {
  const { top, height } = row.getBoundingClientRect();
  const at = top - scroller.getBoundingClientRect().top + scroller.scrollTop;
  const spare = Math.max(0, scroller.clientHeight - height);
  scroller.scrollTo({ top: Math.max(0, at - spare / 2), behavior: smooth ? "smooth" : "auto" });
}

type ReturnTo =
  | { tab: "summary" }
  | { tab: "notes" }
  | { tab: "speakers"; speakerId: number };

type Props = {
  overview: Overview;
  detail: Detail;
  query: string;
  /** What the search looks for, marked in the transcript and notes. */
  terms: readonly Term[];
  /** This meeting's matching lines, in time order. */
  hits: readonly Hit[];
  otherMatchCount: number;
  active: number | undefined;
  setActive: (segment: number | undefined) => void;
  /** Optional navigation request from outside (search hit, person link, speakers-to-name). */
  requestedTab?: { tab: MeetingTab; seq: number };
  /** Runs a request, and shows why it failed. */
  run: (request: Promise<unknown>) => void;
  say: (message: string) => void;
  openSettings: (tab?: SettingsTab) => void;
  close: () => void;
  /** How many meetings have a speaker label, and how to see them in People. */
  personLink: PersonLink | undefined;
};

/**
 * Unified Tabbed Document (V5): one calm, centered document column with an
 * underline tab bar for Summary, My notes, Transcript, and Speakers.
 */
export function MeetingPane({
  overview, detail, query, terms, hits, otherMatchCount, active, setActive,
  requestedTab, run, say, openSettings, close, personLink,
}: Props) {
  const { covered } = useShell();
  const { meeting, speakers, moments, rows } = detail;
  const isLive = overview.recording?.meeting === meeting.id;
  const lines = useMemo(() => rows.filter((row): row is Line => row.kind === "line"), [rows]);
  const lineById = useMemo(() => new Map(lines.map((line) => [line.id, line])), [lines]);
  const unnamedCount = useMemo(() => speakers.filter((s) => s.givenName === null).length, [speakers]);

  const availableTabs = useMemo<readonly MeetingTab[]>(() => {
    if (isLive) return ["notes", "transcript"];
    return speakers.length > 0
      ? ["summary", "notes", "transcript", "speakers"]
      : ["summary", "notes", "transcript"];
  }, [isLive, speakers.length]);

  const [tab, setTab] = useState<MeetingTab>(() => {
    if (requestedTab && availableTabs.includes(requestedTab.tab)) return requestedTab.tab;
    return isLive ? "notes" : "summary";
  });

  // Keep active tab valid if meeting transitions (e.g. live -> ready or speakers updated).
  const activeTab: MeetingTab = availableTabs.includes(tab) ? tab : availableTabs[0];

  const lastRequestSeq = useRef(requestedTab?.seq ?? 0);
  useEffect(() => {
    if (!requestedTab || requestedTab.seq === lastRequestSeq.current) return;
    lastRequestSeq.current = requestedTab.seq;
    if (availableTabs.includes(requestedTab.tab)) {
      setTab(requestedTab.tab);
      setReturnTo(undefined);
    }
  }, [requestedTab, availableTabs]);

  // Line highlighted via a Summary citation or "Show in transcript" from Speakers.
  const [highlighted, setHighlighted] = useState<{ segment: number; speakerId?: number }>();
  const [returnTo, setReturnTo] = useState<ReturnTo>();

  const scrollRef = useRef<HTMLDivElement>(null);

  const selectTab = useCallback((next: MeetingTab) => {
    if (!availableTabs.includes(next)) return;
    const scroller = scrollRef.current;
    if (scroller) scrollMemory.set(`${meeting.id}:${activeTab}`, scroller.scrollTop);
    setTab(next);
    if (next !== "transcript") {
      setReturnTo(undefined);
      setHighlighted(undefined);
    }
  }, [availableTabs, meeting.id, activeTab]);

  const mentionPeople = useMemo<readonly MentionPerson[]>(() => {
    const list: MentionPerson[] = speakers.map((s) => {
      const link = personLink?.(s.name);
      return {
        name: s.name,
        detail: link
          ? `${link.meetings} ${link.meetings === 1 ? "meeting" : "meetings"}`
          : "In this meeting",
        color: speakerNameColor({ kind: "remote", speaker: s.id }, speakers),
        open: link ? link.open : () => selectTab("speakers"),
      };
    });
    if (lines.some((l) => l.voice.kind === "me" && !l.dictation)) {
      list.push({ name: "You", detail: "In this meeting" });
    }
    return list;
  }, [speakers, lines, personLink, selectTab]);

  const momentAt = useMemo(() => new Map(moments.map((moment) => [moment.at, moment])), [moments]);

  // Choosing lines to transcribe or detect speakers in again.
  const [picking, setPicking] = useState<Picking>();
  const [lineMenuFor, setLineMenuFor] = useState<number>();
  const [editing, setEditing] = useState<number>();
  const [activeMoment, setActiveMoment] = useState<number>();
  const [showDictation, setShowDictation] = useState(true);
  const stopEditing = useCallback(() => setEditing(undefined), []);

  useEffect(() => {
    setPicking(undefined);
    setEditing(undefined);
    setHighlighted(undefined);
    setReturnTo(undefined);
    setActiveMoment(undefined);
    setShowDictation(true);
    setTab((now) => (isLive ? "notes" : now === "notes" ? "summary" : "summary"));
  }, [meeting.id]);

  const dictationCount = useMemo(() => lines.filter((line) => line.dictation).length, [lines]);
  const visibleRows = useMemo(
    () => (showDictation || dictationCount === 0
      ? rows
      : rows.filter((row) => row.kind !== "line" || !row.dictation)),
    [rows, showDictation, dictationCount],
  );
  useEffect(() => {
    if (!showDictation && active !== undefined && lineById.get(active)?.dictation) {
      setShowDictation(true);
    }
  }, [active, lineById, showDictation]);

  const busy = overview.redoing.some((r) => r.meeting === meeting.id);
  const [asking, setAsking] = useState<Redo>();
  const lineActions = !isLive && meeting.state.kind === "ready" && !busy && !picking;
  const picked = useMemo(() => {
    if (picking?.first === undefined) return [];
    const from = lines.findIndex((line) => line.id === picking.first);
    const to = picking.toEnd ? lines.length - 1
      : picking.last === undefined ? from : lines.findIndex((line) => line.id === picking.last);
    if (from < 0 || to < 0) return [];
    return lines.slice(Math.min(from, to), Math.max(from, to) + 1);
  }, [picking, lines]);
  const pickedIds = useMemo(() => new Set(picked.map((line) => line.id)), [picked]);
  const pickLine = useCallback((segment: number) => setPicking((now) => {
    if (!now) return now;
    const { redo, first, last, toEnd } = now;
    return first === undefined || last !== undefined || toEnd ? { redo, toEnd, first: segment } : { ...now, last: segment };
  }), []);
  const pickedFirst = picked.at(0);
  const pickedLast = picked.at(-1);
  function redoPicked() {
    if (picking && pickedFirst && pickedLast) run(api.redo(meeting.id, picking.redo, [pickedFirst.id, pickedLast.id]));
    setPicking(undefined);
  }

  const [moving, setMoving] = useState<number>();
  const hasSearchHits = query.trim().length > 0 && hits.length > 0;
  const [listMatches, setListMatches] = useState(false);

  const writingNotes = overview.writingNotes.includes(meeting.id);
  const notesError = overview.notesFailure?.meeting === meeting.id ? overview.notesFailure.error : undefined;

  // A summary being written cites the lines a redo would replace.
  const canRedoLines = overview.models.ready && !writingNotes;
  const canWriteNotes = !isLive && meeting.state.kind === "ready" && !busy && lines.some((line) => !line.dictation);
  const transcriptShown = activeTab === "transcript";

  const focusSource = useRef(false);
  /** The transcript is opening to show a chosen line. */
  const asked = useRef(false);
  const following = useRef(true);
  const ownScroll = useRef(false);

  // Restore saved scroll position when switching to non-transcript tabs or reopening a meeting.
  useLayoutEffect(() => {
    const element = scrollRef.current;
    if (!element) return;
    if (activeTab !== "transcript") {
      element.scrollTop = scrollMemory.get(`${meeting.id}:${activeTab}`) ?? 0;
    } else if (!asked.current && active === undefined && activeMoment === undefined) {
      element.scrollTop = scrollMemory.get(`${meeting.id}:transcript`) ?? 0;
    }
    return () => {
      scrollMemory.set(`${meeting.id}:${activeTab}`, element.scrollTop);
    };
  }, [meeting.id, activeTab]);

  useLayoutEffect(() => {
    const element = scrollRef.current;
    if (!element || !transcriptShown) return;
    const row = active === undefined ? null : element.querySelector<HTMLElement>(`[data-segment="${active}"]`);
    if (!row) return;
    ownScroll.current = true;
    scrollToRow(element, row);
    if (focusSource.current) {
      focusSource.current = false;
      row.focus({ preventScroll: true });
    }
  }, [active, transcriptShown]);

  useLayoutEffect(() => {
    const element = scrollRef.current;
    if (!element || activeMoment === undefined || !transcriptShown) return;
    const row = element.querySelector<HTMLElement>(`[data-moment="${activeMoment}"]`);
    if (!row) return;
    ownScroll.current = true;
    scrollToRow(element, row);
    if (focusSource.current) {
      focusSource.current = false;
      row.focus({ preventScroll: true });
    }
  }, [activeMoment, transcriptShown]);

  useLayoutEffect(() => {
    const element = scrollRef.current;
    if (element && isLive && transcriptShown && following.current) {
      element.scrollTop = element.scrollHeight;
    }
  }, [rows, isLive, transcriptShown]);

  const playhead = overview.playhead?.meeting === meeting.id ? overview.playhead : null;
  const lineAt = useCallback((at: number) => lines.findLast((line) => line.at <= at)?.id, [lines]);
  const playedLine = usePlayhead(playhead, lineAt);
  const meetingLineId = useMemo(() => {
    if (!playhead) return undefined;
    if (playhead.example) {
      return playhead.example.returnTo !== null ? lineAt(playhead.example.returnTo) : undefined;
    }
    return playedLine;
  }, [playhead, playedLine, lineAt]);
  const currentId = meetingLineId;
  const current = currentId === undefined ? undefined : lineById.get(currentId);
  const reading = useRef(true);
  const [away, setAway] = useState(false);
  const exampleAt = usePlayhead(playhead?.example ? playhead : null, exactly) ?? playhead?.at ?? 0;

  function currentInView() {
    const row = scrollRef.current?.querySelector(".line[data-current]")?.getBoundingClientRect();
    const view = scrollRef.current?.getBoundingClientRect();
    if (!row || !view) return true;
    return row.bottom > view.top && row.top < view.bottom;
  }

  function showCurrent(smooth = true) {
    reading.current = true;
    ownScroll.current = false;
    setAway(false);
    const still = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const row = scrollRef.current?.querySelector(".line[data-current]");
    if (scrollRef.current && row) scrollToRow(scrollRef.current, row, smooth && !still);
  }

  // Opening the transcript shows the line being played, unless jumping to a specific citation/moment.
  const wasTranscriptHidden = useRef(!transcriptShown);
  useLayoutEffect(() => {
    const opened = wasTranscriptHidden.current && transcriptShown;
    wasTranscriptHidden.current = !transcriptShown;
    if (!transcriptShown) {
      setAway(false);
      return;
    }
    if (currentId === undefined || playhead?.example) return;
    if (asked.current) {
      asked.current = false;
      return;
    }
    if (opened || reading.current || currentInView()) showCurrent(!opened);
    else setAway(true);
  }, [currentId, transcriptShown, playhead?.example]);

  function jumpTo(segment: number) {
    ownScroll.current = true;
    setActiveMoment(undefined);
    setActive(segment);
    const row = scrollRef.current?.querySelector(`[data-segment="${segment}"]`);
    if (scrollRef.current && row) scrollToRow(scrollRef.current, row);
  }

  /** Jumps to a marked moment in the transcript and moves the playhead without auto-playing (#108). */
  function jumpToMoment(moment: Moment) {
    reading.current = false;
    setActive(undefined);
    setActiveMoment(moment.id);
    if (!transcriptShown) {
      if (activeTab === "notes" || activeTab === "summary") {
        setReturnTo({ tab: activeTab });
      }
      asked.current = true;
      focusSource.current = true;
      if (scrollRef.current) scrollMemory.set(`${meeting.id}:${activeTab}`, scrollRef.current.scrollTop);
      setTab("transcript");
    } else {
      ownScroll.current = true;
      const row = scrollRef.current?.querySelector(`[data-moment="${moment.id}"]`);
      if (scrollRef.current && row) scrollToRow(scrollRef.current, row);
    }
    if (!isLive && meeting.state.kind === "ready" && detail.end > 0) {
      const keepPlaying = Boolean(playhead && !playhead.example && playhead.playing);
      run(api.seek(meeting.id, moment.at, keepPlaying));
    }
  }

  function removeMoment(id: number) {
    if (activeMoment === id) setActiveMoment(undefined);
    run(api.deleteMoment(id));
  }

  /** Marks or unmarks a transcript line's start timestamp as a moment (#108). */
  const toggleLineMoment = useCallback((line: Line) => {
    const existing = momentAt.get(line.at);
    if (existing) {
      if (activeMoment === existing.id) setActiveMoment(undefined);
      run(api.deleteMoment(existing.id));
    } else {
      run(api.addMoment(meeting.id, line.at));
    }
  }, [momentAt, activeMoment, meeting.id, run]);

  const lineMenuLine = lineMenuFor === undefined ? undefined : lineById.get(lineMenuFor);
  const lineMenuMarked = lineMenuLine !== undefined && momentAt.has(lineMenuLine.at);

  /** Citation pill in Summary -> switches to Transcript at that line with `← Back to Summary`. */
  function openSourceFromSummary(segment: number) {
    reading.current = false;
    setHighlighted({ segment });
    setReturnTo({ tab: "summary" });
    setActiveMoment(undefined);
    asked.current = true;
    focusSource.current = true;
    if (scrollRef.current) scrollMemory.set(`${meeting.id}:${activeTab}`, scrollRef.current.scrollTop);
    setActive(segment);
    setTab("transcript");
  }

  /** "Show in transcript" from Speakers -> switches to Transcript at that line with return bar. */
  function openExampleSource(segment: number, speakerId: number) {
    reading.current = false;
    setHighlighted({ segment, speakerId });
    setReturnTo({ tab: "speakers", speakerId });
    setActiveMoment(undefined);
    asked.current = true;
    focusSource.current = true;
    if (scrollRef.current) scrollMemory.set(`${meeting.id}:${activeTab}`, scrollRef.current.scrollTop);
    setActive(segment);
    setTab("transcript");
  }

  function goBackFromTranscript() {
    if (!returnTo) return;
    const target = returnTo.tab;
    setReturnTo(undefined);
    setHighlighted(undefined);
    if (availableTabs.includes(target)) setTab(target);
  }

  const seek = useCallback((at: number, playing: boolean) => {
    reading.current = true;
    setHighlighted(undefined);
    return api.seek(meeting.id, at, playing);
  }, [meeting.id]);

  const play = useCallback((line: Line, heard: Heard) => {
    reading.current = true;
    run(heard === "playing" ? api.pausePlayback() : heard === "paused" ? api.resumePlayback() : seek(line.at, true));
  }, [seek, run]);

  function closePlayer() {
    run(api.stopPlayback());
    if (active === currentId) setActive(undefined);
  }

  const startMoving = useCallback((segment: number) => setMoving((now) => (now === segment ? undefined : segment)), []);
  const found = hits.findIndex(({ segment }) => segment === active);

  function step(by: number) {
    const next = found < 0 ? hits.at(by > 0 ? 0 : -1) : hits[(found + by + hits.length) % hits.length];
    if (next) jumpTo(next.segment);
  }

  function onTabKeyDown(event: KeyboardEvent<HTMLElement>) {
    const idx = availableTabs.indexOf(activeTab);
    if (idx < 0) return;
    let nextIdx: number | undefined;
    if (event.key === "ArrowRight") nextIdx = (idx + 1) % availableTabs.length;
    else if (event.key === "ArrowLeft") nextIdx = (idx - 1 + availableTabs.length) % availableTabs.length;
    else if (event.key === "Home") nextIdx = 0;
    else if (event.key === "End") nextIdx = availableTabs.length - 1;
    if (nextIdx === undefined) return;
    event.preventDefault();
    const nextTab = availableTabs[nextIdx];
    selectTab(nextTab);
    requestAnimationFrame(() => document.getElementById(`tab-${nextTab}`)?.focus());
  }

  const lastLineId = lines.at(-1)?.id;
  const proc = overview.processing.find((p) => p.meeting === meeting.id);
  const returnSpeaker = returnTo?.tab === "speakers"
    ? speakers.find((s) => s.id === returnTo.speakerId)
    : undefined;
  const exampleClip = returnTo?.tab === "speakers" && playhead?.example?.speaker === returnTo.speakerId
    ? playhead.example
    : null;

  // Nothing plays yet, but a recorded meeting can.
  const idle = !isLive && playhead === null && meeting.state.kind === "ready" && detail.end > 0;
  const player: Playhead | null = isLive ? null
    : playhead ?? (idle ? { meeting: meeting.id, at: 0, playing: false, example: null } : null);

  return (
    <main className="main-col doc-main" inert={covered}>
      <div
        ref={scrollRef}
        className="doc-scroll"
        onWheel={() => { ownScroll.current = true; }}
        onTouchMove={() => { ownScroll.current = true; }}
        onPointerDown={() => { ownScroll.current = true; }}
        onKeyDown={() => { ownScroll.current = true; }}
        onScroll={({ currentTarget: at }) => {
          if (!transcriptShown) return;
          following.current = at.scrollHeight - at.scrollTop - at.clientHeight < 80;
          if (ownScroll.current && playhead && !playhead.example) {
            reading.current = currentInView();
            setAway(!reading.current);
          }
        }}
      >
        <article className="doc-col">
          <MeetingHeader
            overview={overview}
            detail={detail}
            lines={lines}
            isLive={isLive}
            openSpeakers={() => selectTab("speakers")}
            close={close}
            asking={asking}
            ask={setAsking}
            run={run}
            say={say}
          />

          {meeting.state.kind === "processing" && (
            <div className="proc" role="status">
              <div className="proc-row">
                <strong>Finding who said what</strong>
                <span>
                  {proc ? `${percent(proc.progress)} · ` : ""}You can read now.
                </span>
              </div>
              <div className="pbar">
                <i style={{ width: `${Math.round((proc?.progress ?? 0.15) * 100)}%` }} />
              </div>
            </div>
          )}

          <nav className="doc-tabs" role="tablist" aria-label="Meeting sections" onKeyDown={onTabKeyDown}>
            {availableTabs.map((id) => {
              const selected = activeTab === id;
              return (
                <button
                  key={id}
                  id={`tab-${id}`}
                  type="button"
                  role="tab"
                  className="doc-tab"
                  aria-selected={selected}
                  aria-controls={`tabpanel-${id}`}
                  tabIndex={selected ? 0 : -1}
                  onClick={() => selectTab(id)}
                >
                  <span className="doc-tab-label">{tabLabels[id]}</span>
                  {id === "transcript" && lines.length > 0 && (
                    <span className="doc-tab-count">{lines.length}</span>
                  )}
                  {id === "speakers" && (
                    <>
                      <span className="doc-tab-count">{speakers.length}</span>
                      {unnamedCount > 0 && (
                        <span className="doc-tab-badge">{unnamedCount} unnamed</span>
                      )}
                    </>
                  )}
                </button>
              );
            })}
          </nav>

          {availableTabs.includes("summary") && (
            <div id="tabpanel-summary" role="tabpanel" aria-labelledby="tab-summary" hidden={activeTab !== "summary"} className="doc-panel doc-summary">
              <MeetingNotes
                overview={overview}
                detail={detail}
                lineById={lineById}
                terms={terms}
                currentId={currentId}
                playing={playhead?.playing ?? false}
                canWriteNotes={canWriteNotes}
                writing={writingNotes}
                error={notesError}
                openSource={openSourceFromSummary}
                openSettings={openSettings}
                run={run}
              />
            </div>
          )}

          {availableTabs.includes("notes") && (
            <div id="tabpanel-notes" role="tabpanel" aria-labelledby="tab-notes" hidden={activeTab !== "notes"} className="doc-panel doc-notes">
              {moments.length > 0 && (
                <section className="moments-bar" aria-label="Marked moments">
                  <div className="moments-head">
                    <Bookmark size={13} aria-hidden="true" />
                    <span>Marked moments</span>
                    <small>{moments.length}</small>
                  </div>
                  <div className="moments-list">
                    {moments.map((moment) => (
                      <span key={moment.id} className="moment-chip" data-active={activeMoment === moment.id || undefined}>
                        <button
                          type="button"
                          className="moment-chip-jump"
                          aria-label={`Jump to marked moment at ${clock(moment.at)}`}
                          onClick={() => jumpToMoment(moment)}
                        >
                          {clock(moment.at)}
                        </button>
                        <button
                          type="button"
                          className="moment-chip-del"
                          aria-label={`Remove mark at ${clock(moment.at)}`}
                          title="Remove mark"
                          onClick={() => removeMoment(moment.id)}
                        >
                          <X size={12} aria-hidden="true" />
                        </button>
                      </span>
                    ))}
                  </div>
                </section>
              )}

              <MyNotes
                key={meeting.id}
                hideHeading
                meeting={meeting.id}
                saved={detail.myNotes}
                people={mentionPeople}
                action={isLive && !overview.settings.mobile
                  ? (box) => <StartDictation overview={overview} box={box} run={run} /> : undefined}
              />

              {isLive && overview.recording && (
                <RecordingDetails
                  overview={overview}
                  recording={overview.recording}
                  lines={lines}
                  run={run}
                />
              )}
            </div>
          )}

          {availableTabs.includes("transcript") && (
            <div id="tabpanel-transcript" role="tabpanel" aria-labelledby="tab-transcript" hidden={activeTab !== "transcript"} className="doc-panel doc-transcript">
              {activeTab === "transcript" && (
                <>
              {returnTo && (
                <div className="doc-return-bar">
                  <button type="button" className="btn ghost sm doc-return-btn" onClick={goBackFromTranscript}>
                    <ArrowLeft size={14} aria-hidden="true" />
                    {returnTo.tab === "summary"
                      ? "Back to Summary"
                      : returnTo.tab === "notes"
                        ? "Back to My notes"
                        : `Back to ${returnSpeaker?.name ?? "Speakers"}`}
                  </button>
                  {exampleClip && (
                    <div className="doc-return-clip">
                      <button
                        type="button"
                        className="ex-play sm"
                        aria-label={playhead?.playing ? "Pause example" : "Play example"}
                        onClick={() => run(playhead?.playing ? api.pausePlayback() : api.resumePlayback())}
                      >
                        {playhead?.playing
                          ? <Pause size={13} fill="currentColor" aria-hidden="true" />
                          : <Play size={13} fill="currentColor" style={{ marginLeft: 1 }} aria-hidden="true" />}
                      </button>
                      <span className="muted goback-time">
                        Example {shortClock(Math.max(0, exampleAt - exampleClip.clip.at))} of {shortClock(Math.max(1000, exampleClip.clip.end - exampleClip.clip.at))}
                      </span>
                    </div>
                  )}
                </div>
              )}

              {hasSearchHits && (
                <div className="findbar doc-bar" role="group" aria-label="Matching lines">
                  <Search size={14} aria-hidden="true" />
                  <span>
                    {found < 0
                      ? <>“{query}” · {hits.length} {hits.length === 1 ? "match" : "matches"}</>
                      : <>“{query}” · match <b>{found + 1}</b> of {hits.length}</>}
                  </span>
                  <span className="sp" />
                  <button type="button" className="btn sm" aria-expanded={listMatches} onClick={() => setListMatches((on) => !on)}>
                    {listMatches ? "Hide list" : "List"}
                  </button>
                  <button type="button" className="btn sm" aria-label="Previous match" title="Previous match" onClick={() => step(-1)}>
                    <ChevronUp size={15} aria-hidden="true" />
                  </button>
                  <button type="button" className="btn sm" aria-label="Next match" title="Next match" onClick={() => step(1)}>
                    <ChevronDown size={15} aria-hidden="true" />
                  </button>
                </div>
              )}

              {hasSearchHits && listMatches && (
                <div className="match-list doc-match-list">
                  <Matches hits={hits} speakers={speakers} lineById={lineById} active={active} otherMatchCount={otherMatchCount} openSource={jumpTo} />
                </div>
              )}

              {picking && (
                <PickBar picking={picking} count={picked.length} from={pickedFirst?.at} ready={canRedoLines && !busy}
                  setToEnd={(toEnd) => setPicking({ ...picking, toEnd })}
                  cancel={() => setPicking(undefined)} confirm={redoPicked} />
              )}

              {dictationCount > 0 && (
                <div className="findbar doc-bar" role="group" aria-label="Dictation filter">
                  <Mic size={14} aria-hidden="true" />
                  <span>
                    {dictationCount} {dictationCount === 1 ? "dictation line" : "dictation lines"}
                    {!showDictation && " hidden"}
                  </span>
                  <span className="sp" />
                  <button
                    type="button"
                    className="btn sm"
                    aria-pressed={!showDictation}
                    onClick={() => setShowDictation((shown) => !shown)}
                  >
                    {showDictation ? "Hide dictation" : "Show dictation"}
                  </button>
                </div>
              )}

              {!isLive && detail.staleLines > 0 && (
                <div className="findbar doc-bar wordsbar" role="status">
                  <span>
                    Your words changed since this meeting was transcribed.{" "}
                    <b>{detail.staleLines} {detail.staleLines === 1 ? "line" : "lines"}</b> would be written differently.
                  </span>
                  <span className="sp" />
                  <button type="button" className="btn sm" onClick={() => openSettings("words")}>Edit words</button>
                  <button type="button" className="btn primary sm" onClick={() => run(api.refixMeeting(meeting.id))}>
                    Update transcript
                  </button>
                </div>
              )}

              <section className="transcript doc-transcript-list" aria-label="Transcript">
                <Menu
                  onPayloadChange={(payload) => setLineMenuFor(typeof payload === "number" ? payload : undefined)}
                  onAction={(value) => {
                    if (lineMenuFor === undefined) return;
                    if (value === "mark") {
                      const line = lineById.get(lineMenuFor);
                      if (line) toggleLineMoment(line);
                    }
                    if (value === "edit") setEditing(lineMenuFor);
                    if (value === "again") run(api.redo(meeting.id, "transcript", [lineMenuFor, lineMenuFor]));
                    if (value === "from-here") setPicking({ redo: "transcript", first: lineMenuFor });
                    if (value === "speakers-from-here") setPicking({ redo: "speakers", first: lineMenuFor });
                  }}>
                  {visibleRows.map((row) => row.kind === "pause" ? (
                    <PauseMark key={`pause-${row.at}`} at={row.at} length={row.length} live={isLive} />
                  ) : row.kind === "moment" ? (
                    <MomentMark
                      key={`moment-${row.id}`}
                      id={row.id}
                      at={row.at}
                      active={activeMoment === row.id}
                      onSelect={() => jumpToMoment({ id: row.id, at: row.at })}
                      onDelete={() => removeMoment(row.id)}
                    />
                  ) : (
                    <TranscriptLine
                      key={row.id}
                      line={row}
                      speakers={speakers}
                      terms={terms}
                      active={active === row.id}
                      found={found >= 0 && active === row.id}
                      highlighted={highlighted?.segment === row.id}
                      heard={row.id !== currentId ? undefined : (!playhead?.example && playhead?.playing) ? "playing" : "paused"}
                      canPlay={!isLive}
                      liveTail={isLive && !overview.recording?.paused && row.id === lastLineId}
                      moving={moving === row.id}
                      pick={picking ? pickLine : undefined}
                      picked={pickedIds.has(row.id)}
                      hasMenu={lineActions}
                      marked={momentAt.has(row.at)}
                      toggleMoment={picking ? undefined : toggleLineMoment}
                      editing={editing === row.id}
                      stopEditing={stopEditing}
                      play={play}
                      move={startMoving}
                      run={run}
                    />
                  ))}
                  <MenuContent className="menu">
                    <MenuItem value="mark">{lineMenuMarked ? "Remove moment" : "Mark moment"}</MenuItem>
                    <MenuItem value="edit">Edit text</MenuItem>
                    <MenuSeparator />
                    <MenuItem value="again" disabled={!canRedoLines}>Transcribe this line again</MenuItem>
                    <MenuItem value="from-here" disabled={!canRedoLines}>Transcribe from here…</MenuItem>
                    <MenuItem value="speakers-from-here" disabled={!canRedoLines}>
                      Detect speakers from here…
                    </MenuItem>
                  </MenuContent>
                </Menu>

                {!lines.length && (
                  <p className="empty-transcript">
                    {isLive
                      ? overview.recording?.paused
                        ? "Nothing is being recorded. Resume to carry on."
                        : "Listening… speech appears here as people talk."
                      : meeting.state.kind === "processing"
                        ? "Still transcribing this meeting."
                        : "Nothing was said in this meeting."}
                  </p>
                )}
              </section>

              {!isLive && meeting.state.kind === "ready" && (
                <footer className="doc-tab-foot">
                  <span className="notes-src">
                    {detail.speechModel !== null
                      ? `Transcribed with ${speechName(overview.models, detail.speechModel)}`
                      : "Voice model not recorded"}
                  </span>
                  <button
                    type="button"
                    className="btn ghost sm"
                    disabled={busy || writingNotes || picking !== undefined}
                    onClick={() => setAsking("transcript")}
                  >
                    Transcribe again…
                  </button>
                </footer>
              )}
                </>
              )}
            </div>
          )}

          {availableTabs.includes("speakers") && (
            <div id="tabpanel-speakers" role="tabpanel" aria-labelledby="tab-speakers" hidden={activeTab !== "speakers"} className="doc-panel doc-speakers">
              <SpeakersPanel
                speakers={speakers}
                lines={lines}
                end={detail.end}
                lineById={lineById}
                meeting={meeting.id}
                playhead={playhead}
                meetingPlayerVisible={player !== null}
                personLink={personLink}
                openSource={openExampleSource}
                run={run}
              />
            </div>
          )}
        </article>
      </div>

      {transcriptShown && away && current && (
        <div className="back-to-line">
          <button type="button" className="btn primary" onClick={() => showCurrent()}>
            ↓ Back to playback · {displayName(current.name)}, {clock(current.at)}
          </button>
        </div>
      )}

      {player && (
        <PlayerBar
          playhead={player}
          idle={idle}
          end={detail.end}
          speed={overview.settings.playbackSpeed}
          moments={moments}
          onSelectMoment={jumpToMoment}
          seek={seek}
          close={closePlayer}
          run={run}
        />
      )}
    </main>
  );
}

type Picking = { redo: Redo; first?: number; last?: number; toEnd?: boolean };

/** Says which lines are chosen to do again, with "To the end" and the buttons that act on them. */
function PickBar({ picking, count, from, ready, setToEnd, cancel, confirm }: {
  picking: Picking;
  /** How many lines are chosen. */
  count: number;
  /** When the first chosen line starts. */
  from: number | undefined;
  /** The transcript is free to be done again. */
  ready: boolean;
  setToEnd: (toEnd: boolean) => void;
  cancel: () => void;
  confirm: () => void;
}) {
  const speakers = picking.redo === "speakers";
  const lines = <b>{count} {count === 1 ? "line" : "lines"}</b>;
  const span = <>from {from === undefined ? "" : clock(from)}{picking.toEnd ? " to the end" : ""}</>;
  const message = from === undefined
    ? speakers ? "Choose the first line to detect speakers in." : "Choose the first line to transcribe again."
    : picking.last === undefined && !picking.toEnd
      ? <>Choose the last line, or {speakers ? "detect speakers in" : "transcribe"} the line at <b>{clock(from)}</b> on its own.</>
      : speakers ? <>Detect speakers in {lines}, {span}.</> : <>Transcribe {lines} again, {span}.</>;
  return (
    <div className="findbar doc-bar pickbar" role="group"
      aria-label={speakers ? "Choose lines to detect speakers in" : "Choose lines to transcribe again"}>
      <span aria-live="polite">{message}</span>
      <span className="sp" />
      <label className="pick-end">
        <input type="checkbox" checked={picking.toEnd ?? false} onChange={({ currentTarget }) => setToEnd(currentTarget.checked)} />
        To the end
      </label>
      <button type="button" className="btn sm" onClick={cancel}>Cancel</button>
      <button type="button" className="btn primary sm" disabled={from === undefined || !ready} onClick={confirm}>
        {speakers ? "Detect speakers" : "Transcribe again"}
      </button>
    </div>
  );
}
