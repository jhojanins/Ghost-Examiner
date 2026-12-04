import { buildDefensePrompt, defenseSchema, makeTag, parseDefenseRequest, type DefenseRequest } from '@ghost-examiner/core';

/**
 * The LLM proxy behind `/api/llm` (ghost-defense-live design §5, Req 11), as a pure handler: every
 * side effect comes in through `deps`, so tests run it with a fake request, a fake upstream and a
 * fake clock. `netlify/edge-functions/llm.ts` wires in the real ones.
 *
 * Checks, in order, each with its own status: POST (405), same-origin from this site or one of
 * its deploys (403), JSON content type (415), body size (413), shape and caps per task (400 or
 * 413), the kill switch (503 `disabled`) and the daily cap (429), both in Netlify Blobs. Then it
 * builds the prompt from the core templates and calls Gemini with the server key. When Gemini
 * still fails after its one retry, Groq (OpenAI-compatible, optional `GROQ_API_KEY`) gets one
 * call, counted against the daily cap like any upstream request; then the client's demo rules.
 * A good answer names its provider in the `x-llm-provider` header (not in the body, which the
 * client's strict guard reads). Upstream bodies are never forwarded; logs hold only the task, the
 * status, the latency and the provider.
 */
/**
 * The Blobs store `llm-control` (design §2.3): `kill` ("on" stops the proxy), `cap` (requests per
 * UTC day, 300 when missing or invalid) and `count-YYYY-MM-DD` (a number). No user content, ever.
 */
export interface ControlStore {
  get(key: string): Promise<string | null>;
  getWithMetadata(key: string): Promise<{ data: string; etag?: string } | null>;
  set(key: string, value: string, options: { onlyIfNew: true } | { onlyIfMatch: string }): Promise<{ modified: boolean }>;
}

export interface LlmDeps {
  env: (name: string) => string | undefined;
  /** The Netlify site (`context.site`). */
  site: { name?: string; url?: string };
  fetch: typeof fetch;
  randomBytes: (n: number) => Uint8Array;
  now: () => number;
  log: (line: string) => void;
  control: ControlStore;
  /** Wait before the one retry, in ms. Defaults to 1.5 s. */
  retryDelayMs?: number;
  /** Upstream timeout in ms. Below the client's 20 s, so the client gets our answer first. */
  timeoutMs?: number;
}

const BODY_MAX_BYTES = 24 * 1024;
const UPSTREAM_MAX_BYTES = 256 * 1024;
const TEXT_MAX_CHARS = 16_000;
const TIMEOUT_MS = 18_000;
const MODEL_ID = /^[a-z0-9][a-z0-9.-]{0,63}$/;
const RETRY_DELAY_MS = 1500;
const RETRY_STATUSES = new Set([429, 500, 503]); // passing failures; other 4xx would fail again
const DEFAULT_MODEL = 'gemini-3.5-flash-lite'; // when GEMINI_MODEL is not set (docs/DEPLOY.md)
const GEMINI = 'https://generativelanguage.googleapis.com/v1beta/models';
const GROQ = 'https://api.groq.com/openai/v1/chat/completions';
const DEFAULT_GROQ_MODEL = 'openai/gpt-oss-120b'; // when GROQ_MODEL is not set
const GROQ_MODEL_ID = /^[a-z0-9][a-z0-9./_-]{0,99}$/i;
const GROQ_REASONING_TOKENS = 1024; // room for the low-effort reasoning on top of the answer's own cap
const DEFAULT_CAP = 300; // owner decision 3
const WHOLE = /^\d+$/;

