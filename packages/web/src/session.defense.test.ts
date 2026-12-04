import {
  createDemoProvider,
  createKeyboardAdapter,
  kitMessages,
  splitExcerpts,
  type Evaluator,
  type LLMProvider,
  type LLMRequest,
  type LLMResult,
  type StopSignal,
  type QuestionPack,
  type Timeline,
} from '@ghost-examiner/core';
import { describe, expect, it, vi } from 'vitest';
import { createSession, type SessionDeps } from './session';
import type { Playback, SpeechOutput } from './silent-output';

// Fictional document and pack, test data only.
const DOC = `# Design

We chose a message queue because the payment service could not keep up with the evening peak.

# Results

We measured the checkout time for two weeks with forty volunteers from the club.

# Costs

The queue runs on the same small server, so the monthly cost did not change at all.

# Conclusion

Therefore a queue was enough for our size, and a second server was not needed.`;
const excerpts = splitExcerpts(DOC, { maxChars: 1500 });
const quoteOf = (i: number) => excerpts[i].text.split('\n\n')[1].trim().slice(0, 60);
const pack: QuestionPack = { id: 'defense', greeting: { en: 'Good evening.', es: 'Buenas noches.' }, closing: { en: 'That is all.', es: 'Eso es todo.' }, questions: [], dynamic: { count: 4 } };
const unusedEvaluator: Evaluator = { evaluate: vi.fn(async () => Promise.reject(new Error('not used in dynamic sessions'))) };
const morse = { id: 'morse', requires: { camera: false, microphone: false }, experimental: false, supports: ['free-text'], checkAvailability: async () => ({ available: true as const }), start() {}, stop() {} } as const;

/** A provider that answers each task from a script and records the requests. */
function scripted(script: Partial<Record<LLMRequest['task'], (req: LLMRequest, n: number) => unknown>>) {
  const calls: LLMRequest[] = [];
  const provider: LLMProvider = {
    id: 'proxy',
    isDemo: false,
    async complete(req) {
      calls.push(req);
      const answer = script[req.task]?.(req, calls.filter((c) => c.task === req.task).length);
      return answer === undefined ? { ok: false, error: 'unavailable' } : { ok: true, text: typeof answer === 'string' ? answer : JSON.stringify(answer) };
    },
  };
  return { provider, calls };
}
const fourQuestions = () => ({
  questions: [0, 1, 2, 3].map((i) => ({ excerptId: excerpts[i].id, quote: quoteOf(i), prompt: `Why is part ${i + 1} like this?` })),
});

function fakeSpeech() {
  const lines: { text: string; finish: () => void }[] = [];
  let now = 0;
  const speech: SpeechOutput = {
    speak: vi.fn(({ text }: { text: string; timeline: Timeline }) => {
      now += 1000;
      const startedAt = now;
      let finish!: () => void;
      const done = new Promise<void>((resolve) => (finish = resolve));
      lines.push({ text, finish });
      return { startedAt, origin: () => startedAt, audible: () => false, done } satisfies Playback;
    }),
    cancel: vi.fn(() => lines.at(-1)?.finish()),
  };
  return { speech, lines };
}
const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

function setup(provider: LLMProvider, extra: Partial<SessionDeps> = {}) {
  const { speech, lines } = fakeSpeech();
  const keyboard = createKeyboardAdapter();
  const timers: { fn: () => void; ms: number; cancelled: boolean }[] = [];
  const schedule = (fn: () => void, ms: number) => {
    const t = { fn, ms, cancelled: false };
    timers.push(t);
    return () => (t.cancelled = true);
  };
  const handle = createSession({
    pack,
    adapters: [keyboard, morse],
    preview: false,
    evaluator: unusedEvaluator,
    speech,
    locale: 'en',
    defense: { provider, excerpts, fileLang: 'en' },
    schedule,
    retryDelaysMs: [], // the fake schedule never fires on its own: retries have their own tests
    ...extra,
  });
  if ('blocked' in handle) throw new Error('blocked');
  const view = () => handle.getSnapshot();
  /** Finishes the line the ghost is saying, as the speech output would. */
  const finishLine = async () => {
    lines.at(-1)?.finish();
    await flush();
  };
  /** Answers the current question by keyboard and confirms it. */
  const answer = async (text: string) => {
    while (view().state.phase === 'asking') await finishLine();
    keyboard.submit(text);
    handle.dispatch({ type: 'confirm', candidateId: view().state.candidate!.candidateId });
    await flush();
  };
  const begin = async () => {
    handle.dispatch({ type: 'start' });
    handle.dispatch({ type: 'privacy-accepted' });
    await flush();
  };
  return { handle, view, lines, speech, timers, finishLine, answer, begin };
}

