// Dictation modes: Modes live in the left sidebar (matching Meetings and
// People), with a 2-column horizontal Mode Inspector in the main canvas that
// fits a full mode without scrolling, a wrapping pill switcher on compact and
// phone screens, and a compact expandable Command mode strip.
// A mode is saved as it is changed, so there is no Save button.
import { ChevronDown, ChevronRight, Cloud, Download, Lock, Plus, TriangleExclamationPoint, Upload, X } from "lucide-react";
import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { api } from "./api";
import { AppPicker, appKey } from "./AppPicker";
import type { CleanupModelInfo, CleanupStyle, DictationMode, LanguageModel, ModeInfo, Overview, Pack, Runner, SettingChange, Way } from "./bindings";
import { Confirm } from "./Confirm";
import { ModelPair } from "./ModelPair";
import { accounts, keepsCopyNotice, languageName, readinessText, useHarnesses } from "./providers";
import { SettingsImportDialog, formatImportSummary, useSettingsTransfer } from "./SettingsTransfer";
import { DrawerFoot, SideHead, useShell } from "./shell";
import { appName, fileSize, keyLabel, percent, recipientName } from "./text";

type Run = (request: Promise<unknown>) => void;

const ways: readonly { id: Way; name: string; about: string }[] = [
  { id: "exact", name: "Exact words", about: "Types what it heard, with no cleanup." },
  { id: "tidy", name: "Tidy up", about: "Removes filler words, repeats and false starts. Keeps your wording." },
  { id: "instructions", name: "My instructions", about: "Rewrites what you said using your instructions." },
];

const stylings: readonly { id: CleanupStyle["styling"]; name: string }[] = [
  { id: "casual", name: "Casual" },
  { id: "semi-casual", name: "Semi-casual" },
  { id: "semi-formal", name: "Semi-formal" },
  { id: "formal", name: "Formal" },
];

const thinkingLevels = [
  { id: "low", name: "Low" },
  { id: "medium", name: "Medium" },
  { id: "high", name: "High" },
] as const;

type Starter = { name: string; about: string; mode: { way: Way; style?: CleanupStyle } };
const starters: readonly Starter[] = [
  { name: "Chat", about: "Relaxed and lowercase, for quick messages.",
    mode: { way: "tidy", style: { styling: "casual", structure: "prose", context: "general" } } },
  { name: "Email", about: "A greeting and a sign-off on lines of their own.",
    mode: { way: "tidy", style: { styling: "semi-formal", structure: "lists", context: "email" } } },
  { name: "Exact words", about: "Every word as you said it, “um” included.", mode: { way: "exact" } },
  { name: "My own instructions", about: "Tell a language model how to write it.", mode: { way: "instructions" } },
];

/** Spokenly Cleanup 1 cannot be asked for lists or an email's layout. */
const noLayout = ({ runsOn, model }: LanguageModel) => runsOn === "device" && model === "cleanup1";

/** Changes to the modes go one after another, so an older one never lands last. */
let sending: Promise<unknown> = Promise.resolve();
function send(change: SettingChange) {
  const sent = sending.then(() => api.changeSetting(change));
  sending = sent.catch(() => {});
  return sent;
}

type InspectorState = { kind: "edit"; id: number; initial?: DictationMode } | { kind: "new" };

export type ModesSlots = {
  sidebar: ReactNode;
  pillStrip: ReactNode;
  inspector: ReactNode;
  commandBar: ReactNode;
};

/**
 * Provides the Modes left sidebar, the compact/mobile wrapping pill switcher,
 * the 2-column horizontal Mode Inspector, and the expandable Command mode strip.
 */
