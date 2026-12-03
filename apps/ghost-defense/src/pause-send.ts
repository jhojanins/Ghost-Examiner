/** Send after a pause (owner decision 2026-12-03, ghost-defense-live Req 7.1), Voice conversation only. */

/** The pause choices: 2, 3, 4 (default), 6 or 10 s, or Off (`null`). */
export const PAUSE_CHOICES = [2000, 3000, 4000, 6000, 10000, null] as const;
export type PauseMs = (typeof PAUSE_CHOICES)[number];
export const DEFAULT_PAUSE_MS: PauseMs = 4000;
/** The visible countdown after the pause: "Sending in 3…", then 2, then 1. */
export const COUNTDOWN_MS = 3000;
/** Fewer words than this are never sent by a pause. */
const MIN_WORDS = 2;

export interface PauseInput {
  now: number;
  /** The microphone is open for this answer. */
  listening: boolean;
  /** What the recognizer has heard so far (final and interim). */
  text: string;
  /** When the last recognition result arrived, or when listening started if none has. */
  lastSpeechAt: number;
  pauseMs: PauseMs;
  /** When the user pressed Cancel; it holds until newer speech. */
  cancelledAt?: number;
}

export type PauseStep =
  | { step: 'off' } // nothing will be sent by itself
  | { step: 'waiting' } // speaking, or within the pause
  | { step: 'patient' } // nothing heard for a pause: only "Take your time", never a send or a timeout
  | { step: 'counting'; seconds: number }
  | { step: 'send' }; // do what Send does

export const wordCount = (text: string) => text.split(/\s+/).filter(Boolean).length;

/**
 * Pure: what the pause send shows at `now`. The pause starts again at every new result (the caller
 * passes its time); Cancel holds until newer speech; under 2 words it never counts down.
 */
export function pauseSend(p: PauseInput): PauseStep {
  if (!p.listening || p.pauseMs === null) return { step: 'off' };
  if (p.cancelledAt !== undefined && p.cancelledAt >= p.lastSpeechAt) return { step: 'off' };
  const quiet = p.now - p.lastSpeechAt;
  const words = wordCount(p.text);
  if (words === 0) return quiet >= p.pauseMs ? { step: 'patient' } : { step: 'waiting' };
  if (words < MIN_WORDS || quiet < p.pauseMs) return { step: 'waiting' };
  const left = p.pauseMs + COUNTDOWN_MS - quiet;
  return left > 0 ? { step: 'counting', seconds: Math.ceil(left / 1000) } : { step: 'send' };
}