type ErrorCode = 'method' | 'forbidden' | 'media-type' | 'too-large' | 'bad-request' | 'disabled' | 'rate-limited' | 'bad-output'; // unavailable has its own helper, with a reason
const fail = (status: number, error: ErrorCode, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify({ error }), { status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store', ...headers } });
/**
 * `unavailable` with a fixed reason code, so the owner can tell a missing key from a store or
 * upstream failure from outside. Only these three words: never a value, a secret or upstream text.
 */
type Why = 'config' | 'store' | 'upstream';
type Provider = 'gemini' | 'groq';
/** What the log line records: the task, Gemini's HTTP status (0: no answer), Groq's (`gup`), and the last provider called. */
type Seen = { task: string | null; up?: number; gup?: number; prov?: Provider };
const unavailable = (status: number, why: Why) =>
  new Response(JSON.stringify({ error: 'unavailable', why }), { status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' } });

/** Same origin as the request, and that host is this site, its subdomain or one of its deploys. */
function allowedOrigin(req: Request, site: LlmDeps['site']): boolean {
  const origin = req.headers.get('origin');
  if (!origin || origin !== new URL(req.url).origin) return false;
  const { protocol, hostname } = new URL(origin);
  if (protocol !== 'https:') return false;
  if (site.url && hostname === new URL(site.url).hostname) return true;
  if (!site.name || !/^[a-z0-9-]+$/.test(site.name)) return false;
  return hostname === `${site.name}.netlify.app` || new RegExp(`^[a-z0-9-]+--${site.name}\\.netlify\\.app$`).test(hostname);
}

/** Reads a body up to `max` bytes; undefined when it is larger. */
async function readCapped(body: ReadableStream<Uint8Array> | null, max: number): Promise<string | undefined> {
  if (!body) return '';
  const reader = body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > max) {
      await reader.cancel();
      return undefined;
    }
    chunks.push(value);
  }
  const all = new Uint8Array(size);
  let at = 0;
  for (const c of chunks) {
    all.set(c, at);
    at += c.byteLength;
  }
  return new TextDecoder().decode(all);
}

/** The model's text: the non-thought text parts of the first candidate, when it stopped normally. */
function modelText(raw: string): string | undefined {
  let data: unknown;
  try {
    data = JSON.parse(raw);
  } catch {
    return undefined;
  }
  const candidate = (data as { candidates?: { finishReason?: string; content?: { parts?: { text?: unknown; thought?: boolean }[] } }[] }).candidates?.[0];
  if (candidate?.finishReason !== 'STOP') return undefined;
  const text = (candidate.content?.parts ?? [])
    .filter((p) => !p.thought && typeof p.text === 'string')
    .map((p) => p.text as string)
    .join('');
  return text === '' || text.length > TEXT_MAX_CHARS ? undefined : text;
}

/** The request body Gemini gets: the core prompt, the per-task output cap and the JSON schema. No tools. */
function geminiBody(req: DefenseRequest, deps: LlmDeps): string {
  const prompt = buildDefensePrompt(req, makeTag(deps.randomBytes(4)));
  return JSON.stringify({
    systemInstruction: { parts: [{ text: prompt.system }] },
    contents: [{ role: 'user', parts: [{ text: prompt.user }] }],
    generationConfig: { maxOutputTokens: req.maxOutputTokens, responseMimeType: 'application/json', responseJsonSchema: defenseSchema(req) },
  });
}

const textHeaders = (provider: Provider) => ({ 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store', 'x-llm-provider': provider });

/**
 * One upstream call with one retry (owner decision 2026-11-20): after 429, 500, 503 or a network
 * error, wait `retryDelayMs` and call again, once. A timeout or a client that went away is not
 * retried; both calls share the request's one timeout, which stays under the client's 20 s.
 */
async function fetchOnceMore(url: string, body: string, key: string, deps: LlmDeps, signal: AbortSignal): Promise<Response> {
  const attempt = () => deps.fetch(url, { method: 'POST', headers: { 'content-type': 'application/json', 'x-goog-api-key': key }, body, signal });
  try {
    const first = await attempt();
    if (!RETRY_STATUSES.has(first.status)) return first;
    await first.body?.cancel().catch(() => {});
  } catch (e) {
    if (signal.aborted) throw e;
  }
  await new Promise<void>((resolve) => {
    const t = setTimeout(resolve, deps.retryDelayMs ?? RETRY_DELAY_MS);
    signal.addEventListener('abort', () => (clearTimeout(t), resolve()), { once: true });
  });
  return attempt(); // aborted already if the timeout fired during the wait
}

async function callGemini(req: DefenseRequest, deps: LlmDeps, clientSignal: AbortSignal, seen: Seen): Promise<Response> {
  const key = deps.env('GEMINI_API_KEY');
  const model = deps.env('GEMINI_MODEL') || DEFAULT_MODEL;
  if (!key || !MODEL_ID.test(model)) return unavailable(503, 'config');
  seen.prov = 'gemini';
  const timeout = new AbortController();
  const timer = setTimeout(() => timeout.abort(), deps.timeoutMs ?? TIMEOUT_MS);
  const signal = AbortSignal.any([timeout.signal, clientSignal]); // a client that goes away stops the call
  try {
    const upstream = await fetchOnceMore(`${GEMINI}/${model}:generateContent`, geminiBody(req, deps), key, deps, signal);
    seen.up = upstream.status;
    if (upstream.status === 429) return fail(429, 'rate-limited');
    if (!upstream.ok) return unavailable(502, 'upstream');
    const raw = await readCapped(upstream.body, UPSTREAM_MAX_BYTES);
    const text = raw === undefined ? undefined : modelText(raw);
    if (text === undefined) return fail(502, 'bad-output');
    return new Response(text, { status: 200, headers: textHeaders('gemini') });
  } catch {
    seen.up ??= 0;
    return unavailable(timeout.signal.aborted ? 504 : 502, 'upstream');
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Text deltas from Gemini's SSE stream: each `data:` line is a GenerateContentResponse; thought
 * parts are left out. Ends at the first event whose `finishReason` isn't STOP (blocked or cut),
 * at a line that isn't JSON, or at the end of the stream.
 */
async function* deltas(body: ReadableStream<Uint8Array>): AsyncGenerator<string> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) return;
      buffer += decoder.decode(value, { stream: true }); // a character split across chunks stays whole
      const lines = buffer.split(/\r?\n/);
      buffer = lines.pop() ?? '';
      for (const line of lines) {
        if (!line.startsWith('data:')) continue;
        let event: { candidates?: { finishReason?: string; content?: { parts?: { text?: unknown; thought?: boolean }[] } }[] };
        try {
          event = JSON.parse(line.slice(5));
        } catch {
          return;
        }
        const candidate = event.candidates?.[0];
        const text = (candidate?.content?.parts ?? []).filter((p) => !p.thought && typeof p.text === 'string').map((p) => p.text as string).join('');
        if (text) yield text;
        if (candidate?.finishReason) return; // STOP ends it normally; anything else ends it early
      }
    }
  } finally {
    reader.releaseLock();
    await body.cancel().catch(() => {});
  }
}

/**
 * `/api/llm/stream` (design §5, Req 5.1): the reply's text as a plain-text stream. It waits for the
 * first text delta before answering, so failures before it keep their status codes and the
 * timeout covers the time to the first byte. Afterwards a problem only ends the stream early,
 * which the client reads as a cut (Req 10.5). Total text is capped at 16,000 characters.
 */
async function streamGemini(req: DefenseRequest, deps: LlmDeps, clientSignal: AbortSignal, seen: Seen): Promise<Response> {
  const key = deps.env('GEMINI_API_KEY');
  const model = deps.env('GEMINI_MODEL') || DEFAULT_MODEL;
  if (!key || !MODEL_ID.test(model)) return unavailable(503, 'config');
  const timeout = new AbortController();
  const timer = setTimeout(() => timeout.abort(), deps.timeoutMs ?? TIMEOUT_MS);
  seen.prov = 'gemini';
  const upstreamAbort = new AbortController();
  const signal = AbortSignal.any([timeout.signal, clientSignal, upstreamAbort.signal]);
  let source: AsyncGenerator<string>;
  let first: IteratorResult<string>;
  try {
    // Retried only here, before the first byte: once text flows, a failure is a cut.
    const upstream = await fetchOnceMore(`${GEMINI}/${model}:streamGenerateContent?alt=sse`, geminiBody(req, deps), key, deps, signal);
    seen.up = upstream.status;
    if (upstream.status === 429) return fail(429, 'rate-limited');
    if (!upstream.ok || !upstream.body) return unavailable(502, 'upstream');
    source = deltas(upstream.body);
    first = await source.next();
    if (first.done) return fail(502, 'bad-output');
  } catch {
    seen.up ??= 0;
    return unavailable(timeout.signal.aborted ? 504 : 502, 'upstream');
  } finally {
    clearTimeout(timer);
  }
  const encoder = new TextEncoder();
  let sent = 0;
  const stop = () => {
    upstreamAbort.abort();
    void source.return(undefined);
  };
  return new Response(
    new ReadableStream<Uint8Array>({
      start(controller) {
        const head = first.value.slice(0, TEXT_MAX_CHARS);
        sent = head.length;
        controller.enqueue(encoder.encode(head));
      },
      async pull(controller) {
        try {
          const next = await source.next();
          if (next.done || sent + next.value.length > TEXT_MAX_CHARS) {
            stop();
            controller.close();
            return;
          }
          sent += next.value.length;
          controller.enqueue(encoder.encode(next.value));
        } catch {
          stop();
          controller.close(); // a cut: the client falls back for the rest of the turn
        }
      },
      cancel: stop, // the client went away: stop the upstream call
    }),
    { status: 200, headers: textHeaders('gemini') },
  );
}

/**
 * The answer in a Groq (OpenAI-compatible) reply: only `message.content` of the first choice, when
 * it stopped normally; any `reasoning` field is ignored. Anything around the JSON object (a think
 * block, a code fence, a sentence) is cut, and what is left must parse as a JSON object.
 */
function groqText(raw: string): string | undefined {
  let data: unknown;
  try {
    data = JSON.parse(raw);
  } catch {
    return undefined;
  }
  const choice = (data as { choices?: { finish_reason?: string; message?: { content?: unknown } }[] }).choices?.[0];
  const content = choice?.finish_reason === 'stop' ? choice.message?.content : undefined;
  if (typeof content !== 'string') return undefined;
  const plain = content.replace(/<think>[\s\S]*?<\/think>/g, '');
  const text = plain.slice(plain.indexOf('{'), plain.lastIndexOf('}') + 1);
  if (text === '' || text.length > TEXT_MAX_CHARS) return undefined;
  try {
    const value: unknown = JSON.parse(text);
    return typeof value === 'object' && value !== null && !Array.isArray(value) ? text : undefined;
  } catch {
    return undefined;
  }
}

/** Groq's key and model, or undefined when there is no key (Groq is skipped silently) or the model name is odd. */
function groqConfig(deps: LlmDeps): { key: string; model: string } | undefined {
  const key = deps.env('GROQ_API_KEY');
  const model = deps.env('GROQ_MODEL') || DEFAULT_GROQ_MODEL;
  return key && GROQ_MODEL_ID.test(model) ? { key, model } : undefined;
}

/** One Groq call, not retried, within what is left of the request's timeout. A stream gets the whole answer as one chunk. */
async function callGroq(req: DefenseRequest, cfg: { key: string; model: string }, deps: LlmDeps, clientSignal: AbortSignal, seen: Seen, ms: number): Promise<Response> {
  seen.prov = 'groq';
  const timeout = new AbortController();
  const timer = setTimeout(() => timeout.abort(), ms);
  const signal = AbortSignal.any([timeout.signal, clientSignal]);
  const prompt = buildDefensePrompt(req, makeTag(deps.randomBytes(4)));
  const body = JSON.stringify({
    model: cfg.model,
    messages: [
      { role: 'system', content: prompt.system },
      { role: 'user', content: prompt.user },
    ],
    reasoning_effort: 'low',
    max_completion_tokens: req.maxOutputTokens + GROQ_REASONING_TOKENS,
    stream: false,
  });
  try {
    const upstream = await deps.fetch(GROQ, { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${cfg.key}` }, body, signal });
    seen.gup = upstream.status;
    if (!upstream.ok) {
      await upstream.body?.cancel().catch(() => {});
      return upstream.status === 429 ? fail(429, 'rate-limited') : unavailable(502, 'upstream');
    }
    const raw = await readCapped(upstream.body, UPSTREAM_MAX_BYTES);
    const text = raw === undefined ? undefined : groqText(raw);
    if (text === undefined) return fail(502, 'bad-output');
    return new Response(text, { status: 200, headers: textHeaders('groq') });
  } catch {
    seen.gup ??= 0;
    return unavailable(timeout.signal.aborted ? 504 : 502, 'upstream');
  } finally {
    clearTimeout(timer);
  }
}

/**
 * The kill switch, then the daily cap. A request under the cap is counted with a conditional
 * write; on an ETag conflict it re-reads and tries once more, and on a second conflict it goes
 * through, so the count is approximate under bursts. Gemini's own daily quota is a second cap.
 */
async function admit(store: ControlStore, now: number): Promise<'ok' | 'disabled' | 'capped'> {
  const [kill, capText] = await Promise.all([store.get('kill'), store.get('cap')]);
  if (kill?.trim().toLowerCase() === 'on') return 'disabled';
  const cap = WHOLE.test(capText?.trim() ?? '') ? Number(capText?.trim()) : DEFAULT_CAP;
  const key = `count-${new Date(now).toISOString().slice(0, 10)}`;
  for (let attempt = 0; attempt < 2; attempt++) {
    const current = await store.getWithMetadata(key);
    const count = current && WHOLE.test(current.data) ? Number(current.data) : 0;
    if (count >= cap) return 'capped';
    const next = String(count + 1);
    const write = current?.etag ? await store.set(key, next, { onlyIfMatch: current.etag }) : await store.set(key, next, { onlyIfNew: true });
    if (write.modified) return 'ok';
  }
  return 'ok';
}

async function route(req: Request, deps: LlmDeps, seen: Seen, started: number): Promise<Response> {
  if (req.method !== 'POST') return fail(405, 'method', { allow: 'POST' });
  const streaming = new URL(req.url).pathname.endsWith('/stream');
  if (!allowedOrigin(req, deps.site)) return fail(403, 'forbidden');
  if (!/^application\/json(\s*;|$)/i.test(req.headers.get('content-type') ?? '')) return fail(415, 'media-type');
  if (Number(req.headers.get('content-length') ?? 0) > BODY_MAX_BYTES) return fail(413, 'too-large');
  const raw = await readCapped(req.body, BODY_MAX_BYTES);
  if (raw === undefined) return fail(413, 'too-large');
  let body: unknown;
  try {
    body = JSON.parse(raw);
  } catch {
    return fail(400, 'bad-request');
  }
  const parsed = parseDefenseRequest(body);
  if (!parsed.ok) return parsed.reason === 'too-large' ? fail(413, 'too-large') : fail(400, 'bad-request');
  seen.task = parsed.value.task;
  if (streaming && parsed.value.task !== 'defense-reply') return fail(400, 'bad-request'); // only replies are spoken as they arrive
  let gate: Awaited<ReturnType<typeof admit>>;
  try {
    gate = await admit(deps.control, started);
  } catch {
    return unavailable(503, 'store'); // fail closed: without the store, no kill switch and no cap
  }
  if (gate === 'disabled') return fail(503, 'disabled');
  if (gate === 'capped') return fail(429, 'rate-limited');
  const first = streaming ? await streamGemini(parsed.value, deps, req.signal, seen) : await callGemini(parsed.value, deps, req.signal, seen);
  const groq = groqConfig(deps);
  if (first.ok || !groq || req.signal.aborted) return first;
  const left = started + (deps.timeoutMs ?? TIMEOUT_MS) - deps.now(); // Groq shares the request's one timeout
  if (left <= 0) return first;
  // One more upstream request: it passes the kill switch and the daily cap again, and is counted.
  try {
    if ((await admit(deps.control, started)) !== 'ok') return first;
  } catch {
    return first;
  }
  const second = await callGroq(parsed.value, groq, deps, req.signal, seen, left);
  return second.ok ? second : first; // both failed: Gemini's answer, as before Groq existed
}

export async function handleLlm(req: Request, deps: LlmDeps): Promise<Response> {
  const started = deps.now();
  const seen: Seen = { task: null };
  const res = await route(req, deps, seen, started);
  // Only the task, the status, the latency, the upstream numeric statuses and the provider: never a body, a key or a header (Req 11.5, 12.2).
  deps.log(
    JSON.stringify({
      task: seen.task,
      status: res.status,
      ms: deps.now() - started,
      ...(seen.up !== undefined && { up: seen.up }),
      ...(seen.gup !== undefined && { gup: seen.gup }),
      ...(seen.prov && { prov: seen.prov }),
    }),
  );
  return res;
}
