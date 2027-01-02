import { Pause } from "lucide-react";
import { Fragment, useMemo, type CSSProperties, type ReactNode } from "react";
import type { MeetingNotes, Speaker, Term } from "./bindings";
import { clock, displayName, speakerNameColor, termPattern } from "./text";
import type { Line } from "./TranscriptLine";

type Cite = {
  id: number;
  at: number;
  name: string;
  shortName: string;
  text: string;
  color: string | undefined;
};

/** Renders plain text with search terms highlighted in `<mark>`. */
function highlightTerms(text: string, pattern: RegExp | undefined, keyPrefix: string): ReactNode {
  if (!pattern || !text) return text;
  return text.split(pattern).map((part, i) =>
    i % 2 ? <mark key={`${keyPrefix}-m${i}`}>{part}</mark> : <Fragment key={`${keyPrefix}-t${i}`}>{part}</Fragment>,
  );
}

/**
 * Lightweight inline Markdown renderer for summary items: handles inline code,
 * links, bold, italic, strikethrough and escaped characters, while marking
 * active search terms inside text runs.
 */
function renderInline(text: string, pattern: RegExp | undefined, keyPrefix = "md"): ReactNode[] {
  const token = /\\([\\`*_[\]<>#|~])|`([^`]+)`|\[([^\]]+)\]\(([^)\s]+)\)|\*\*([^*]+)\*\*|__([^_]+)__|~~([^~]+)~~|\*([^*]+)\*|_([^_]+)_/g;
  const out: ReactNode[] = [];
  let last = 0;
  let idx = 0;

  for (const match of text.matchAll(token)) {
    const start = match.index ?? 0;
    if (start > last) {
      out.push(
        <Fragment key={`${keyPrefix}-p${idx++}`}>
          {highlightTerms(text.slice(last, start), pattern, `${keyPrefix}-h${idx}`)}
        </Fragment>,
      );
    }
    const [full, escaped, code, linkLabel, linkHref, boldA, boldB, strike, emA, emB] = match;
    if (escaped !== undefined) {
      out.push(highlightTerms(escaped, pattern, `${keyPrefix}-e${idx++}`));
    } else if (code !== undefined) {
      out.push(
        <code key={`${keyPrefix}-c${idx++}`} className="ed-code">
          {highlightTerms(code, pattern, `${keyPrefix}-ch${idx}`)}
        </code>,
      );
    } else if (linkLabel !== undefined && linkHref !== undefined) {
      const safe = /^(https?:|mailto:)/i.test(linkHref);
      if (safe) {
        out.push(
          <a key={`${keyPrefix}-a${idx++}`} className="ed-link" href={linkHref} target="_blank" rel="noreferrer">
            {renderInline(linkLabel, pattern, `${keyPrefix}-al${idx}`)}
          </a>,
        );
      } else {
        out.push(highlightTerms(linkLabel, pattern, `${keyPrefix}-at${idx++}`));
      }
    } else if (boldA !== undefined || boldB !== undefined) {
      out.push(
        <strong key={`${keyPrefix}-b${idx++}`}>
          {renderInline(boldA ?? boldB, pattern, `${keyPrefix}-bi${idx}`)}
        </strong>,
      );
    } else if (strike !== undefined) {
      out.push(
        <del key={`${keyPrefix}-s${idx++}`}>
          {renderInline(strike, pattern, `${keyPrefix}-si${idx}`)}
        </del>,
      );
    } else if (emA !== undefined || emB !== undefined) {
      out.push(
        <em key={`${keyPrefix}-i${idx++}`}>
          {renderInline(emA ?? emB, pattern, `${keyPrefix}-ii${idx}`)}
        </em>,
      );
    } else {
      out.push(highlightTerms(full, pattern, `${keyPrefix}-f${idx++}`));
    }
    last = start + full.length;
  }

  if (last < text.length) {
    out.push(
      <Fragment key={`${keyPrefix}-end`}>
        {highlightTerms(text.slice(last), pattern, `${keyPrefix}-eh`)}
      </Fragment>,
    );
  }
  return out;
}

/**
 * Calm editorial summary view combining:
 * - Left-accented Takeaway lead paragraph for 5-second clarity (V1)
 * - Uninterrupted 58ch reading prose with aligned right-margin citations on desktop (V6)
 * - Compact trailing citation chips beneath each item on narrow/mobile screens (V1)
 * - Pure React rendering (no read-only CodeMirror overhead) for minimal DOM weight.
 */
export function SummaryView({ notes, speakers, terms, lineById, currentId, playing, openSource }: {
  notes: MeetingNotes;
  speakers: readonly Speaker[];
  terms: readonly Term[];
  lineById: ReadonlyMap<number, Line>;
  currentId: number | undefined;
  playing: boolean;
  openSource: (segment: number) => void;
}) {
  const pattern = useMemo(() => termPattern(terms), [terms]);

  return (
    <div className="ed-summary summary-view" aria-label="Summary">
      {notes.sections.map((section, sectionIndex) => {
        const isSummary = sectionIndex === 0 && section.heading === "Summary";
        const isLead = isSummary
          && !section.tasks
          && section.items.length === 1
          && section.items[0].sources.length === 0;

        return (
          <section key={`${sectionIndex}-${section.heading}`} className="ed-section">
            {!isSummary && (
              <div className="ed-row ed-head-row">
                <h3 className="ed-sec-head">{section.heading}</h3>
                <div className="ed-margin" aria-hidden="true" />
              </div>
            )}

            {isLead ? (
              <div className="ed-row ed-lead">
                <div className="ed-takeaway">
                  <p className="ed-prose ed-prose-lead">
                    {renderInline(section.items[0].text, pattern, `s${sectionIndex}-0`)}
                  </p>
                </div>
                <div className="ed-margin" aria-hidden="true" />
              </div>
            ) : (
              <ul className={section.tasks ? "ed-list ed-tasks" : "ed-list"}>
                {section.items.map((item, itemIndex) => {
                  const cites: Cite[] = item.sources
                    .map((id) => lineById.get(id))
                    .filter((line): line is Line => line !== undefined)
                    .sort((a, b) => a.at - b.at)
                    .map(({ id, at, name, text, voice }) => {
                      const shown = displayName(name);
                      return {
                        id,
                        at,
                        name: shown,
                        shortName: /^Speaker \d+$/i.test(shown) ? shown : shown.split(" ")[0],
                        text: text.trim(),
                        color: speakerNameColor(voice, speakers),
                      };
                    });

                  return (
                    <li key={itemIndex} className="ed-row ed-item">
                      <div className={section.tasks ? "ed-prose ed-prose-task" : "ed-prose ed-prose-bullet"}>
                        {section.tasks && <span className="ed-task-box" aria-hidden="true" />}
                        <span className="ed-prose-text">
                          {renderInline(item.text, pattern, `s${sectionIndex}-i${itemIndex}`)}
                        </span>
                      </div>

                      {cites.length > 0 ? (
                        <div className="ed-margin" aria-label="Source citations">
                          {cites.map((cite) => {
                            const isCurrent = cite.id === currentId;
                            const isPlaying = isCurrent && playing;
                            return (
                              <button
                                key={cite.id}
                                type="button"
                                className={isCurrent ? "note-source ed-cite on" : "note-source ed-cite"}
                                data-active={isCurrent || undefined}
                                title={cite.text ? `${cite.name} (${clock(cite.at)}): “${cite.text}”` : `${cite.name} · ${clock(cite.at)}`}
                                aria-label={`Show transcript at ${clock(cite.at)}, ${cite.name}`}
                                onClick={() => openSource(cite.id)}
                              >
                                <span className="ed-cite-meta">
                                  {isPlaying && (
                                    <Pause size={9} strokeWidth={2.8} className="ed-cite-play" aria-hidden="true" />
                                  )}
                                  <span
                                    className="note-source-name ed-cite-who"
                                    style={cite.color ? { "--speaker-name": cite.color } as CSSProperties : undefined}
                                  >
                                    {cite.shortName}
                                  </span>
                                  <span className="ed-cite-dot" aria-hidden="true">·</span>
                                  <span className="note-source-time ed-cite-time">{clock(cite.at)}</span>
                                </span>
                                {cite.text && (
                                  <span className="ed-cite-quote">“{cite.text}”</span>
                                )}
                              </button>
                            );
                          })}
                        </div>
                      ) : (
                        <div className="ed-margin" aria-hidden="true" />
                      )}
                    </li>
                  );
                })}
              </ul>
            )}
          </section>
        );
      })}
    </div>
  );
}