export function ModesArea({ overview, run, render }: {
  overview: Overview;
  run: Run;
  render: (slots: ModesSlots) => ReactNode;
}) {
  const { setPane, layout } = useShell();
  const { modes } = overview.settings.dictation;
  const fallbackId = modes[0]?.mode.id ?? 0;
  const [inspector, setInspector] = useState<InspectorState>({ kind: "edit", id: fallbackId });

  // If the selected mode was deleted elsewhere, fall back to Everyday.
  const activeMode = inspector.kind === "edit"
    ? modes.find(({ mode }) => mode.id === inspector.id)?.mode ?? inspector.initial ?? modes[0]?.mode
    : undefined;
  const selectedId = inspector.kind === "edit" ? (activeMode?.id ?? fallbackId) : null;

  function selectMode(mode: DictationMode) {
    setInspector({ kind: "edit", id: mode.id });
    if (layout !== "wide") setPane("main");
  }

  function startAdd() {
    setInspector({ kind: "new" });
    if (layout !== "wide") setPane("main");
  }

  function add(starter: Starter) {
    const everyday = modes[0]!.mode;
    // Recent dictations may name a mode that was deleted, so its id is not used again.
    const used = [...modes.map(({ mode }) => mode.id), ...overview.dictations.map(({ mode }) => mode ?? 0)];
    const base = starter.mode.way === "instructions" ? "New mode" : starter.name;
    const taken = new Set(modes.map(({ mode }) => mode.name));
    let name = base;
    for (let n = 2; taken.has(name); n++) name = `${base} ${n}`;
    const mode: DictationMode = {
      ...everyday, instructions: "", ...starter.mode,
      id: Math.max(...used) + 1, name, language: modelFor(starter.mode.way, everyday.language, overview.models.cleanup),
    };
    run(send({ kind: "saveMode", mode }));
    setInspector({ kind: "edit", id: mode.id, initial: mode });
  }

  const sidebar = (
    <ModesSidebar
      overview={overview}
      selectedId={selectedId}
      adding={inspector.kind === "new"}
      select={selectMode}
      add={startAdd}
    />
  );

  const pillStrip = (
    <ModePillStrip
      modes={modes}
      selectedId={selectedId}
      adding={inspector.kind === "new"}
      select={selectMode}
      add={startAdd}
    />
  );

  const inspectorNode = (
    <div className="modes-inspector">
      {inspector.kind === "new" ? (
        <div className="mode-starters">
          <div className="mode-starters-head">
            <div>
              <h2>Add a mode</h2>
              <p className="mode-note">Pick the closest starting point. You can change everything after.</p>
            </div>
            <button type="button" className="btn ghost" onClick={() => setInspector({ kind: "edit", id: fallbackId })}>
              Cancel
            </button>
          </div>
          <ul className="starter-grid">
            {starters.map((starter) => (
              <li key={starter.name}>
                <button type="button" onClick={() => add(starter)}>
                  <span>
                    <strong>{starter.name}</strong>
                    <small>{starter.about}</small>
                  </span>
                  <ChevronRight size={15} aria-hidden="true" />
                </button>
              </li>
            ))}
          </ul>
        </div>
      ) : activeMode ? (
        <ModeEditor
          key={activeMode.id}
          initial={activeMode}
          overview={overview}
          run={run}
          onDeleted={() => setInspector({ kind: "edit", id: fallbackId })}
        />
      ) : null}
    </div>
  );

  return render({
    sidebar,
    pillStrip,
    inspector: inspectorNode,
    commandBar: <CommandMode overview={overview} run={run} />,
  });
}

/** What a mode does, in a few words. */
function describe({ way, style, language }: DictationMode): string {
  if (way === "exact") return "Exact words";
  if (way === "instructions") return "Your instructions";
  const plain = noLayout(language);
  return [
    "Tidied",
    stylings.find(({ id }) => id === style.styling)?.name.toLowerCase(),
    !plain && style.context === "email" && "email layout",
    !plain && style.structure === "lists" && "lists",
  ].filter(Boolean).join(" · ");
}

