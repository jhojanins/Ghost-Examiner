import type { Locale } from '../i18n/i18n';

import type { DefenseQuestionsInput, DefenseReplyInput, DefenseSummaryInput } from './defense/types';

/** The fixed tasks (spec ghost-defense-live Req 9.1); nothing else can be asked of a provider. */
export type LLMTask = 'evaluate-answer' | 'defense-questions' | 'defense-reply' | 'defense-summary';

/** Input for `evaluate-answer`, already resolved to the request's locale. */
export interface EvaluateInput {
  question: string;
  keyPoints: { label: string; cues: string[] }[];
  answer: string;
}

interface RequestBase {
  locale: Locale;
  maxOutputTokens: number;
  /** The defense tasks for a job interview: the "file" is the role and the candidate's notes. */
  kind?: 'interview';
}
/** One request per task, each with its own input shape. */
export type LLMRequest =
  | (RequestBase & { task: 'evaluate-answer'; input: EvaluateInput })
  | (RequestBase & { task: 'defense-questions'; input: DefenseQuestionsInput })
  | (RequestBase & { task: 'defense-reply'; input: DefenseReplyInput })
  | (RequestBase & { task: 'defense-summary'; input: DefenseSummaryInput });

export type LLMResult = { ok: true; text: string } | { ok: false; error: 'rate-limited' | 'unavailable' | 'bad-output' | 'too-large' };

/** The part of a DOM `AbortSignal` a provider listens to; core has no DOM lib, so it is spelled out. */
export interface StopSignal {
  readonly aborted: boolean;
  addEventListener(type: 'abort', listener: () => void): void;
}

/** All LLM access goes through this interface (Req 8.1). */
export interface LLMProvider {
  readonly id: 'demo' | 'proxy' | 'gemini' | 'groq';
  readonly isDemo: boolean;
  complete(req: LLMRequest): Promise<LLMResult>;
  /**
   * Optional streaming (ghost-defense-live Req 9.5): calls `onChunk` with each piece of text as it
   * arrives, then resolves with the whole text. A stream cut midway resolves with an error after
   * the pieces already delivered. Providers without it (the demo provider) are used whole.
   * Aborting `signal` stops the request and resolves `unavailable`.
   */
  stream?(req: LLMRequest, onChunk: (chunk: string) => void, signal?: StopSignal): Promise<LLMResult>;
}
