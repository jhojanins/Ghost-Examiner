import {
  createDemoProvider,
  createKeyboardAdapter,
  createLlmEvaluator,
  format,
  type GhostState,
  kitMessages,
  splitExcerpts,
  type InputMethodId,
  type KeyboardAdapter,
  type KitMessageKey,
  type Locale,
  type QuestionPack,
} from '@ghost-examiner/core';
import {
  AppShell,
  Captions,
  ConsentScreen,
  DefenseSummary,
  FileUpload,
  Ghost,
  ghostState,
  InlineConfirm,
  KeyboardInput,
  LanguageSwitch,
  ModeLabel,
  MotionToggle,
  PrivacyDialog,
  QuoteBlock,
  SoundToggle,
  TextPreview,
  Transcript,
  useGhostPose,
  useSession,
  useStore,
  VoiceInput,
} from '@ghost-examiner/ui';
import {
  browserLocale,
  createSession,
  createVoiceAdapter,
  createProxyProvider,
  createWebSpeechOutput,
  parsePastedText,
  parseTextFile,
  systemClock,
  unavailableInputs,
  type ParsedText,
  type RecognitionCtor,
  type SessionHandle,
} from '@ghost-examiner/web';
import { useEffect, useId, useRef, useState } from 'react';
import { config } from './config';
import { messages } from './messages';
import { labelMode, visibleSentences } from './reply-text';
import { DEFAULT_PAUSE_MS, PAUSE_CHOICES, pauseSend, type PauseMs } from './pause-send';
import { shouldAutoListen } from './turn-taking';
import { LONG_WAIT_MS, waitLine } from './wait-state';
import { SAMPLES } from './samples';
import './App.css';

type Running = Extract<SessionHandle, { dispatch: unknown }>;
/** The text the ghost works from, with the choices made in the preview (Req 2.4, 4.1). Memory only (Req 12.1). */
interface Doc {
  text: string;
  truncated: boolean;
  sample: boolean;
  fileLang: Locale;
  count: number;
}
interface Run {
  id: number; // a new id per session, so "Start again" mounts a fresh screen
  handle: Running;
  keyboard: KeyboardAdapter;
  /** Excerpt id → its section heading, to name the section next to a quote (Batch 4). */
  headings: ReadonlyMap<string, string>;
}
type Step =
  | { name: 'intro' } // until the privacy notice is accepted
  | { name: 'upload'; error?: KitMessageKey }
  | { name: 'preview'; doc: Doc }
  | { name: 'consent'; doc: Doc } // before every session: AI or offline (Req 3.1, 3.2)
  | { name: 'session'; doc: Doc; run: Run };
type Mode = 'ai' | 'demo';

const GHOST_SEED = 11; // fixed blink pattern; any number works
const EXCERPT_CHARS = 1500; // the longest excerpt (Req 1.9)
const DEFAULT_COUNT = 4; // Req 4.1
const IDLE: GhostState = { activity: 'idle', expression: 'neutral', seed: GHOST_SEED }; // before the session

/** The ghost's voice and the voice input: one per page, as in ghost-interview (spec b design §5). */
const LANGUAGES = navigator.languages?.length ? navigator.languages : [navigator.language];
const speech = createWebSpeechOutput({
  synth: globalThis.speechSynthesis,
  Utterance: globalThis.SpeechSynthesisUtterance,
  clock: systemClock,
  languages: LANGUAGES,
});
const recognizers = globalThis as { SpeechRecognition?: RecognitionCtor; webkitSpeechRecognition?: RecognitionCtor };
const voice = createVoiceAdapter({
  Recognition: recognizers.SpeechRecognition ?? recognizers.webkitSpeechRecognition,
  clock: systemClock,
  languages: LANGUAGES,
});

/** A dynamic pack: no questions of its own; they are prepared from the file (design §3.5). */
function packFor(count: number): QuestionPack {
  const [en, es] = [messages.en, messages.es];
  return {
    id: 'ghost-defense',
    greeting: { en: en['ghost.greeting'], es: es['ghost.greeting'] },
    closing: { en: en['ghost.closing'], es: es['ghost.closing'] },
    questions: [],
    dynamic: { count },
  };
}

/**
 * A session: keyboard and voice, with the site's proxy (AI, after consent) or the demo rules
 * (offline, on the device). With the proxy, the session falls back to the demo rules on the first
 * failure and stays there (Req 10). The privacy notice was accepted before the upload, so the
 * session starts at once: the greeting, then the first question.
 */