function ModesSidebar({ overview, selectedId, adding, select, add }: {
  overview: Overview;
  selectedId: number | null;
  adding: boolean;
  select: (mode: DictationMode) => void;
  add: () => void;
}) {
  const { settings, models } = overview;
  const { modes, keepPicked } = settings.dictation;
  const { list: known } = useHarnesses(false);
  const { busy, status, setStatus, problem, setProblem, preview, setPreview, runExport, runPickImport } = useSettingsTransfer("modes");
  const keys = keyLabel(settings.changeMode.keys);
  const modelsOf = ({ mode }: ModeInfo) => [
    models.speech.find(({ id }) => id === (mode.voice ?? models.inUse))?.name ?? mode.voice,
    mode.way !== "exact" && languageName(mode.language, models.cleanup, known),
  ].filter(Boolean).join(" + ");

  return (
    <aside className="library modes-sidebar" aria-label="Modes">
      <SideHead title="Modes">
        <button type="button" className="btn" aria-pressed={adding} onClick={add}>
          <Plus size={14} aria-hidden="true" /> Add a mode
        </button>
      </SideHead>

      <div className="library-scroll">
        {status !== undefined && <p className="transfer-status side-msg" role="status">{status}</p>}
        {problem !== undefined && <p className="setting-problem side-msg" role="alert">{problem}</p>}
        <SettingsImportDialog
          preview={preview}
          scope="modes"
          onClose={() => setPreview(null)}
          onImported={(result) => {
            setStatus(formatImportSummary(result));
            if (result.warnings.length > 0) setProblem(result.warnings.join(" "));
          }}
        />

        <ul className="mode-list" aria-label="Dictation modes">
          {modes.map((info) => {
            const active = selectedId === info.mode.id;
            return (
              <li key={info.mode.id}>
                <button type="button" data-mode={info.mode.id} aria-current={active ? "true" : undefined}
                  onClick={() => select(info.mode)}>
                  <div className="mode-row-top">
                    <span className="mode-row-name">
                      <strong>{info.mode.name}</strong>
                      {info.everyday && <span className="mode-default-tag">Default</span>}
                    </span>
                    <span className={info.to === "thisDevice" ? "dest-pill is-local" : "dest-pill is-cloud"}>
                      {info.to === "thisDevice"
                        ? <><Lock size={11} aria-hidden="true" /> On device</>
                        : <><Cloud size={11} aria-hidden="true" /> {recipientName(info.to)}</>}
                    </span>
                  </div>
                  <small className="mode-row-desc">{describe(info.mode)}</small>
                  <small className="mode-row-models">{modelsOf(info)}</small>
                  <div className="mode-row-apps">
                    {info.everyday ? (
                      <span className="app-chip is-fallback">Everywhere else</span>
                    ) : info.apps.length > 0 ? (
                      info.apps.map((app) => <span key={app} className="app-chip">{appName(app)}</span>)
                    ) : (
                      <span className="app-chip is-manual">When you pick it</span>
                    )}
                  </div>
                </button>
              </li>
            );
          })}
        </ul>

        <p className="mode-note side-mode-note">
          The app you are in picks the mode. To {keepPicked ? "pick another" : "use another one once"},{" "}
          {settings.shortcuts === "external" ? <>bind a key to <code>stenna change-mode</code> and press it</>
            : keys !== "" ? <>press <kbd>{keys}</kbd></>
            : "click the mode’s name on the overlay"} while you talk.
        </p>
      </div>

      <div className="side-foot modes-side-foot">
        <button type="button" className="btn ghost" disabled={busy} onClick={() => void runPickImport()}>
          <Upload size={14} aria-hidden="true" /> Import
        </button>
        <button type="button" className="btn ghost" disabled={busy} onClick={() => void runExport({
          includeSettings: false,
          includeModes: true,
          includeWordList: false,
          appearance: null,
          reading: null,
        }, "modes")}>
          <Download size={14} aria-hidden="true" /> Export
        </button>
      </div>
      <DrawerFoot />
    </aside>
  );
}

/** Compact/mobile wrapping pill switcher so every mode stays one tap away without clipping. */
function ModePillStrip({ modes, selectedId, adding, select, add }: {
  modes: readonly ModeInfo[];
  selectedId: number | null;
  adding: boolean;
  select: (mode: DictationMode) => void;
  add: () => void;
}) {
  return (
    <nav className="mode-pill-strip" aria-label="Switch mode">
      {modes.map((info) => {
        const active = selectedId === info.mode.id;
        return (
          <button key={info.mode.id} type="button" className="mode-pill-btn"
            aria-current={active ? "true" : undefined} onClick={() => select(info.mode)}>
            <span>{info.mode.name}</span>
            {info.to === "thisDevice"
              ? <Lock size={12} aria-hidden="true" className="pill-ico is-local" />
              : <Cloud size={12} aria-hidden="true" className="pill-ico is-cloud" />}
          </button>
        );
      })}
      <button type="button" className="mode-pill-btn is-add" aria-pressed={adding} onClick={add}>
        <Plus size={13} aria-hidden="true" /> New
      </button>
    </nav>
  );
}