describe('session runtime: dynamic (ghost-defense-live) sessions', () => {
  it('runs 4 questions with one follow-up to the summary, each reply sentence as its own transcript line', async () => {
    const { provider, calls } = scripted({
      'defense-questions': fourQuestions,
      'defense-reply': (_req, n) =>
        n === 1
          ? { kind: 'follow-up', say: ['That is part of it.', 'Let me ask one more thing.'], followUp: 'What happens when the queue is full?' }
          : { kind: 'acknowledgment', say: ['That matches your file.', 'Well explained.'] },
      'defense-summary': () => ({ strength: 'You explained your design choices.', review: [] }),
    });
    const s = setup(provider);
    await s.begin();
    expect(s.view().state.phase).toBe('asking');
    for (const text of ['Because of the peak.', 'It keeps orders waiting.', 'Two weeks.', 'Same server.', 'It was enough.']) {
      await s.answer(text);
      // Both sentences play one after the other; the second waits for the first.
      expect(s.lines.at(-1)?.text).toMatch(/^(That is part of it\.|That matches your file\.)$/);
      await s.finishLine();
      expect(s.lines.at(-1)?.text).toMatch(/^(Let me ask one more thing\.|Well explained\.)$/);
      await s.finishLine();
      s.handle.dispatch({ type: 'next' });
      await flush();
    }
    expect(s.view().state.phase).toBe('summary');
    expect(s.view().state.summary?.strength).toBe('You explained your design choices.');
    await s.finishLine();
    await s.finishLine();
    const said = s.view().transcript.map((t) => t.text);
    expect(said).toEqual(expect.arrayContaining(['That is part of it.', 'Let me ask one more thing.', 'What happens when the queue is full?', 'Well explained.']));
    expect(said.filter((t) => t === 'Well explained.')).toHaveLength(4);
    expect(calls.map((c) => c.task)).toEqual(['defense-questions', ...Array(5).fill('defense-reply'), 'defense-summary']);
    // The follow-up's own reply could not ask for another follow-up.
    expect(calls.filter((c) => c.task === 'defense-reply').map((c) => c.task === 'defense-reply' && c.input.followUpAllowed)).toEqual([true, false, true, true, true]);
  });

  it('never speaks a quote: quotes are shown, not spoken (owner decision 5)', async () => {
    const { provider } = scripted({ 'defense-questions': fourQuestions, 'defense-reply': () => ({ kind: 'correction', excerptId: excerpts[0].id, quote: quoteOf(0), say: ['Your file says otherwise.'] }) });
    const s = setup(provider);
    await s.begin();
    await s.answer('A guess.');
    const spoken = (s.speech.speak as ReturnType<typeof vi.fn>).mock.calls.map(([l]) => (l as { text: string }).text);
    for (let i = 0; i < 4; i++) expect(spoken.some((t) => t.includes(quoteOf(i)))).toBe(false);
    expect(s.view().state.reply?.quote).toBe(quoteOf(0));
  });

  it('sends the question\'s own passage and its neighbors, within the budget', async () => {
    const { provider, calls } = scripted({ 'defense-questions': fourQuestions, 'defense-reply': () => ({ kind: 'acknowledgment', say: ['Good.'] }) });
    const s = setup(provider);
    await s.begin();
    await s.answer('Because of the peak.');
    const reply = calls.find((c) => c.task === 'defense-reply');
    expect(reply?.task === 'defense-reply' && reply.input).toMatchObject({ quote: quoteOf(0), answer: 'Because of the peak.', question: 'Why is part 1 like this?' });
    expect(reply?.task === 'defense-reply' && reply.input.excerpts[0].id).toBe(excerpts[0].id);
  });

  it('says the local "can\'t point to that" line when a correction\'s quote is not in the file', async () => {
    const { provider } = scripted({ 'defense-questions': fourQuestions, 'defense-reply': () => ({ kind: 'correction', excerptId: excerpts[0].id, quote: 'a sentence that is not in the file', say: ['Wrong.'] }) });
    const s = setup(provider);
    await s.begin();
    await s.answer('A guess.');
    expect(s.lines.at(-1)?.text).toBe(kitMessages.en['defense.cantPoint']);
  });

  it('falls back to the demo rules when the provider fails or its output is invalid', async () => {
    const { provider } = scripted({ 'defense-questions': () => 'not json', 'defense-reply': () => ({ kind: 'praise', say: ['Great!'] }) });
    const s = setup(provider);
    await s.begin();
    expect(s.view().state.phase).toBe('asking'); // demo questions
    expect(s.view().state.pack.questions[0].source).toBeDefined();
    await s.answer('It seemed like a good idea.');
    expect(s.view().state.reply?.kind).toBe('follow-up'); // the demo's reply to a vague answer
  });

  it('says the waiting line only when the questions take longer than 1.5 s', async () => {
    let release!: () => void;
    const slow: LLMProvider = {
      id: 'proxy',
      isDemo: false,
      complete: (req) => new Promise((resolve) => (release = () => void createDemoProvider().complete(req).then(resolve))),
    };
    const s = setup(slow);
    await s.begin();
    expect(s.timers).toHaveLength(1);
    expect(s.timers[0].ms).toBe(1500);
    await s.finishLine(); // the greeting
    s.timers[0].fn();
    expect(s.lines.at(-1)?.text).toBe(kitMessages.en['defense.waiting']);
    release();
    await flush();
    await flush();
    expect(s.view().state.phase).toBe('asking');
    expect(s.lines.at(-1)?.text).toBe(kitMessages.en['defense.waiting']); // the question waits for it
    await s.finishLine();
    expect(s.lines.at(-1)?.text).toBe(s.view().state.pack.questions[0].prompt.en);

    const fast = setup(createDemoProvider());
    await fast.begin();
    expect(fast.timers[0].cancelled).toBe(true);
    expect(fast.lines.some((l) => l.text === kitMessages.en['defense.waiting'])).toBe(false);
  });

  it('opens with the greeting and then the first question: the question waits instead of cutting it (Req 4.2)', async () => {
    const s = setup(scripted({ 'defense-questions': fourQuestions }).provider);
    await s.begin();
    expect(s.view().state.phase).toBe('asking');
    expect(s.lines.map((l) => l.text)).toEqual(['Good evening.']);
    expect(s.speech.cancel).toHaveBeenCalledTimes(1); // only before the greeting itself
    await s.finishLine();
    expect(s.lines.at(-1)?.text).toBe('Why is part 1 like this?');
    await s.finishLine();
    expect(s.view().state.phase).toBe('answering');
  });
  it('skips the waiting line when the questions arrive before the greeting ends', async () => {
    let release!: () => void;
    const slow: LLMProvider = {
      id: 'proxy',
      isDemo: false,
      complete: (req) => new Promise((resolve) => (release = () => void createDemoProvider().complete(req).then(resolve))),
    };
    const s = setup(slow);
    await s.begin();
    s.timers[0].fn(); // 1.5 s, the greeting still playing: the waiting line waits behind it
    expect(s.lines.map((l) => l.text)).toEqual(['Good evening.']);
    release();
    await flush();
    await flush();
    await s.finishLine();
    expect(s.lines.map((l) => l.text)).toEqual(['Good evening.', s.view().state.pack.questions[0].prompt.en]);
  });
  it('asks only `count` questions; extra ones are spares for questions dropped by the guard', async () => {
    const six = { questions: [...fourQuestions().questions, ...fourQuestions().questions.slice(0, 2)] }; // count + 2
    const { provider } = scripted({ 'defense-questions': () => six });
    const s = setup(provider); // count 4: six questions pass the guard (at most count + 2)
    await s.begin();
    expect(s.view().defense).toEqual({ mode: 'ai' }); // the provider's list was accepted, with no demo fill-in
    expect(s.view().state.pack.questions.map((q) => q.prompt.en)).toEqual(fourQuestions().questions.map((q) => q.prompt));
    const oneBad = { questions: [{ ...fourQuestions().questions[0], quote: 'a sentence that is not in the file' }, ...fourQuestions().questions.slice(1)] };
    const t = setup(scripted({ 'defense-questions': () => oneBad }).provider, { pack: { ...pack, dynamic: { count: 3 } } });
    await t.begin();
    expect(t.view().state.pack.questions.map((q) => q.source?.excerptId)).toEqual([excerpts[1].id, excerpts[2].id, excerpts[3].id]);
  });

  it('fills up with demo questions when too few are left, never repeating a passage', async () => {
    const one = { questions: [fourQuestions().questions[2]] };
    const s = setup(scripted({ 'defense-questions': () => one }).provider);
    await s.begin();
    const ids = s.view().state.pack.questions.map((q) => q.source?.excerptId);
    expect(ids[0]).toBe(excerpts[2].id);
    expect(ids).toHaveLength(4);
    expect(new Set(ids).size).toBe(4);
  });

  it('says the fallback line once, before the demo takes the turn, when the provider first fails (Req 10.2)', async () => {
    const { provider } = scripted({ 'defense-questions': fourQuestions, 'defense-reply': () => undefined });
    const s = setup(provider);
    await s.begin();
    await s.answer('Because of the peak.');
    const fallback = kitMessages.en['defense.fallback'];
    expect(s.lines.at(-1)?.text).toBe(fallback); // first, then the demo's reply
    await s.finishLine();
    expect(s.lines.at(-1)?.text).toBe(s.view().state.reply?.say[0]);
    await s.finishLine();
    s.handle.dispatch({ type: 'next' });
    await flush();
    await s.answer('Because of the peak.');
    expect(s.lines.filter((l) => l.text === fallback)).toHaveLength(2); // once for each turn where the AI failed
    expect(s.view().transcript.some((t) => t.text === fallback)).toBe(true);
  });
  it('a failed question request says the fallback line after the greeting, then the first demo question', async () => {
    const s = setup(scripted({}).provider);
    await s.begin();
    await s.finishLine(); // the greeting
    expect(s.lines.at(-1)?.text).toBe(kitMessages.en['defense.fallback']);
    await s.finishLine();
    expect(s.lines.at(-1)?.text).toBe(s.view().state.pack.questions[0].prompt.en);
  });
  it('the demo provider from the start says no fallback line', async () => {
    const s = setup(createDemoProvider());
    await s.begin();
    await s.finishLine();
    await s.answer('It seemed like a good idea.');
    expect(s.lines.some((l) => l.text === kitMessages.en['defense.fallback'])).toBe(false);
  });
  it('reports the mode: AI, then mixed after a failed reply, with that turn marked demo', async () => {
    const { provider } = scripted({ 'defense-questions': fourQuestions, 'defense-reply': () => undefined });
    const s = setup(provider);
    await s.begin();
    expect(s.view().defense).toEqual({ mode: 'ai' });
    await s.answer('Because of the peak.'); // the provider fails: demo answers this turn
    expect(s.view().defense).toEqual({ mode: 'mixed', replyFrom: 'demo' });
    expect(setup(createDemoProvider()).view().defense).toEqual({ mode: 'demo' });
  });
  it('an interview session (kind "interview") sends the kind with every request; a defense session never does', async () => {
    const { provider, calls } = scripted({ 'defense-questions': fourQuestions, 'defense-reply': () => ({ kind: 'acknowledgment', say: ['Good.'] }) });
    const s = setup(provider, { defense: { provider, excerpts, fileLang: 'en', kind: 'interview' } });
    await s.begin();
    await s.answer('Because of the peak.');
    s.handle.dispatch({ type: 'end' });
    await flush();
    expect(calls.map((c) => c.task)).toEqual(['defense-questions', 'defense-reply', 'defense-summary']);
    expect(calls.every((c) => c.kind === 'interview')).toBe(true);
    const plain = scripted({ 'defense-questions': fourQuestions });
    await setup(plain.provider).begin();
    expect(plain.calls.every((c) => !('kind' in c))).toBe(true);
  });
  describe('silent retries of a failed reply (1.5 s, then 3 s)', () => {
    /** Fires the next pending timer of `ms`, as the clock would. */
    const fire = async (s: ReturnType<typeof setup>, ms: number) => {
      const t = s.timers.find((x) => x.ms === ms && !x.cancelled);
      expect(t, `a pending ${ms} ms timer`).toBeDefined();
      t!.cancelled = true;
      t!.fn();
      await flush();
    };
    it('fail, fail, success: the AI reply, no fallback line, no failure counted; still thinking between tries', async () => {
      let n = 0;
      const { provider, calls } = scripted({ 'defense-questions': fourQuestions, 'defense-reply': () => (++n < 3 ? undefined : { kind: 'acknowledgment', say: ['Good.'] }) });
      const s = setup(provider, { retryDelaysMs: [1500, 3000] });
      await s.begin();
      await s.answer('Because of the peak.');
      expect(calls.filter((c) => c.task === 'defense-reply')).toHaveLength(1);
      expect(s.view().state.reply).toBeUndefined(); // still thinking
      await fire(s, 1500);
      expect(calls.filter((c) => c.task === 'defense-reply')).toHaveLength(2);
      expect(s.view().state.reply).toBeUndefined();
      await fire(s, 3000);
      expect(calls.filter((c) => c.task === 'defense-reply')).toHaveLength(3);
      expect(s.view().state.reply?.say).toEqual(['Good.']);
      expect(s.view().defense).toEqual({ mode: 'ai', replyFrom: 'ai' });
      expect(s.lines.some((l) => l.text === kitMessages.en['defense.fallback'])).toBe(false);
    });
    it('three failed tries: then the fallback line and the demo reply, counted as one failed turn', async () => {
      const { provider, calls } = scripted({ 'defense-questions': fourQuestions, 'defense-reply': () => undefined });
      const s = setup(provider, { retryDelaysMs: [1500, 3000] });
      await s.begin();
      await s.answer('Because of the peak.');
      await fire(s, 1500);
      await fire(s, 3000);
      expect(calls.filter((c) => c.task === 'defense-reply')).toHaveLength(3);
      expect(s.lines.at(-1)?.text).toBe(kitMessages.en['defense.fallback']);
      expect(s.view().defense).toEqual({ mode: 'mixed', replyFrom: 'demo' }); // one failed turn: not pinned
    });
    it('a switch to the offline demo during the wait ends it: no more tries, no fallback line', async () => {
      const { provider, calls } = scripted({ 'defense-questions': fourQuestions, 'defense-reply': () => undefined });
      const s = setup(provider, { retryDelaysMs: [1500, 3000] });
      await s.begin();
      await s.answer('Because of the peak.');
      s.handle.switchToDemo();
      await flush();
      expect(calls.filter((c) => c.task === 'defense-reply')).toHaveLength(1);
      expect(s.view().state.reply).toBeDefined();
      expect(s.lines.some((l) => l.text === kitMessages.en['defense.fallback'])).toBe(false);
    });
  });
  describe('pinning to demo after 2 consecutive failures (owner decision 2026-11-20)', () => {
    const next = async (s: ReturnType<typeof setup>) => {
      await s.finishLine();
      await s.finishLine();
      s.handle.dispatch({ type: 'next' });
      await flush();
    };
    it('one failure: that turn is demo, the next turn tries the AI again', async () => {
      let n = 0;
      const { provider, calls } = scripted({ 'defense-questions': fourQuestions, 'defense-reply': () => (++n === 1 ? undefined : { kind: 'acknowledgment', say: ['Good.'] }) });
      const s = setup(provider);
      await s.begin();
      await s.answer('Because of the peak.');
      expect(s.view().defense).toMatchObject({ replyFrom: 'demo' });
      await next(s);
      await s.answer('Because of the peak.');
      expect(calls.filter((c) => c.task === 'defense-reply')).toHaveLength(2);
      expect(s.view().defense).toEqual({ mode: 'mixed', replyFrom: 'ai' });
      expect(s.view().state.reply?.say).toEqual(['Good.']);
    });
    it('two failures in a row pin demo: the third turn sends nothing', async () => {
      const { provider, calls } = scripted({ 'defense-questions': fourQuestions, 'defense-reply': () => undefined });
      const s = setup(provider);
      await s.begin();
      for (let i = 0; i < 3; i++) {
        await s.answer('Because of the peak.');
        await next(s);
      }
      expect(calls.filter((c) => c.task === 'defense-reply')).toHaveLength(2);
      expect(s.view().defense).toMatchObject({ pinned: true });
    });
    it('a success resets the count: fail, succeed, fail still tries the AI on the fourth turn', async () => {
      let n = 0;
      const { provider, calls } = scripted({ 'defense-questions': fourQuestions, 'defense-reply': () => (++n % 2 === 1 ? undefined : { kind: 'acknowledgment', say: ['Good.'] }) });
      const s = setup(provider);
      await s.begin();
      for (let i = 0; i < 4; i++) {
        await s.answer('Because of the peak.');
        await next(s);
      }
      expect(calls.filter((c) => c.task === 'defense-reply')).toHaveLength(4);
    });
    it('failed questions count as the first failure: one more failed reply pins demo', async () => {
      const { provider, calls } = scripted({ 'defense-reply': () => undefined });
      const s = setup(provider);
      await s.begin();
      await s.finishLine();
      await s.finishLine();
      await s.answer('Because of the peak.');
      await next(s);
      await s.answer('Because of the peak.');
      expect(calls.map((c) => c.task)).toEqual(['defense-questions', 'defense-reply']);
    });
  });
  describe('switching to the offline demo during a long wait (Batch 3, owner decision 2026-11-30)', () => {
    /** A provider whose requests wait until the test answers them. */
    function held() {
      const calls: LLMRequest[] = [];
      const pending: ((r: LLMResult) => void)[] = [];
      const provider: LLMProvider = {
        id: 'proxy',
        isDemo: false,
        complete(req) {
          calls.push(req);
          return new Promise((resolve) => pending.push(resolve));
        },
      };
      const answerNext = async (value: unknown) => {
        pending.shift()?.({ ok: true, text: JSON.stringify(value) });
        await flush();
        await flush();
      };
      return { provider, calls, answerNext };
    }
    const fallback = kitMessages.en['defense.fallback'];
    it('while the questions are prepared: demo questions at once, labeled demo, no fallback line; the late AI answer is ignored and nothing more is sent', async () => {
      const h = held();
      const s = setup(h.provider);
      await s.begin();
      expect(s.view().state.phase).toBe('preparing');
      s.handle.switchToDemo();
      await flush();
      await flush();
      expect(s.view().state.phase).toBe('asking');
      const first = s.view().state.pack.questions[0].prompt.en;
      expect(first).not.toMatch(/^Why is part/);
      expect(s.view().defense).toEqual({ mode: 'demo', pinned: true });
      await h.answerNext(fourQuestions()); // the AI answers late
      expect(s.view().state.pack.questions[0].prompt.en).toBe(first);
      await s.answer('Because of the peak.');
      expect(s.view().state.phase).toBe('feedback');
      expect(h.calls.map((c) => c.task)).toEqual(['defense-questions']);
      expect(s.lines.some((l) => l.text === fallback)).toBe(false);
    });
    it('while a reply is awaited: the demo rules answer this turn and the rest; the label is mixed', async () => {
      const h = held();
      const s = setup(h.provider);
      await s.begin();
      await h.answerNext(fourQuestions());
      await s.answer('Because of the peak.');
      expect(s.view().state.phase).toBe('evaluating');
      s.handle.switchToDemo();
      await flush();
      await flush();
      expect(s.view().state.phase).toBe('feedback');
      expect(s.view().defense).toEqual({ mode: 'mixed', replyFrom: 'demo', pinned: true });
      expect(s.lines.some((l) => l.text === fallback)).toBe(false);
      await h.answerNext({ kind: 'acknowledgment', say: ['Too late.'] });
      expect(s.view().state.reply?.say).not.toContain('Too late.');
      expect(h.calls.map((c) => c.task)).toEqual(['defense-questions', 'defense-reply']);
    });
  });
  it('is demo, not mixed, when the very first request already fails: nothing came from the AI', async () => {
    const s = setup(scripted({}).provider);
    await s.begin();
    expect(s.view().defense).toEqual({ mode: 'demo' });
  });
  it('is mixed as soon as demo questions fill in for questions the guard dropped (Req 6.4)', async () => {
    const one = { questions: [fourQuestions().questions[2]] };
    const s = setup(scripted({ 'defense-questions': () => one, 'defense-reply': () => ({ kind: 'acknowledgment', say: ['Good.'] }) }).provider);
    await s.begin();
    expect(s.view().defense).toEqual({ mode: 'mixed' });
    await s.answer('Because of the peak.'); // the AI still answers: no fallback, still mixed
    expect(s.view().defense).toEqual({ mode: 'mixed', replyFrom: 'ai' });
    expect(s.lines.some((l) => l.text === kitMessages.en['defense.fallback'])).toBe(false);
  });
  it('names who wrote the summary on its own: the AI, or the demo rules after a fallback', async () => {
    const ai = setup(scripted({ 'defense-questions': fourQuestions, 'defense-reply': () => ({ kind: 'acknowledgment', say: ['Good.'] }), 'defense-summary': () => ({ strength: 'Clear.', review: [] }) }).provider);
    await ai.begin();
    await ai.answer('Because of the peak.');
    ai.handle.dispatch({ type: 'end' });
    await flush();
    expect(ai.view().defense).toEqual({ mode: 'ai', summaryFrom: 'ai' });
    const fell = setup(scripted({ 'defense-questions': fourQuestions, 'defense-reply': () => ({ kind: 'acknowledgment', say: ['Good.'] }) }).provider);
    await fell.begin();
    await fell.answer('Because of the peak.');
    fell.handle.dispatch({ type: 'end' });
    await flush();
    expect(fell.view().defense).toEqual({ mode: 'mixed', summaryFrom: 'demo' });
  });
  describe('streamed replies (task 23, Req 5)', () => {
    /** A provider whose reply stream the test drives: push chunks, then finish. */
    function streaming() {
      const calls: string[] = [];
      const ctl: { push: (s: string) => Promise<void>; finish: (r?: LLMResult) => Promise<void>; signal?: StopSignal } = {
        push: async () => {},
        finish: async () => {},
      };
      const provider: LLMProvider = {
        id: 'proxy',
        isDemo: false,
        async complete(req) {
          calls.push(`complete:${req.task}`);
          if (req.task === 'defense-questions') return { ok: true, text: JSON.stringify(fourQuestions()) };
          if (req.task === 'defense-reply') return { ok: true, text: JSON.stringify({ kind: 'acknowledgment', say: ['Whole reply.'] }) };
          return { ok: false, error: 'unavailable' };
        },
        stream(req, onChunk, signal) {
          calls.push(`stream:${req.task}`);
          return new Promise((resolve) => {
            let text = '';
            ctl.signal = signal;
            ctl.push = async (chunk) => {
              text += chunk;
              onChunk(chunk);
              await flush();
            };
            ctl.finish = async (r) => {
              resolve(r ?? { ok: true, text });
              await flush();
              await flush();
            };
          });
        },
      };
      return { provider, calls, ctl };
    }
    const head = (kind: string, quote?: string) => `{"kind":"${kind}"${quote ? `,"excerptId":"${excerpts[0].id}","quote":"${quote}"` : ''},"say":[`;
    const fallback = kitMessages.en['defense.fallback'];

    it('shows the verified quote with the first sentence, and speaks each sentence as it arrives, queued, never cutting the one playing', async () => {
      const f = streaming();
      const s = setup(f.provider);
      await s.begin();
      await s.answer('Because of the peak.');
      expect(s.view().state.phase).toBe('evaluating');
      await f.ctl.push(head('correction', quoteOf(0)));
      expect(s.view().state.phase).toBe('evaluating'); // the head alone shows nothing
      await f.ctl.push('"Your file says otherwise.",');
      expect(s.view().state).toMatchObject({ phase: 'feedback', replyStreaming: true, reply: { quote: quoteOf(0), say: ['Your file says otherwise.'] } });
      expect(s.lines.at(-1)?.text).toBe('Your file says otherwise.');
      const spoken = s.lines.length;
      await f.ctl.push('"Compare it with your answer."');
      expect(s.lines).toHaveLength(spoken); // still playing; the next one waits in the queue
      await s.finishLine();
      expect(s.lines.at(-1)?.text).toBe('Compare it with your answer.');
      await f.ctl.push(']}');
      await f.ctl.finish();
      expect(s.view().state.replyStreaming).toBeUndefined();
      expect(s.view().state.turns).toHaveLength(1);
      await s.finishLine();
      const said = s.view().transcript.map((t) => t.text);
      expect(said.filter((t) => t === 'Your file says otherwise.')).toHaveLength(1);
      expect(said.filter((t) => t === 'Compare it with your answer.')).toHaveLength(1);
      expect(f.calls).toEqual(['complete:defense-questions', 'stream:defense-reply']);
      expect(s.view().defense).toEqual({ mode: 'ai', replyFrom: 'ai' });
    });
    it("a correction whose quote isn't in the file says the local line and none of its sentences", async () => {
      const f = streaming();
      const s = setup(f.provider);
      await s.begin();
      await s.answer('A guess.');
      await f.ctl.push(`${head('correction', 'a sentence that is not in the file')}"Wrong."`);
      expect(s.view().state.reply?.kind).toBe('unsupported');
      expect(s.lines.at(-1)?.text).toBe(kitMessages.en['defense.cantPoint']);
      expect(s.lines.some((l) => l.text === 'Wrong.')).toBe(false);
      expect(f.ctl.signal?.aborted).toBe(true);
    });
    it('no first sentence within 8 s: the fallback line, then the demo reply for the same turn; the stream is stopped', async () => {
      const f = streaming();
      const s = setup(f.provider);
      await s.begin();
      await s.answer('It seemed like a good idea.');
      const timer = s.timers.find((t) => t.ms === 8000);
      expect(timer).toBeDefined();
      const mark = vi.spyOn(performance, 'mark');
      timer!.fn();
      await flush();
      await flush();
      expect(s.lines.at(-1)?.text).toBe(fallback);
      expect(f.ctl.signal?.aborted).toBe(true);
      await s.finishLine();
      expect(s.lines.at(-1)?.text).toBe(s.view().state.reply?.say[0]); // the demo's reply
      await f.ctl.push(`${head('acknowledgment')}"Too late."`);
      expect(s.lines.some((l) => l.text === 'Too late.')).toBe(false);
      expect(mark.mock.calls.map(([n]) => n)).not.toContain('ghost-defense:first-byte'); // a late chunk is not measured
      mark.mockRestore();
      expect(s.view().defense).toEqual({ mode: 'mixed', replyFrom: 'demo' });
      expect(f.calls).not.toContain('complete:defense-reply');
    });
    it('the 8 s timer is cancelled once the first sentence is shown', async () => {
      const f = streaming();
      const s = setup(f.provider);
      await s.begin();
      await s.answer('Because of the peak.');
      await f.ctl.push(`${head('acknowledgment')}"Good."`);
      expect(s.timers.find((t) => t.ms === 8000)?.cancelled).toBe(true);
    });
    it('a stream cut after a sentence keeps it and the turn, says the fallback line, and counts one failure', async () => {
      const f = streaming();
      const s = setup(f.provider);
      await s.begin();
      await s.answer('Because of the peak.');
      await f.ctl.push(`${head('acknowledgment')}"That matches your file.",`);
      await f.ctl.finish({ ok: false, error: 'unavailable' });
      expect(s.view().state).toMatchObject({ phase: 'feedback', reply: { say: ['That matches your file.'] } });
      expect(s.view().state.replyStreaming).toBeUndefined();
      expect(s.view().state.turns).toHaveLength(1);
      await s.finishLine();
      expect(s.lines.at(-1)?.text).toBe(fallback);
      await s.finishLine();
      s.handle.dispatch({ type: 'next' });
      await flush();
      await s.answer('Because of the peak.');
      // A cut counts as one failure: the next turn streams again. Its sentences came from the AI.
      expect(f.calls.filter((c) => c.startsWith('stream:'))).toHaveLength(2);
    });
    it('a cut counts once: a 429 on the next turn makes two failures in a row and pins demo', async () => {
      const f = streaming();
      const s = setup(f.provider);
      await s.begin();
      await s.answer('Because of the peak.');
      await f.ctl.push(`${head('acknowledgment')}"That matches your file.",`);
      await f.ctl.finish({ ok: false, error: 'unavailable' });
      for (let i = 0; i < 2; i++) {
        await s.finishLine();
        await s.finishLine();
        s.handle.dispatch({ type: 'next' });
        await flush();
        await s.answer('Because of the peak.');
        if (i === 0) await f.ctl.finish({ ok: false, error: 'rate-limited' });
      }
      expect(f.calls.filter((c) => c.startsWith('stream:'))).toHaveLength(2);
    });
    it('a stream that fails before any sentence with unavailable tries the whole reply instead (non-streaming fallback)', async () => {
      const f = streaming();
      const s = setup(f.provider);
      await s.begin();
      await s.answer('Because of the peak.');
      await f.ctl.finish({ ok: false, error: 'unavailable' });
      expect(f.calls).toContain('complete:defense-reply');
      expect(s.view().state.reply?.say).toEqual(['Whole reply.']);
      expect(s.view().defense).toEqual({ mode: 'ai', replyFrom: 'ai' });
      expect(s.lines.some((l) => l.text === fallback)).toBe(false);
    });
    it('a 429 before any sentence goes straight to the demo rules, without a second request', async () => {
      const f = streaming();
      const s = setup(f.provider);
      await s.begin();
      await s.answer('Because of the peak.');
      await f.ctl.finish({ ok: false, error: 'rate-limited' });
      expect(f.calls).not.toContain('complete:defense-reply');
      expect(s.lines.at(-1)?.text).toBe(fallback);
    });
    it('a first sentence in the wrong language, or a head the guard rejects, is never shown: demo answers', async () => {
      for (const chunk of [`${head('acknowledgment')}"Tu archivo dice que la respuesta no es la que esperaba en este caso."`, '{"kind":"praise","say":["Great."']) {
        const f = streaming();
        const s = setup(f.provider);
        await s.begin();
        await s.answer('Because of the peak.');
        await f.ctl.push(chunk);
        await flush();
        expect(s.lines.some((l) => l.text.startsWith('Tu archivo') || l.text === 'Great.')).toBe(false);
        expect(s.lines.some((l) => l.text === fallback)).toBe(true);
        expect(f.ctl.signal?.aborted).toBe(true);
      }
    });
    it('a later sentence in the wrong language, or a whole reply the final guard rejects, cuts the stream after what was said', async () => {
      const tooLong = Array(40).fill('why').join(' ');
      for (const rest of [',"Tu archivo dice que la respuesta no es la que esperaba en este caso."]}', `],"followUp":"${tooLong}?"}`]) {
        const f = streaming();
        const s = setup(f.provider);
        await s.begin();
        await s.answer('Because of the peak.');
        await f.ctl.push(`${head('follow-up')}"That is a start."`);
        await f.ctl.push(rest); // valid JSON in both cases: only the checks can cut it
        await f.ctl.finish();
        expect(s.view().state.reply?.say).toEqual(['That is a start.']);
        expect(s.view().state.turns).toHaveLength(1);
        await s.finishLine();
        expect(s.lines.at(-1)?.text).toBe(fallback);
      }
    });
    it('counts the streamed sentences that have started playing, so the app can show each when it is spoken (owner decision 2026-11-20)', async () => {
      const f = streaming();
      const s = setup(f.provider);
      await s.begin();
      await s.answer('Because of the peak.');
      await f.ctl.push(`${head('acknowledgment')}"One.","Two.",`);
      expect(s.view().state.reply?.say).toEqual(['One.', 'Two.']);
      expect(s.view().replyPlayed).toBe(1); // "Two." waits behind "One."
      await f.ctl.push('"Three."]}');
      await f.ctl.finish();
      expect(s.view().replyPlayed).toBe(1);
      await s.finishLine();
      expect(s.view().replyPlayed).toBe(2);
      await s.finishLine();
      expect(s.view().replyPlayed).toBe(3);
      s.handle.dispatch({ type: 'next' });
      await flush();
      expect(s.view().replyPlayed).toBeUndefined(); // the next question has no reply yet
    });
    it('a reply that was not streamed has no count: it shows whole', async () => {
      const s = setup(createDemoProvider());
      await s.begin();
      await s.finishLine();
      await s.answer('It seemed like a good idea.');
      expect(s.view().replyPlayed).toBeUndefined();
    });
    it('records latency marks: requested, first byte, first sentence shown, first sentence played', async () => {
      const mark = vi.spyOn(performance, 'mark');
      const f = streaming();
      const s = setup(f.provider);
      await s.begin();
      await s.answer('Because of the peak.');
      await f.ctl.push(head('acknowledgment'));
      await f.ctl.push('"Good."');
      const names = mark.mock.calls.map(([n]) => n);
      expect(names).toEqual(['ghost-defense:reply-requested', 'ghost-defense:first-byte', 'ghost-defense:first-sentence', 'ghost-defense:first-sentence-played']);
      mark.mockRestore();
    });
    it('switching to the offline demo before the first sentence stops the stream; the demo rules answer, with no other request (Batch 3)', async () => {
      const f = streaming();
      const s = setup(f.provider);
      await s.begin();
      await s.answer('Because of the peak.');
      await f.ctl.push(head('acknowledgment'));
      s.handle.switchToDemo();
      await flush();
      await flush();
      expect(f.ctl.signal?.aborted).toBe(true);
      expect(s.view().state.phase).toBe('feedback');
      expect(s.view().defense).toEqual({ mode: 'mixed', replyFrom: 'demo', pinned: true });
      expect(s.lines.some((l) => l.text === fallback)).toBe(false);
      await f.ctl.push('"Late."]}');
      expect(s.view().state.reply?.say).not.toContain('Late.');
      expect(f.calls).toEqual(['complete:defense-questions', 'stream:defense-reply']);
    });
  });
});