function startRun(doc: Doc, locale: Locale, id: number, unavailable: readonly InputMethodId[], mode: Mode): Run {
  const keyboard = createKeyboardAdapter();
  const excerpts = splitExcerpts(doc.text, { maxChars: EXCERPT_CHARS });
  const headings = new Map(excerpts.flatMap((e) => (e.heading ? [[e.id, e.heading] as const] : [])));
  const provider = mode === 'ai' ? createProxyProvider() : createDemoProvider();
  const handle = createSession({
    pack: packFor(doc.count),
    adapters: [keyboard, voice],
    unavailable,
    preview: config.preview,
    evaluator: createLlmEvaluator(createDemoProvider()), // required by SessionDeps; dynamic sessions reply through `defense`
    speech,
    locale,
    defense: { provider, excerpts, fileLang: doc.fileLang },
  });
  if ('blocked' in handle) throw new Error('The ghost-defense pack failed validation.');
  handle.dispatch({ type: 'start' });
  handle.dispatch({ type: 'privacy-accepted' });
  return { id, handle, keyboard, headings };
}

export function App() {
  const [locale, setLocale] = useState<Locale>(browserLocale);
  const [step, setStep] = useState<Step>({ name: 'intro' });
  // The start choice (owner decision 2026-11-20): the microphone stays off unless the user picks
  // Voice conversation; that click counts as pressing the voice button. Page-level, never stored.
  const [voiceChosen, setVoiceChosen] = useState(false);
  const [voiceMode, setVoiceMode] = useState(false);
  // Send after a pause (owner decision 2026-12-03): Voice conversation only; page-level, never stored.
  const [pauseMs, setPauseMs] = useState<PauseMs>(DEFAULT_PAUSE_MS);
  const [unavailable, setUnavailable] = useState<readonly InputMethodId[]>();
  const [consentOpen, setConsentOpen] = useState(false);
  const [readOnlyPrivacy, setReadOnlyPrivacy] = useState(false);
  // "Pause motion" (spec a Req 3.7): page-level, so it lasts through "Start again"; never stored.
  const [motionPaused, setMotionPaused] = useState(false);
  const runs = useRef(0);
  const heading = useRef<HTMLHeadingElement>(null);
  const m = messages[locale];
  const introHeadingId = useId();
  const { ref: ghostRef, pose } = useGhostPose(IDLE, undefined, motionPaused);

  useEffect(() => {
    let current = true;
    void unavailableInputs([voice]).then((u) => current && setUnavailable(u));
    return () => {
      current = false;
    };
  }, []);
  // A new screen moves focus to its heading (the control that opened it is gone).
  useEffect(() => {
    if (step.name === 'upload' || step.name === 'preview') heading.current?.focus(); // the consent screen focuses its own
  }, [step.name]);

  const toPreview = (parsed: ParsedText, sample?: Locale) => {
    if (!parsed.ok) return setStep({ name: 'upload', error: parsed.error });
    setStep({ name: 'preview', doc: { text: parsed.text, truncated: parsed.truncated, sample: sample !== undefined, fileLang: sample ?? locale, count: DEFAULT_COUNT } });
  };
  const start = (doc: Doc, mode: Mode) => {
    if (!unavailable) return;
    speech.unlock(); // a click: the user activation browsers need before speaking
    setStep({ name: 'session', doc, run: startRun(doc, locale, ++runs.current, unavailable, mode) });
  };

  if (step.name === 'session') {
    const { doc, run } = step;
    return (
      <Session
        key={run.id}
        run={run}
        fileLang={doc.fileLang}
        motionPaused={motionPaused}
        onMotionChange={setMotionPaused}
        voiceChosen={voiceChosen}
        voiceMode={voiceMode}
        onVoiceMode={setVoiceMode}
        pauseMs={pauseMs}
        onPauseMs={setPauseMs}
        onLocale={setLocale}
        onAgain={(at) => {
          setLocale(at);
          setStep({ name: 'consent', doc }); // a new session asks again (Req 3.1)
        }}
        onNew={(at) => {
          setLocale(at);
          setStep({ name: 'upload' }); // the file and its text are dropped (Req 8.4, 12.3)
        }}
      />
    );
  }

  let panel;
  if (step.name === 'intro') {
    panel = (
      <section className="gd-panel" aria-labelledby={introHeadingId}>
        <h2 id={introHeadingId}>{m['intro.heading']}</h2>
        <p>{m['intro.text']}</p>
        <ul className="gd-choices">
          {/* Two equal choices: the same class, neither preselected. The button's name stays its label. */}
          {([true, false] as const).map((voiced) => (
            <li key={String(voiced)} className={voiced ? 'gd-choice gd-choice--voice' : 'gd-choice'}>
              {/* Decorative: a microphone, or keys. The button's name stays its label. */}
              <svg className="gd-choice-icon" viewBox="0 0 24 24" aria-hidden="true" focusable="false">
                {voiced ? (
                  <path d="M12 3a3 3 0 0 1 3 3v6a3 3 0 0 1-6 0V6a3 3 0 0 1 3-3Zm-6 9a6 6 0 0 0 12 0M12 18v3" />
                ) : (
                  <path d="M3 7h18v10H3ZM6 10h1M9 10h1M12 10h1M15 10h1M18 10h0M7 14h10" />
                )}
              </svg>
              <button
                type="button"
                className="ge-button"
                aria-describedby={`${introHeadingId}-${voiced ? 'voice' : 'type'}`}
                onClick={() => {
                  setVoiceChosen(voiced);
                  setVoiceMode(voiced);
                  setConsentOpen(true);
                }}
              >
                {m[voiced ? 'intro.voice' : 'intro.type']}
              </button>
              <p id={`${introHeadingId}-${voiced ? 'voice' : 'type'}`}>{m[voiced ? 'intro.voice.detail' : 'intro.type.detail']}</p>
            </li>
          ))}
        </ul>
      </section>
    );
  } else if (step.name === 'upload') {
    panel = (
      <FileUpload
        ref={heading}
        locale={locale}
        provider={kitMessages[locale]['defense.provider.choice']}
        error={step.error}
        onFile={(file) => void parseTextFile(file).then((parsed) => toPreview(parsed))}
        onPaste={(text) => toPreview(parsePastedText(text))}
        samples={SAMPLES}
        onSample={(sample) => toPreview(parsePastedText(sample.text), sample.lang)}
      />
    );
  } else if (step.name === 'consent') {
    const { doc } = step;
    panel = <ConsentScreen locale={locale} provider="proxy" onAI={() => start(doc, 'ai')} onOffline={() => start(doc, 'demo')} />;
  } else {
    const { doc } = step;
    const update = (patch: Partial<Doc>) => setStep({ name: 'preview', doc: { ...doc, ...patch } });
    panel = (
      <TextPreview
        ref={heading}
        locale={locale}
        text={doc.text}
        truncated={doc.truncated}
        parts={splitExcerpts(doc.text, { maxChars: EXCERPT_CHARS }).length}
        sample={doc.sample}
        fileLang={doc.fileLang}
        onFileLang={(fileLang) => update({ fileLang })}
        count={doc.count}
        onCount={(count) => update({ count })}
        onRemove={() => setStep({ name: 'upload' })}
        onStart={() => setStep({ name: 'consent', doc })}
      />
    );
  }
  return (
    <AppShell
      title={m.title}
      locale={locale}
      preview={config.preview}
      languageSwitch={<LanguageSwitch locale={locale} onChange={setLocale} />}
      motionControl={<MotionToggle locale={locale} paused={motionPaused} onChange={setMotionPaused} />}
      onPrivacy={() => setReadOnlyPrivacy(true)}
    >
      <div className="gd-ghost ge-aura">
        <Ghost ref={ghostRef} pose={pose} locale={locale} />
      </div>
      {panel}
      <PrivacyDialog
        open={consentOpen || readOnlyPrivacy}
        locale={locale}
        mode={consentOpen ? 'consent' : 'read-only'}
        onAccept={() => {
          setConsentOpen(false);
          setStep({ name: 'upload' });
        }}
        onDismiss={() => (consentOpen ? setConsentOpen(false) : setReadOnlyPrivacy(false))}
      />
    </AppShell>
  );
}