/** The language model for `way`: the one in use, or a model on this device that can do it. */
function modelFor(way: Way, language: LanguageModel, device: readonly CleanupModelInfo[]): LanguageModel {
  if (way !== "instructions" || language.runsOn !== "device") return language;
  const able = device.filter((model) => model.followsInstructions);
  if (able.some(({ id }) => id === language.model)) return language;
  const model = able.find(({ installed }) => installed) ?? able[0];
  return model ? { runsOn: "device", model: model.id, thinking: null } : language;
}

/**
 * A mode being changed. Choices are saved at once, and typing when it pauses.
 * Choices made elsewhere, as in the setup guide, are taken from `saved`.
 */
function useDraft(initial: DictationMode, saved: DictationMode | undefined, run: Run) {
  const [draft, setDraft] = useState(initial);
  const latest = useRef(initial);
  const unsaved = useRef(false);
  const sendingNow = useRef(0);
  const timer = useRef<number>(undefined);
  function save() {
    window.clearTimeout(timer.current);
    if (!unsaved.current) return;
    unsaved.current = false;
    sendingNow.current += 1;
    run(send({ kind: "saveMode", mode: latest.current }).finally(() => { sendingNow.current -= 1; }));
  }
  function edit(patch: Partial<DictationMode>, typing = false) {
    latest.current = { ...latest.current, ...patch };
    unsaved.current = true;
    setDraft(latest.current);
    if (!typing) return save();
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(save, 500);
  }
  function discard() {
    window.clearTimeout(timer.current);
    unsaved.current = false;
  }
  // The name and instructions are only typed here, and may be ahead of `saved`.
  const choices = saved && JSON.stringify({ ...saved, name: "", instructions: "" });
  useEffect(() => {
    if (!saved || sendingNow.current > 0) return;
    const { name, instructions } = latest.current;
    latest.current = { ...saved, name, instructions };
    setDraft(latest.current);
  }, [choices]);
  const saveNow = useRef(save);
  saveNow.current = save;
  useEffect(() => () => saveNow.current(), []);
  return { draft, edit, save, discard };
}

