// The voice and language model a feature uses, picked the same way wherever
// it is used (ARCHITECTURE D30): New meeting (as pills), a saved meeting, each dictation mode, and
// command mode. Settings only manages the models; it never picks one.
import { ArrowUpRight, AudioLines, Check, ChevronDown, Cloud, Sparkles } from "lucide-react";
import { useState, type ReactNode } from "react";
import { api } from "./api";
import type { LanguageModel, Overview, Runner, SpeechModel } from "./bindings";
import { LanguagePicker } from "./LanguagePicker";
import { notesRecipient, notesRunners } from "./notes";
import { accounts, isAccount, keepsCopyNotice, languageName, useHarnesses } from "./providers";
import { useShell } from "./shell";
import { percent, recipientName } from "./text";

type Run = (request: Promise<unknown>) => void;

export type VoiceChoice = {
  value: SpeechModel;
  choose: (voice: SpeechModel) => void;
};

export type LanguageChoice = {
  value: LanguageModel | null;
  choose: (language: LanguageModel | null) => void;
  /** Shown in place of a model when none is used, such as "Exact words". The button is then off. */
  unused?: string;
  /** The model must follow instructions, so one that only tidies will not do. */
  follow: boolean;
  /** What may run it. Every runner when left out. */
  runners?: readonly Runner[];
  /** Offers "Off", which chooses `null`. */
  canTurnOff?: boolean;
};

/** Small buttons in a row, as on New meeting, in place of the two large ones. */
export type Pills = {
  /** A pill before the models, such as what is recorded. */
  lead: ReactNode;
  /** Why the voice model cannot be used yet, such as "Downloading 42%". */
  voiceStatus?: string;
  /** A word after the language model, such as "cloud". */
  languageTag?: string;
};

/** Two buttons, one for each model, and the picker of the one that is open. */
export function ModelPair({ models, voice, language, run, pills, children }: {
  models: Overview["models"];
  voice?: VoiceChoice;
  language?: LanguageChoice;
  run: Run;
  pills?: Pills;
  /** Notes under the buttons, such as where the text is sent. With pills, they show only in the language picker. */
  children?: ReactNode;
}) {
  const { openSettings } = useShell();
  const [open, setOpen] = useState<"voice" | "language">();
  const chosen = language?.value ?? null;
  const { list: known } = useHarnesses(chosen !== null && chosen.runsOn !== "device" && chosen.runsOn !== "ollama");
  const speechName = (id: SpeechModel) => models.speech.find((model) => model.id === id)?.name ?? id;
  const voiceLabel = voice && speechName(voice.value);
  const languageLabel = language && (language.unused ?? (chosen === null ? "Off" : languageName(chosen, models.cleanup, known)));
  const toggle = (which: "voice" | "language") => setOpen(open === which ? undefined : which);

  return (
    <div className={pills ? "pair pills" : "pair"} onKeyDown={(event) => {
      // Closes the picker, not the dialog it may be in.
      if (event.key === "Escape" && open) {
        event.stopPropagation();
        setOpen(undefined);
      }
    }}>
      <div className="pair-buttons">
        {pills?.lead}
        {pills && voice && voiceLabel && (
          <Pill label="Voice model" value={voiceLabel} icon={<AudioLines size={15} aria-hidden="true" />}
            status={pills.voiceStatus} open={open === "voice"} toggle={() => toggle("voice")} />
        )}
        {pills && language && languageLabel && (
          <Pill label="Language model" value={languageLabel} icon={<Sparkles size={15} aria-hidden="true" />}
            tag={pills.languageTag} open={open === "language"} toggle={() => toggle("language")}
            disabled={language.unused !== undefined} />
        )}
        {!pills && voice && voiceLabel && (
          <ModelButton label="Voice model" value={voiceLabel} icon={<AudioLines size={18} aria-hidden="true" />}
            open={open === "voice"} toggle={() => toggle("voice")} />
        )}
        {!pills && language && languageLabel && (
          <ModelButton label="Language model" value={languageLabel} icon={<Sparkles size={18} aria-hidden="true" />}
            open={open === "language"} toggle={() => toggle("language")} disabled={language.unused !== undefined} />
        )}
      </div>
      {open === "voice" && voice && (
        <div className="picker" role="group" aria-label="Choose a voice model">
          <div className="picker-models">
            <ul aria-label="Voice models">
              {models.speech.filter(({ id, installed }) => installed || id === voice.value).map(({ id, name, languages }) => (
                <VoiceRow key={id} name={name} tag={languages} on={voice.value === id}
                  pick={() => { voice.choose(id); setOpen(undefined); }} />
              ))}
              <li>
                <button type="button" className="more" onClick={() => openSettings("models")}>
                  <span>Manage voice models</span> <ArrowUpRight size={14} aria-hidden="true" />
                </button>
              </li>
            </ul>
          </div>
        </div>
      )}
      {open === "language" && language && (
        <>
          <LanguagePicker language={chosen} follow={language.follow} device={models.cleanup} run={run}
            runners={language.runners} more={() => openSettings("models")}
            off={language.canTurnOff ? () => { language.choose(null); setOpen(undefined); } : undefined}
            choose={(to) => { language.choose(to); setOpen(undefined); }} />
          <button type="button" className="btn ghost sm pair-providers" onClick={() => openSettings("providers")}>
            Set up providers <ArrowUpRight size={14} aria-hidden="true" />
          </button>
          {pills && children}
        </>
      )}
      {!pills && children}
    </div>
  );
}