interface SessionProps {
  run: Run;
  fileLang: Locale;
  motionPaused: boolean;
  onMotionChange: (paused: boolean) => void;
  voiceChosen: boolean;
  voiceMode: boolean;
  onVoiceMode: (on: boolean) => void;
  pauseMs: PauseMs;
  onPauseMs: (ms: PauseMs) => void;
  onLocale: (locale: Locale) => void;
  onAgain: (locale: Locale) => void;
  onNew: (locale: Locale) => void;
}

/** One defense session: questions with their quotes, inline confirmation, replies, the summary (design §6). */
function Session({ run, fileLang, motionPaused, onMotionChange, voiceChosen, voiceMode, onVoiceMode, pauseMs, onPauseMs, onLocale, onAgain, onNew }: SessionProps) {
  const { handle, keyboard, headings } = run;
  const { view, dispatch } = useSession(handle);
  const { state, line, transcript } = view;
  const voiceView = useStore(voice);
  const sound = useStore(speech);
  const { phase, locale } = state;
  const m = messages[locale];
  const k = kitMessages[locale];
  const panelId = useId();
  const [readOnlyPrivacy, setReadOnlyPrivacy] = useState(false);
  const { ref: ghostRef, pose } = useGhostPose(ghostState(view, GHOST_SEED), line?.origin, motionPaused);
  // The word under the ghost: the microphone decides "listening"; otherwise the ghost's own activity.
  const stageState = voiceView.listening ? 'listening' : pose.activity === 'speaking' || pose.activity === 'thinking' ? pose.activity : 'idle';
  useEffect(() => speech.setLocale(locale), [locale]);

  const question = state.followUp ?? state.pack.questions[state.questionIndex];
  // Which question is on screen: a follow-up is a new question at the same index.
  const questionKey = `${state.questionIndex}${state.followUp ? ':follow-up' : ''}`;

  // Focus (design §6): each new screen or question moves focus to its heading; InlineConfirm
  // focuses Send itself. Back from confirmation: Edit goes to the text field with the text,
  // Answer again after a spoken answer goes to the voice button (spec b Req 6.3).
  const heading = useRef<HTMLHeadingElement>(null);
  const answerArea = useRef<HTMLDivElement>(null);
  const [lastMethod, setLastMethod] = useState<InputMethodId>();
  if (state.candidate && state.candidate.method !== lastMethod) setLastMethod(state.candidate.method);
  const previous = useRef<{ phase: string; key: string }>(undefined);
  useEffect(() => {
    const from = previous.current;
    previous.current = { phase, key: questionKey };
    if (from?.phase === phase && from.key === questionKey) return;
    if (phase === 'confirming') return;
    if (from?.phase === 'confirming' && phase === 'answering') {
      const retryByVoice = state.draft === undefined && lastMethod === 'voice';
      const target = retryByVoice ? '.ge-voice-button' : 'textarea';
      answerArea.current?.querySelector<HTMLElement>(target)?.focus();
      return;
    }
    if (from?.phase === 'asking' && phase === 'answering' && from.key === questionKey) return; // the question finished playing
    heading.current?.focus();
  }, [phase, questionKey, lastMethod, state.draft]);

  // "Prefer to type?" (voice chat v2): in Voice conversation the typed field sits in a disclosure.
  const [typeOpen, setTypeOpen] = useState(false);
  const [focusTyped, setFocusTyped] = useState(0);
  useEffect(() => {
    if (focusTyped) answerArea.current?.querySelector('textarea')?.focus();
  }, [focusTyped]);

  // Voice conversation (owner decision 2026-11-20): after the question has been spoken, listen once
  // by itself; never while the ghost speaks. The turn ends with "I'm done", with send after a pause
  // (owner decision 2026-12-03, below), or when recognition ends with an error. On an error or no
  // voice, fall back to the typed field.
  const autoListenedFor = useRef<string>(undefined);
  const fellBackFor = useRef<string>(undefined);
  const ghostSpeaking = !!line?.playing;
  useEffect(() => {
    const voiceState = { available: voiceView.availability.available, listening: voiceView.listening, error: voiceView.error };
    if (shouldAutoListen({ voiceMode, phase, ghostSpeaking, voice: voiceState, questionKey, autoListenedFor: autoListenedFor.current })) {
      autoListenedFor.current = questionKey;
      voice.listen();
      return;
    }
    const triedHere = autoListenedFor.current === questionKey || (voiceMode && !voiceState.available);
    const failed = !voiceState.listening && (voiceState.error !== undefined || !voiceState.available);
    if (voiceMode && phase === 'answering' && !ghostSpeaking && triedHere && failed && fellBackFor.current !== questionKey) {
      fellBackFor.current = questionKey;
      setTypeOpen(true);
      setFocusTyped((n) => n + 1); // after the disclosure has opened
    }
  }, [voiceMode, phase, ghostSpeaking, questionKey, voiceView.availability.available, voiceView.listening, voiceView.error]);

  // Send after a pause (owner decision 2026-12-03, Req 7.1): the pause restarts at every new result;
  // after it, "Sending in 3…" with Cancel; at zero the answer goes exactly as Send sends it.
  const heard = `${voiceView.final} ${voiceView.interim}`.trim();
  const [cancelledAt, setCancelledAt] = useState<number>();
  const [ticked, setNow] = useState(0);
  // Set during render (as lastMethod above), so no render ever pairs new words with an old time.
  const [spoken, setSpoken] = useState({ text: '', listening: false, at: 0 });
  if (spoken.text !== heard || spoken.listening !== voiceView.listening) setSpoken({ text: heard, listening: voiceView.listening, at: systemClock.now() });
  const lastSpeechAt = spoken.at;
  const now = Math.max(ticked, lastSpeechAt);
  const pauseOn = voiceMode && voiceView.listening && pauseMs !== null;
  useEffect(() => {
    if (!pauseOn) return;
    const timer = setInterval(() => setNow(systemClock.now()), 250); // a display clock; the send waits for the pause
    return () => clearInterval(timer);
  }, [pauseOn]);
  const pause = voiceMode
    ? pauseSend({ now, listening: voiceView.listening, text: heard, lastSpeechAt, pauseMs, cancelledAt })
    : ({ step: 'off' } as const);
  const autoSend = useRef(false);
  useEffect(() => {
    if (pause.step !== 'send' || autoSend.current) return;
    autoSend.current = true;
    voice.stopListening(); // the words become the candidate, which is then sent below
  }, [pause.step]);
  useEffect(() => {
    if (!autoSend.current) return;
    if (phase === 'confirming' && state.candidate) {
      autoSend.current = false;
      // Only the spoken words the pause stopped; anything else waits for an explicit Send.
      if (state.candidate.method === 'voice') dispatch({ type: 'confirm', candidateId: state.candidate.candidateId }); // what Send does
    } else if (!voiceView.listening && (phase !== 'answering' || voiceView.error !== undefined)) autoSend.current = false;
  }, [phase, state.candidate, voiceView.listening, voiceView.error, dispatch]);
  const cancelPause = () => {
    setCancelledAt(systemClock.now());
    voice.stopListening(); // to the confirmation step: Send, Keep talking, Edit, Answer again
  };

  // Waiting for a request (Batch 3): a calm status line, and after 15 s the choice to keep waiting or
  // switch to the offline demo. A display timer only: nothing switches by itself.
  const wait = waitLine(phase);
  const waitId = wait && `${phase}:${questionKey}`;
  const [longFor, setLongFor] = useState<string>();
  const [keptFor, setKeptFor] = useState<string>();
  useEffect(() => {
    if (!waitId) return;
    const timer = setTimeout(() => setLongFor(waitId), LONG_WAIT_MS);
    return () => clearTimeout(timer);
  }, [waitId]);
  const longWait = waitId !== undefined && longFor === waitId && keptFor !== waitId;

  const endButton = (
    <button type="button" className="ge-button" onClick={() => dispatch({ type: 'end' })}>
      {k['defense.end']}
    </button>
  );
  let panel;
  if (phase === 'summary') {
    panel = (
      <DefenseSummary
        ref={heading}
        locale={locale}
        fileLang={fileLang}
        source={view.defense?.summaryFrom ?? 'demo'}
        provider={k['defense.provider.gemini']}
        questions={(state.turns ?? []).map((t) => t.question)}
        summary={state.summary}
        onAgain={() => onAgain(locale)}
        onNew={() => onNew(locale)}
      />
    );
  } else if (phase === 'feedback' && state.reply) {
    const { reply } = state;
    panel = (
      <section className={voiceMode ? 'gd-panel gd-panel--chat' : 'gd-panel'} aria-labelledby={panelId}>
        <h2 id={panelId} ref={heading} tabIndex={-1}>
          {m['reply.heading']}
        </h2>
        <div className="gd-bubble gd-bubble--ghost">
          {visibleSentences(reply.say, view.replyPlayed, sound).map((text, i) => (
            <p key={i}>{text}</p>
          ))}
          {reply.quote && <QuoteBlock locale={locale} quote={reply.quote} lang={fileLang} section={reply.excerptId && headings.get(reply.excerptId)} />}
        </div>
        <div className="gd-actions">
          {/* While a streamed reply still arrives, Continue waits for it (task 23); End always works. */}
          {!state.replyStreaming && (
            <button type="button" className="ge-button ge-button--primary" onClick={() => dispatch({ type: 'next' })}>
              {k['feedback.next']}
            </button>
          )}
          {endButton}
        </div>
      </section>
    );
  } else if (question && phase !== 'preparing') {
    const answerable = phase === 'asking' || phase === 'answering';
    const title = state.followUp
      ? m['question.followUp']
      : format(m['question.heading'], { n: String(state.questionIndex + 1), total: String(state.pack.questions.length) });
    const keyboardInput = (
      <KeyboardInput key={questionKey} locale={locale} onSubmit={keyboard.submit} draft={state.draft} onType={voice.cancelListening} />
    );
    const live = voiceMode && answerable && (voiceView.listening || heard !== '');
    panel = (
      <section className={voiceMode ? 'gd-panel gd-panel--chat' : 'gd-panel'} aria-labelledby={panelId}>
        <h2 id={panelId} ref={heading} tabIndex={-1}>
          {title}
        </h2>
        <div className="gd-bubble gd-bubble--ghost">
          <p className="gd-question">{question.prompt[locale]}</p>
          {question.source && <QuoteBlock locale={locale} quote={question.source.quote} lang={fileLang} section={headings.get(question.source.excerptId)} />}
        </div>
        {live && (
          // Live words, as the user's bubble. Hidden from screen readers (no per-word announcements);
          // the status line and the confirmation step read the answer as a whole.
          <div className="gd-bubble gd-bubble--user" aria-hidden="true" ref={(el) => el?.scrollIntoView({ block: 'nearest' })}>
            <p className="gd-bubble-label">{m['live.saying']}</p>
            <p lang={locale}>
              <span className="gd-final">{voiceView.final}</span> <span className="gd-interim">{voiceView.interim}</span>
            </p>
          </div>
        )}
        {voiceMode && answerable && (
          <div className="gd-pause-status">
            <p className="ge-visually-hidden" aria-live="polite">
              {pause.step === 'counting' ? m['pause.soon'] : pause.step === 'patient' ? m['pause.patient'] : ''}
            </p>
            {pause.step === 'patient' && (
              <p className="gd-patient" aria-hidden="true">
                {m['pause.patient']}
              </p>
            )}
            {pause.step === 'counting' && (
              <div className="gd-countdown" ref={(el) => el?.scrollIntoView({ block: 'nearest' })}>
                {/* A still ring around the number: calm, it never drains (ghost-visual-polish: no time-pressure visuals). */}
                <span className="gd-countdown-ring" aria-hidden="true">
                  {pause.seconds}
                </span>
                <p aria-hidden="true">{format(m['pause.counting'], { n: String(pause.seconds) })}</p>
                <button type="button" className="ge-button" onClick={cancelPause}>
                  {m['pause.cancel']}
                </button>
              </div>
            )}
          </div>
        )}
        <div ref={answerArea} className="gd-answer">
          {phase === 'confirming' && state.candidate ? (
            <InlineConfirm
              locale={locale}
              candidate={state.candidate}
              onSend={(candidateId) => dispatch({ type: 'confirm', candidateId })}
              onEdit={() => dispatch({ type: 'edit' })}
              onRetry={() => {
                const spoken = state.candidate?.method === 'voice';
                dispatch({ type: 'retry' });
                if (spoken && voiceMode) voice.listen(); // Answer again restarts the method used (spec b 6.3)
              }}
              onKeepTalking={
                voiceMode
                  ? () => {
                      const words = state.candidate?.text ?? '';
                      dispatch({ type: 'retry' });
                      voice.listen(words); // adds to the same answer
                    }
                  : undefined
              }
            />
          ) : (
            answerable && (
              <>
                {voiceMode ? (
                  <details className="gd-type" open={typeOpen || state.draft !== undefined} onToggle={(e) => setTypeOpen(e.currentTarget.open)}>
                    <summary>{m['type.prefer']}</summary>
                    {keyboardInput}
                  </details>
                ) : (
                  keyboardInput
                )}
                <VoiceInput
                  locale={locale}
                  voice={voiceView}
                  onListen={() => voice.listen()}
                  onStop={voice.stopListening}
                  onPrivacy={() => setReadOnlyPrivacy(true)}
                  doneLabel={voiceMode}
                />
              </>
            )
          )}
        </div>
        <div className="gd-actions">
          {voiceChosen && voiceMode && (
            <label className="gd-pause">
              {m['pause.label']}
              <select value={pauseMs ?? 'off'} onChange={(e) => onPauseMs(e.target.value === 'off' ? null : (Number(e.target.value) as PauseMs))}>
                {PAUSE_CHOICES.map((ms) => (
                  <option key={String(ms)} value={ms ?? 'off'}>
                    {ms === null ? m['pause.off'] : format(m['pause.seconds'], { n: String(ms / 1000) })}
                  </option>
                ))}
              </select>
            </label>
          )}
          {voiceChosen && (
            <button
              type="button"
              className="ge-button"
              onClick={() => {
                if (voiceMode) voice.cancelListening();
                onVoiceMode(!voiceMode);
              }}
            >
              {m[voiceMode ? 'mic.off' : 'mic.on']}
            </button>
          )}
          {answerable && (
            <button type="button" className="ge-button" onClick={() => dispatch({ type: 'skip' })}>
              {k['defense.skip']}
            </button>
          )}
          {endButton}
        </div>
      </section>
    );
  } else {
    panel = (
      <section className="gd-panel" aria-labelledby={panelId}>
        <h2 id={panelId} ref={heading} tabIndex={-1}>
          {m['preparing.heading']}
        </h2>
        <div className="gd-actions">{endButton}</div>
      </section>
    );
  }
  return (
    <AppShell
      title={m.title}
      locale={locale}
      // A browser without speech recognition gets a Preview session (Req 14.4, spec b Req 10.4).
      preview={config.preview || view.preview !== undefined}
      previewNote={view.preview ? k['shell.preview.missing.voice'] : undefined}
      soundControl={<SoundToggle locale={locale} sound={sound} onChange={speech.setOn} />}
      languageSwitch={
        <LanguageSwitch
          locale={locale}
          onChange={(next) => {
            dispatch({ type: 'locale-changed', locale: next });
            onLocale(next);
          }}
        />
      }
      motionControl={<MotionToggle locale={locale} paused={motionPaused} onChange={onMotionChange} />}
      onPrivacy={() => setReadOnlyPrivacy(true)}
    >
      {/* A conversation (batch 7): the ghost and captions on the left (top on narrow screens), the turn on the right. */}
      <div className="gd-session">
        <div className="gd-stage">
          <div className="gd-ghost ge-aura">
            <Ghost ref={ghostRef} pose={pose} locale={locale} />
          </div>
          {/* The stage's state in words (polish 2). Decorative: VoiceInput's status and the captions already reach screen readers. */}
          <p className="gd-state" data-state={stageState} aria-hidden="true">
            <span className="gd-state-dot" />
            {stageState === 'listening' ? m['live.listening'] : m[`stage.${stageState}`]}
            {!sound.on && <span className="gd-state-muted">{m['stage.muted']}</span>}
          </p>
          <Captions line={line} />
        </div>
        <div className="gd-turn">
          <ModeLabel locale={locale} mode={labelMode(view.defense)} provider={k['defense.provider.gemini']} />
          {/* Earlier lines sit above the current turn, as a compact history (polish 2). */}
          <Transcript lines={transcript} locale={locale} compact />
          {panel}
          <div className="gd-wait">
            {/* Always mounted, so each new line is announced (whole lines, polite). */}
            <div aria-live="polite">
              {wait && <p>{m[wait]}</p>}
              {longWait && <p>{m['wait.long']}</p>}
            </div>
            {longWait && (
              <div className="gd-actions">
                <button
                  type="button"
                  className="ge-button"
                  onClick={() => {
                    setKeptFor(waitId);
                    heading.current?.focus(); // the button goes away; focus stays on this screen
                  }}
                >
                  {m['wait.keep']}
                </button>
                <button type="button" className="ge-button" onClick={handle.switchToDemo}>
                  {m['wait.demo']}
                </button>
              </div>
            )}
          </div>
        </div>
      </div>
      <PrivacyDialog open={readOnlyPrivacy} locale={locale} mode="read-only" onAccept={() => {}} onDismiss={() => setReadOnlyPrivacy(false)} />
    </AppShell>
  );
}