function ModeEditor({ initial, overview, run, onDeleted }: {
  initial: DictationMode;
  overview: Overview;
  run: Run;
  onDeleted: () => void;
}) {
  const { models, settings } = overview;
  const { modes } = settings.dictation;
  const { draft, edit, save, discard } = useDraft(initial, modes.find(({ mode }) => mode.id === initial.id)?.mode, run);
  const [deleting, setDeleting] = useState(false);
  const [switched, setSwitched] = useState<string>();
  const instructionsId = useId();
  const { way, style, language } = draft;
  const { list: known } = useHarnesses(way !== "exact" && language.runsOn !== "device" && language.runsOn !== "ollama");
  const info = modes.find(({ mode }) => mode.id === draft.id);
  const everyday = modes[0]!.mode;
  const plain = noLayout(language);
  const harness = known.find(({ id }) => id === language.runsOn);
  const nameOf = (model: LanguageModel) => languageName(model, models.cleanup, known);
  const restyle = (patch: Partial<CleanupStyle>) => edit({ style: { ...style, ...patch } });

  function chooseWay(to: Way) {
    const fitting = modelFor(to, language, models.cleanup);
    setSwitched(fitting === language ? undefined : `${nameOf(language)} can only tidy, so this mode now uses ${nameOf(fitting)}.`);
    edit({ way: to, language: fitting });
  }

  const voice = models.speech.find(({ id }) => id === draft.voice);
  const onDevice = models.cleanup.find(({ id }) => language.runsOn === "device" && id === language.model);

  return (
    <div className="mode-editor">
      <div className="mode-editor-head">
        <div className="mode-editor-title">
          <input className="mode-name" aria-label="Mode name" value={draft.name} maxLength={40}
            onChange={({ currentTarget }) => edit({ name: currentTarget.value }, true)}
            onBlur={() => {
              if (draft.name.trim() === "") edit({ name: info?.mode.name ?? initial.name });
              else save();
            }} />
          <div className="mode-editor-meta">
            {info?.everyday && <span className="mode-default-tag">Default</span>}
            <span className={way === "exact" || !info || info.to === "thisDevice" ? "dest-pill is-local" : "dest-pill is-cloud"}>
              {way === "exact" || !info || info.to === "thisDevice"
                ? <><Lock size={11} aria-hidden="true" /> On this device</>
                : <><Cloud size={11} aria-hidden="true" /> Sent to {recipientName(info.to)}</>}
            </span>
            <span className="mode-editor-sub">
              {info?.everyday ? "All other apps" : info && info.apps.length > 0 ? `Automatic in ${info.apps.map(appName).join(", ")}` : "Picked manually while talking"}
            </span>
          </div>
        </div>
        {info?.everyday !== true && (
          <button type="button" className="btn ghost" onClick={() => setDeleting(true)}>Delete mode</button>
        )}
      </div>

      <div className="mode-editor-cols">
        <div className="mode-editor-col">
          <section>
            <h3>Models</h3>
            <ModelPair models={models} run={run}
              // A mode nobody has picked a voice model for uses the meetings' one.
              voice={{ value: draft.voice ?? models.inUse, choose: (voice) => edit({ voice }) }}
              language={{
                value: language,
                unused: way === "exact" ? "Not used for exact words" : undefined,
                follow: way === "instructions",
                choose: (to) => {
                  if (to === null) return;
                  edit({ language: to });
                  setSwitched(undefined);
                },
              }}>
              {voice && !voice.installed && <MissingModel model={voice} overview={overview} run={run} />}
              {way !== "exact" && <Destination runsOn={language.runsOn} elsewhere={info?.to === "anotherComputer"} />}
              {way !== "exact" && onDevice && !onDevice.installed && <MissingModel model={onDevice} overview={overview} run={run} />}
              {way !== "exact" && harness && harness.readiness.kind !== "ready" && (
                <p className="mode-missing">
                  <TriangleExclamationPoint size={14} aria-hidden="true" />
                  <span>{harness.name}: {readinessText(harness.readiness).toLowerCase()}. Until that is fixed, Stenna pastes your exact words.</span>
                </p>
              )}
              {switched && <p className="mode-note" role="status">{switched}</p>}
            </ModelPair>
          </section>

          <section>
            <h3>Apps</h3>
            {info?.everyday
              ? <p className="mode-note">Default for all other apps.</p>
              : <ModeApps id={draft.id} modes={modes} everyday={everyday.name} run={run} />}
          </section>
        </div>

        <div className="mode-editor-col">
          <section>
            <h3>Cleanup</h3>
            <div className="seg" role="group" aria-label="Cleanup">
              {ways.map(({ id, name }) => (
                <button key={id} type="button" aria-pressed={way === id} onClick={() => chooseWay(id)}>{name}</button>
              ))}
            </div>
            <p className="mode-note">{ways.find(({ id }) => id === way)?.about}</p>
            {way === "tidy" && (
              <div className="mode-card">
                <div className="field">
                  <div>
                    <strong>Style</strong>
                  </div>
                  <div className="seg" role="group" aria-label="Style">
                    {stylings.map(({ id, name }) => (
                      <button key={id} type="button" aria-pressed={style.styling === id} onClick={() => restyle({ styling: id })}>{name}</button>
                    ))}
                  </div>
                </div>
                <div className="field">
                  <div>
                    <strong>Make lists</strong>
                    <small>{plain ? "This language model does not make lists." : "Turns three or more items into bullet points."}</small>
                  </div>
                  <button type="button" className="toggle" role="switch" aria-label="Make lists" disabled={plain}
                    aria-checked={!plain && style.structure === "lists"}
                    onClick={() => restyle({ structure: style.structure === "lists" ? "prose" : "lists" })} />
                </div>
                <div className="field">
                  <div>
                    <strong>Write as an email</strong>
                    <small>{plain ? "This language model does not lay out emails." : "Puts the greeting and sign-off on separate lines."}</small>
                  </div>
                  <button type="button" className="toggle" role="switch" aria-label="Write as an email" disabled={plain}
                    aria-checked={!plain && style.context === "email"}
                    onClick={() => restyle({ context: style.context === "email" ? "general" : "email" })} />
                </div>
              </div>
            )}
            {way === "instructions" && (
              <div className="mode-instructions">
                <label htmlFor={instructionsId}>Instructions</label>
                <textarea id={instructionsId} value={draft.instructions} rows={4} onBlur={save}
                  placeholder="For example: Turn what I say into one to-do. Start with who does it."
                  onChange={({ currentTarget }) => edit({ instructions: currentTarget.value }, true)} />
                {draft.instructions.trim() === "" && <small>Until you write some, this mode types your exact words.</small>}
              </div>
            )}
          </section>

          {way !== "exact" && (language.runsOn === "claude" || language.runsOn === "codex") && (
            <section>
              <div className="mode-card">
                <div className="field">
                  <div>
                    <strong>Thinking</strong>
                    <small>Lower is faster.</small>
                  </div>
                  <div className="seg" role="group" aria-label="Thinking">
                    {thinkingLevels.map(({ id, name }) => (
                      <button key={id} type="button" aria-pressed={language.thinking === id}
                        onClick={() => edit({ language: { ...language, thinking: id } })}>{name}</button>
                    ))}
                  </div>
                </div>
              </div>
            </section>
          )}
        </div>
      </div>

      <Confirm open={deleting} setOpen={setDeleting} title={`Delete ${draft.name}?`} action="Delete mode"
        confirm={() => {
          discard();
          run(send({ kind: "deleteMode", id: draft.id }));
          onDeleted();
        }}>
        {info && info.apps.length > 0
          ? `Dictation in ${info.apps.map(appName).join(", ")} will use ${everyday.name} again.`
          : "Its name, instructions and models are forgotten."}
      </Confirm>
    </div>
  );
}