/**
 * The models new meetings use: the voice model that transcribes them, and the
 * language model that writes their notes. Changing them changes no meeting
 * already recorded.
 */
export function MeetingModels({ overview, run, voice = true, lead }: {
  overview: Overview;
  run: Run;
  voice?: boolean;
  /** Shows the models as pills after this one. */
  lead?: ReactNode;
}) {
  const { models, settings } = overview;
  const { notes } = settings;
  const to = notes.language && notesRecipient(notes.language, notes);
  const runsOn = notes.language?.runsOn;
  const keepsCopy = runsOn !== undefined && isAccount(runsOn) && accounts[runsOn].keepsCopy;
  const sent = to && to !== "thisDevice";
  const download = models.download?.pack === models.inUse ? models.download : null;
  const voiceStatus = models.ready ? undefined
    : download ? `Downloading ${percent(download.done / Math.max(1, download.total))}` : "Not downloaded";
  return (
    <ModelPair models={models} run={run}
      pills={lead === undefined ? undefined : { lead, voiceStatus, languageTag: sent ? "cloud" : undefined }}
      voice={voice ? { value: models.inUse, choose: (speech: SpeechModel) => run(api.changeSetting({ kind: "speechModel", speech })) } : undefined}
      language={{
        value: notes.language,
        follow: true,
        runners: notesRunners(settings.mobile),
        canTurnOff: true,
        choose: (language) => run(api.changeSetting({ kind: "notesModel", language })),
      }}>
      {sent && (
        <p className="mode-note pair-note"><Cloud size={13} aria-hidden="true" /> Writing notes sends the transcript to {recipientName(to)}.{keepsCopy && ` ${keepsCopyNotice("the transcript")}`}</p>
      )}
    </ModelPair>
  );
}

function ModelButton({ label, value, icon, open, toggle, disabled = false }: {
  label: string;
  value: string;
  icon: ReactNode;
  open: boolean;
  toggle: () => void;
  disabled?: boolean;
}) {
  return (
    <button type="button" className="model-choice" aria-expanded={disabled ? undefined : open} disabled={disabled}
      aria-label={`${label}: ${value}`} onClick={toggle}>
      {icon}
      <span><small>{label}</small><b>{value}</b></span>
      {!disabled && <ChevronDown size={15} aria-hidden="true" />}
    </button>
  );
}

function Pill({ label, value, icon, status, tag, open, toggle, disabled = false }: {
  label: string;
  value: string;
  icon: ReactNode;
  status?: string;
  tag?: string;
  open: boolean;
  toggle: () => void;
  disabled?: boolean;
}) {
  const extra = status ?? tag;
  return (
    <button type="button" className={status ? "pill warn" : "pill"} aria-expanded={disabled ? undefined : open}
      disabled={disabled} aria-label={`${label}: ${value}${extra ? `, ${extra}` : ""}`} onClick={toggle}>
      {icon}
      <span>{value}</span>
      {extra && <small>{extra}</small>}
      {!disabled && <ChevronDown size={13} aria-hidden="true" />}
    </button>
  );
}

function VoiceRow({ name, tag, on, pick }: { name: string; tag?: string; on: boolean; pick: () => void }) {
  return (
    <li>
      <button type="button" aria-pressed={on} onClick={pick}>
        <span>{name}</span>
        {tag && <small>{tag}</small>}
        {on && <Check size={15} aria-hidden="true" />}
      </button>
    </li>
  );
}
