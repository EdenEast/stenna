import { AudioLines, Check, FileText, Keyboard, Laptop, Monitor, Moon, Search, Sun, Users } from "lucide-react";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { StennaMark } from "./StennaMark";
import { api } from "./api";
import type { CleanupModel, Devices, Overview, SettingChange, SpeechModel } from "./bindings";
import { ModelTable, type ModelRow } from "./ModelTable";
import { languageName, useHarnesses } from "./providers";
import { DeviceSelect, MicTest, ShortcutControl, useShortcutCapture } from "./SetupControls";
import { fileSize, keyLabel, sentTo } from "./text";
import type { AppearanceMode, AppearancePrefs } from "./theme";

type Feature = { icon: ReactNode; title: string; about: string; phoneAbout?: string; desktop?: true };

/** What Stenna does. A phone leaves out what only the computer app has. */
const FEATURES: readonly Feature[] = [
  { icon: <AudioLines size={18} aria-hidden="true" />, title: "Record any meeting", about: "Live words as people speak. No bot joins the call.", phoneAbout: "Live words as people speak." },
  { icon: <Keyboard size={18} aria-hidden="true" />, title: "Dictate into any app", about: "Hold a key, speak, and let go. Your words appear where you type.", desktop: true },
  { icon: <Users size={18} aria-hidden="true" />, title: "See who said what", about: "Stenna tells voices apart after the meeting, and you name them." },
  { icon: <FileText size={18} aria-hidden="true" />, title: "Get the notes written", about: "A summary, decisions and next steps, each linked to what was said." },
  { icon: <Search size={18} aria-hidden="true" />, title: "Find it again", about: "Search every transcript and note, and play it back from any line." },
  { icon: <Laptop size={18} aria-hidden="true" />, title: "Runs on this device", about: "Speech becomes text here, even offline." },
];

const APPEARANCES: readonly { mode: AppearanceMode; label: string; icon: ReactNode }[] = [
  { mode: "light", label: "Light", icon: <Sun size={24} aria-hidden="true" /> },
  { mode: "system", label: "Match system", icon: <Monitor size={24} aria-hidden="true" /> },
  { mode: "dark", label: "Dark", icon: <Moon size={24} aria-hidden="true" /> },
];

/** The voice models shown first. Each is the best at one thing. */
const FEATURED_SPEECH: ReadonlySet<SpeechModel> = new Set<SpeechModel>(
  ["parakeet-ultra", "cohere-v2", "cohere-v2-nano", "parakeet-110m", "whisper-small"]);

type StepId = "welcome" | "appearance" | "audio" | "voice" | "language" | "overview";

const STEPS: readonly { id: StepId; label: string }[] = [
  { id: "welcome", label: "Welcome" },
  { id: "appearance", label: "Appearance" },
  { id: "audio", label: "Audio & hotkeys" },
  { id: "voice", label: "Voice model" },
  { id: "language", label: "Language model" },
  { id: "overview", label: "Overview" },
];
/** A phone does not dictate, so it has no hotkeys and nothing to tidy. */
const PHONE_STEPS = STEPS.filter(({ id }) => id !== "language")
  .map((step) => (step.id === "audio" ? { ...step, label: "Microphone" } : step));

/** What tidies dictations: a model on this device, or the provider in use now. */
type LanguageChoice = CleanupModel | "provider";

type Run = (request: Promise<unknown>) => void;