/** Command mode (#82): compact expandable strip showing shortcut, model and privacy at a glance. */
function CommandMode({ overview, run }: { overview: Overview; run: Run }) {
  const { models, settings } = overview;
  const { commandModel: chosen, commandRecipient: to } = settings.dictation;
  const keys = keyLabel(settings.command.keys);
  const { list: known } = useHarnesses(false);
  const [open, setOpen] = useState(false);
  const choose = (language: LanguageModel | null) => run(send({ kind: "commandModel", language }));
  const summary = chosen === null ? "Off" : languageName(chosen, models.cleanup, known);

  return (
    <section className="command-mode" aria-labelledby="command-mode">
      <button type="button" className="command-bar" aria-expanded={open} onClick={() => setOpen((was) => !was)}>
        <span className="command-bar-left">
          <h2 id="command-mode">Command mode</h2>
          <span className="command-bar-hint">
            Select text{keys !== "" && settings.shortcuts !== "external" ? <>, press <kbd>{keys}</kbd></> : ""} · {summary}
          </span>
        </span>
        <span className="command-bar-right">
          {chosen !== null && (
            <span className={to === "thisDevice" ? "dest-pill is-local" : "dest-pill is-cloud"}>
              {to === "thisDevice"
                ? <><Lock size={11} aria-hidden="true" /> On device</>
                : <><Cloud size={11} aria-hidden="true" /> {recipientName(to)}</>}
            </span>
          )}
          <ChevronDown size={16} aria-hidden="true" className={open ? "chev is-open" : "chev"} />
        </span>
      </button>

      {open && (
        <div className="command-body">
          <p className="mode-note">
            Select text, {keys !== "" && settings.shortcuts !== "external" ? <>press <kbd>{keys}</kbd>, </> : ""}and say how to
            change it. {chosen === null ? "Choose a language model to turn it on." : ""}
          </p>
          <ModelPair models={models} run={run}
            language={{ value: chosen, follow: true, canTurnOff: true, choose }}>
            {chosen !== null && (
              <small className="dest">
                {to === "thisDevice"
                  ? <><Lock size={13} aria-hidden="true" /> Your selected text stays on this device.</>
                  : <><Cloud size={13} aria-hidden="true" /> Your selected text is sent to {recipientName(to)}.</>}
              </small>
            )}
          </ModelPair>
          {chosen !== null && (chosen.runsOn === "claude" || chosen.runsOn === "codex") && (
            <div className="mode-card">
              <div className="field">
                <div>
                  <strong>Thinking</strong>
                  <small>Lower is faster.</small>
                </div>
                <div className="seg" role="group" aria-label="Command mode thinking">
                  {thinkingLevels.map(({ id, name }) => (
                    <button key={id} type="button" aria-pressed={chosen.thinking === id}
                      onClick={() => choose({ ...chosen, thinking: id })}>{name}</button>
                  ))}
                </div>
              </div>
            </div>
          )}
        </div>
      )}
    </section>
  );
}