/** The setup guide. It fills its window, and is shown until Rust says setup is over. */
export function WelcomeSetup({ preview, overview, appearance, updateAppearance, problem, dismissProblem, run }: {
  preview: boolean;
  overview: Overview;
  appearance: AppearancePrefs;
  updateAppearance: (patch: Partial<AppearancePrefs>) => void;
  /** What went wrong with the last request. */
  problem: string | undefined;
  dismissProblem: () => void;
  run: Run;
}) {
  const { settings, models } = overview;
  const { mobile } = settings;
  const steps = mobile ? PHONE_STEPS : STEPS;

  const [stepIndex, setStepIndex] = useState(0);
  const [speech, setSpeech] = useState<SpeechModel>(models.inUse);
  // The guide sets up Everyday, the mode used wherever no other is.
  const { mode: everyday, to: everydayTo } = settings.dictation.modes[0]!;
  // What writes Everyday now. The guide offers the models on this device, and
  // a provider only to keep the one in use.
  const writesNow: CleanupModel | "provider" | undefined = everyday.language.runsOn === "device"
    ? models.cleanup.find(({ id }) => id === everyday.language.model)?.id
    : everyday.way === "exact" ? undefined : "provider";
  const { list: harnesses } = useHarnesses(writesNow === "provider");
  const providerName = languageName(everyday.language, models.cleanup, harnesses);
  // A new install tidies nothing yet, so the guide suggests the recommended model.
  const [useLanguage, setUseLanguage] = useState(!(everyday.way === "exact" && !overview.firstSetup));
  const [language, setLanguage] = useState<LanguageChoice>(writesNow ?? "s1-mini");
  const [moreSpeech, setMoreSpeech] = useState(false);
  // The model in use is always among the first.
  const [firstSpeech] = useState<ReadonlySet<SpeechModel>>(() => new Set([...FEATURED_SPEECH, speech]));
  const [devices, setDevices] = useState<Devices>({ inputs: [], outputs: [] });

  const bodyRef = useRef<HTMLDivElement>(null);
  const headingRef = useRef<HTMLHeadingElement>(null);

  useEffect(() => {
    let active = true;
    api.devices().then((list) => { if (active) setDevices(list); }, () => {});
    return () => { active = false; };
  }, []);

  // Move focus to the step heading and reset scroll when changing steps.
  const prevStep = useRef(stepIndex);
  useEffect(() => {
    if (prevStep.current === stepIndex) return;
    prevStep.current = stepIndex;
    bodyRef.current?.scrollTo({ top: 0 });
    headingRef.current?.focus();
  }, [stepIndex]);

  const currentStep = steps[stepIndex]?.id ?? "welcome";
  const { capturing, problem: hotkeyProblem } = useShortcutCapture(settings, run, currentStep === "audio" && !preview);
  // The app's own banners are not in this window.
  const shownProblem = problem ?? overview.problems[0];
  const isLast = stepIndex === steps.length - 1;

  const selectedSpeechInfo = models.speech.find((m) => m.id === speech) ?? models.speech[0];
  /** `undefined` when turned off or using a provider, which have nothing to download. */
  const selectedCleanupInfo = useLanguage ? models.cleanup.find((m) => m.id === language) : undefined;

  const anySpeechInstalled = models.speech.some((m) => m.installed);
  const needsShared = !anySpeechInstalled;
  const speechNeedsDownload = Boolean(selectedSpeechInfo && !selectedSpeechInfo.installed);
  const cleanupNeedsDownload = Boolean(!mobile && selectedCleanupInfo && !selectedCleanupInfo.installed);

  const speechBytesToDownload = speechNeedsDownload && selectedSpeechInfo
    ? selectedSpeechInfo.size + (needsShared ? models.sharedSize : 0)
    : 0;
  const cleanupBytesToDownload = cleanupNeedsDownload && selectedCleanupInfo
    ? selectedCleanupInfo.size
    : 0;
  const totalDownloadBytes = speechBytesToDownload + cleanupBytesToDownload;

  const changeSetting = (change: SettingChange) => {
    if (preview) return;
    run(api.changeSetting(change));
  };

  async function saveModelChoices(willDownload: boolean) {
    // A model that still has to download waits while the one in use works, so
    // do not choose it unless it will download. Send one already in use too:
    // that ends the wait for a model picked before.
    if (selectedSpeechInfo?.installed || !models.ready || willDownload) {
      await api.changeSetting({ kind: "speechModel", speech });
    }
    if (!mobile) {
      const wasOn = everyday.way !== "exact";
      // Nothing is tidied until there is a model to do it.
      const on = useLanguage && (wasOn || willDownload || !cleanupNeedsDownload);
      // A model that still has to download does not replace one that works.
      // It does replace a provider, since the words must stay here from now on.
      const switchTo = on && language !== "provider" && language !== writesNow
        && (selectedCleanupInfo?.installed || willDownload || writesNow === "provider")
        ? language : undefined;
      if (on !== wasOn || switchTo) {
        // Everyday keeps its instructions, if the model can follow them.
        const followsOwn = everyday.way === "instructions" && (!switchTo || selectedCleanupInfo?.followsInstructions);
        await api.changeSetting({
          kind: "saveMode",
          mode: {
            ...everyday,
            way: !on ? "exact" : followsOwn ? "instructions" : "tidy",
            language: switchTo ? { runsOn: "device", model: switchTo, thinking: null } : everyday.language,
          },
        });
      }
    }
  }

  function finish(startDownload: boolean) {
    if (preview) {
      run(api.dismissWelcome());
      return;
    }

    const work = async () => {
      await saveModelChoices(startDownload);
      // These choices replace what retrying an earlier failure would bring back.
      await api.dismissFailedDownload();
      if (startDownload) {
        await api.downloadModels(...(speechNeedsDownload ? [speech] : []),
          ...(cleanupNeedsDownload && selectedCleanupInfo ? [selectedCleanupInfo.id] : []));
      }
      // Last, since it closes the guide's window.
      await api.changeSetting({ kind: "setupCompleted", done: true });
    };

    run(work());
  }

  function skip() {
    if (preview) {
      run(api.dismissWelcome());
      return;
    }
    run(api.changeSetting({ kind: "setupCompleted", done: true }));
  }

  const speechRows: readonly ModelRow<SpeechModel>[] = [
    ...models.speech.filter(({ id }) => firstSpeech.has(id)),
    ...(moreSpeech ? models.speech.filter(({ id }) => !firstSpeech.has(id)) : []),
  ].map(({ id, name, tags, brief, languages, size, installed, recommended }) => ({
    id, name, tags, languages, installed, about: brief, size: fileSize(size), badge: recommended ? "Recommended" : undefined,
  }));
  const languageRows: readonly ModelRow<LanguageChoice>[] = [
    ...(writesNow === "provider" ? [{
      id: "provider" as const, name: providerName, badge: "In use now", tags: [], languages: "Many languages", size: "–", installed: false,
      about: everydayTo === "thisDevice" ? "Keeps what you use now." : `${sentTo(everydayTo)}. Pick another to keep your words on this device.`,
    }] : []),
    ...models.cleanup.map(({ id, name, tags, brief, languages, size, installed, recommended }) => ({
      id, name, tags, languages, installed, about: brief, size: fileSize(size), badge: recommended ? "Recommended" : undefined,
    })),
  ];

  const keys = (setting: { keys: string }) => setting.keys === "" ? "not set" : keyLabel(setting.keys);
  const withSize = (model: { name: string; size: number; installed: boolean }) =>
    `${model.name}, ${model.installed ? "installed" : fileSize(model.size)}`;
  const chosen: readonly { step: StepId; label: string; value: string; desktop?: true }[] = [
    { step: "appearance", label: "Appearance", value: APPEARANCES.find(({ mode }) => mode === appearance.mode)!.label },
    { step: "audio", label: "Microphone", value: settings.mic ?? "System default" },
    { step: "audio", label: "System audio", value: settings.output ?? "System default", desktop: true },
    { step: "audio", label: "Hotkeys", desktop: true, value: settings.shortcuts === "external" ? "Set in your desktop"
      : `Meeting ${keys(settings.record)}, dictation ${keys(settings.dictate)}` },
    { step: "voice", label: "Voice model", value: selectedSpeechInfo ? withSize(selectedSpeechInfo) : speech },
    { step: "language", label: "Language model", desktop: true, value: !useLanguage ? "None"
      : language === "provider" ? `${providerName} · ${sentTo(everydayTo)}`
      : selectedCleanupInfo ? withSize(selectedCleanupInfo) : "None" },
  ];

  /** One hotkey. `command` is what `stenna` calls it. */
  const hotkey = (which: "record" | "dictate", title: string, about: string, command: string) => (
    <div className="field">
      <div>
        <strong>{title}</strong>
        <small>{about}</small>
      </div>
      <ShortcutControl which={which} name={which === "record" ? "recording" : "dictation"} setting={settings[which]}
        mode={settings.shortcuts} canConfigure={settings.canConfigureShortcuts && !preview} configure={() => run(api.configureShortcuts())}
        portalId={which} command={command} problem={capturing === which ? hotkeyProblem : undefined} readOnly={preview}
        run={run} change={changeSetting} />
    </div>
  );

  const heading = (title: string, sub: string) => (
    <>
      <h1 className="welcome-heading" ref={headingRef} tabIndex={-1}>{title}</h1>
      <p className="welcome-sub">{sub}</p>
    </>
  );

  return (
    <main className="welcome" aria-label="Quick setup">
      <nav className="welcome-steps" aria-label="Setup steps">
        {preview && <span className="welcome-badge" role="status">Preview mode · changes will not be saved</span>}
        {steps.map((step, index) => {
          const done = index < stepIndex;
          return (
            <button key={step.id} type="button" className="welcome-step-pill" aria-current={index === stepIndex ? "step" : undefined}
              data-done={done || undefined} onClick={() => setStepIndex(index)}>
              <span className="welcome-step-num" aria-hidden="true">{done ? <Check size={12} /> : index + 1}</span>
              <span>{step.label}</span>
            </button>
          );
        })}
      </nav>

      <div className="welcome-body" ref={bodyRef}>
        <div className="welcome-pane">
          {currentStep === "welcome" && (
            <>
              <StennaMark className="welcome-mark" />
              {heading("Welcome to Stenna", mobile
                ? "Stenna records your meetings, transcribes them, and writes the notes."
                : "Stenna records your meetings, transcribes them, and writes the notes. It also lets you dictate into any app.")}
              <ul className="welcome-features">
                {FEATURES.filter(({ desktop }) => !(mobile && desktop)).map(({ icon, title, about, phoneAbout }) => (
                  <li key={title}>
                    {icon}
                    <div>
                      <strong>{title}</strong>
                      <p>{mobile ? phoneAbout ?? about : about}</p>
                    </div>
                  </li>
                ))}
              </ul>
            </>
          )}

          {currentStep === "appearance" && (
            <>
              {heading("Choose how Stenna looks", "Settings has themes and colours too.")}
              <div className="welcome-modes" role="group" aria-label="Light or dark">
                {APPEARANCES.map(({ mode, label, icon }) => (
                  <button key={mode} type="button" aria-pressed={appearance.mode === mode} onClick={() => updateAppearance({ mode })}>
                    {icon}
                    {label}
                  </button>
                ))}
              </div>
            </>
          )}

          {currentStep === "audio" && (
            <>
              {mobile
                ? heading("Check your microphone", "Speak, then play it back.")
                : heading("Audio and hotkeys", "Choose what Stenna hears, and the keys that work from any app.")}
              <div className="welcome-card-group">
                {!mobile && (
                  <>
                    <div className="field">
                      <div>
                        <strong>Microphone</strong>
                        <small>Your voice, in meetings and dictation.</small>
                      </div>
                      <DeviceSelect label="Microphone" chosen={settings.mic} names={devices.inputs} disabled={preview}
                        choose={(device) => changeSetting({ kind: "mic", device })} />
                    </div>
                    <div className="field">
                      <div>
                        <strong>System audio output</strong>
                        <small>Everyone else in a call. Stenna records what plays here.</small>
                      </div>
                      <DeviceSelect label="Output" chosen={settings.output} names={devices.outputs} disabled={preview}
                        choose={(device) => changeSetting({ kind: "output", device })} />
                    </div>
                  </>
                )}
                <MicTest mic={settings.mic} recording={overview.recording !== null} mobile={mobile} />
              </div>
              {!mobile && (
                <div className="welcome-card-group">
                  {settings.shortcutsError !== null && <p className="setting-problem" role="alert">{settings.shortcutsError}</p>}
                  {hotkey("record", "Start a meeting", "Press again to stop.", "toggle")}
                  {hotkey("dictate", "Start dictation", settings.shortcuts === "external"
                    ? "Press again to paste." : "Hold it while you speak, or tap to start and stop.", "dictate")}
                </div>
              )}
            </>
          )}

          {currentStep === "voice" && (
            <>
              {heading("Choose a voice model", "It turns speech into text.")}
              <ModelTable label="Voice model" rows={speechRows} chosen={speech} choose={setSpeech} />
              {!moreSpeech && (
                <button type="button" className="link-btn welcome-more" onClick={() => setMoreSpeech(true)}>More models</button>
              )}
            </>
          )}

          {currentStep === "language" && (
            <>
              {heading("Choose a language model", "It fixes punctuation and removes filler words after you dictate.")}
              <label className="welcome-check">
                <input type="checkbox" checked={useLanguage}
                  onChange={({ currentTarget }) => setUseLanguage(currentTarget.checked)} />
                <span>
                  <strong>Use a cleanup language model</strong>
                  <small>{useLanguage ? "Uncheck to paste your words as you said them." : "Pastes your words as you said them."}</small>
                </span>
              </label>
              {useLanguage && (
                <ModelTable label="Language model" rows={languageRows} chosen={language} choose={setLanguage} />
              )}
            </>
          )}

          {currentStep === "overview" && (
            <>
              {heading("Ready to start", "Check your choices. You can change them later in Settings.")}
              <dl className="welcome-summary">
                {chosen.filter(({ desktop }) => !(mobile && desktop)).map(({ step, label, value }) => (
                  <div key={label}>
                    <dt>{label}</dt>
                    <dd>{value}</dd>
                    <dd>
                      <button type="button" className="link-btn" aria-label={`Change ${label.toLowerCase()}`}
                        onClick={() => setStepIndex(steps.findIndex(({ id }) => id === step))}>
                        Change
                      </button>
                    </dd>
                  </div>
                ))}
                <div className="total">
                  <dt>To download</dt>
                  <dd>
                    {totalDownloadBytes === 0 ? "Nothing"
                      : needsShared ? `${fileSize(totalDownloadBytes)}, with speaker detection`
                      : fileSize(totalDownloadBytes)}
                  </dd>
                </div>
              </dl>
            </>
          )}
        </div>
      </div>

      {shownProblem !== undefined && (
        <p className="welcome-problem setting-problem" role="alert">
          {shownProblem}{problem === undefined && overview.problems.length > 1 && ` and ${overview.problems.length - 1} earlier`}{" "}
          <button type="button" className="link-btn" onClick={problem === undefined ? () => run(api.dismissProblems()) : dismissProblem}>Dismiss</button>
        </p>
      )}

      <div className="welcome-foot">
        <button type="button" className="btn ghost" onClick={skip}>
          {preview ? "Close preview" : "Skip setup"}
        </button>
        <div className="welcome-actions">
          {stepIndex > 0 && (
            <button type="button" className="btn" onClick={() => setStepIndex((i) => i - 1)}>
              Back
            </button>
          )}
          {isLast ? (
            <>
              {totalDownloadBytes > 0 && (
                <button type="button" className="btn" onClick={() => finish(false)}>
                  Open without downloading
                </button>
              )}
              <button type="button" className="btn primary" onClick={() => finish(totalDownloadBytes > 0)}>
                {totalDownloadBytes > 0 ? "Download & open Stenna" : "Open Stenna"}
              </button>
            </>
          ) : (
            <button type="button" className="btn primary" onClick={() => setStepIndex((i) => i + 1)}>
              {stepIndex === 0 ? "Get started" : "Next"}
            </button>
          )}
        </div>
      </div>
    </main>
  );
}