/** The apps that pick a mode. An app has one mode, so adding it here takes it from another. */
function ModeApps({ id, modes, everyday, run }: { id: number; modes: readonly ModeInfo[]; everyday: string; run: Run }) {
  const [app, setApp] = useState("");
  const [moved, setMoved] = useState<string>();
  const apps = modes.find(({ mode }) => mode.id === id)?.apps ?? [];
  const owner = modes.find((info) => info.mode.id !== id && info.apps.some((other) => appKey(other) === appKey(app)));
  return (
    <>
      {apps.length > 0 && (
        <ul className="mode-apps" aria-label="Apps that use this mode">
          {apps.map((name) => (
            <li key={name}>
              {appName(name)}
              <button type="button" aria-label={`Remove ${appName(name)}`} onClick={() => {
                run(send({ kind: "takeApp", app: name }));
                setMoved(`${appName(name)} uses ${everyday} again.`);
              }}><X size={13} aria-hidden="true" /></button>
            </li>
          ))}
        </ul>
      )}
      <form className="mode-app-add" onSubmit={(event) => {
        event.preventDefault();
        const name = app.trim();
        if (name === "") return;
        run(send({ kind: "giveApp", app: name, mode: id }));
        setMoved(owner ? `${appName(name)} moved here from ${owner.mode.name}. An app uses one mode.` : undefined);
        setApp("");
      }}>
        <AppPicker app={app} setApp={setApp} taken={apps} />
        <button type="submit" className="btn" disabled={app.trim() === ""}>Add</button>
      </form>
      <p className="mode-note" role="status">
        {owner ? `${appName(app.trim())} uses ${owner.mode.name} now. Adding it moves it here.`
          : moved ?? (apps.length === 0 ? "With no apps, you pick this mode while you talk." : "")}
      </p>
    </>
  );
}

/** A model this mode needs that is not downloaded. */
function MissingModel({ model, overview, run }: {
  model: { id: Pack; name: string; size: number };
  overview: Overview;
  run: Run;
}) {
  const { download, queued, failed } = overview.models;
  if (download?.pack === model.id) {
    return (
      <p className="mode-missing" role="status">
        Downloading {model.name}: {percent(download.done / Math.max(1, download.total))}
      </p>
    );
  }
  const waiting = queued.includes(model.id);
  return (
    <p className="mode-missing">
      <TriangleExclamationPoint size={14} aria-hidden="true" />
      <span>{failed?.pack === model.id ? `The download failed: ${failed.error}` : `${model.name} is not on this device yet.`}</span>
      <button type="button" className="btn" disabled={waiting} onClick={() => run(api.downloadModels(model.id))}>
        <Download size={14} aria-hidden="true" /> {waiting ? "Waiting…" : `Download ${fileSize(model.size)}`}
      </button>
    </p>
  );
}

/** Who reads the words. */
function Destination({ runsOn, elsewhere }: { runsOn: Runner; elsewhere: boolean }) {
  if (runsOn === "device" || (runsOn === "ollama" && !elsewhere)) {
    return <small className="dest"><Lock size={13} aria-hidden="true" /> Your words stay on this device.</small>;
  }
  return (
    <>
      <small className="dest">
        <Cloud size={13} aria-hidden="true" />
        Your words are sent to {runsOn === "ollama" ? "Ollama on another computer" : `${accounts[runsOn].company}, through your own account`}.
      </small>
      {runsOn !== "ollama" && accounts[runsOn].keepsCopy && <small>{keepsCopyNotice("your words")}</small>}
    </>
  );
}
