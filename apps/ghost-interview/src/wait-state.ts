import type { SessionState } from '@ghost-examiner/core';

/**
 * How long a request runs before the app offers the offline demo (Batch 3). It is not a limit: the
 * user can keep waiting, and nothing switches by itself.
 */
export const LONG_WAIT_MS = 15_000;

/** The calm status line while the ghost waits for a request, or `undefined` when nothing is awaited. */
export function waitLine(phase: SessionState['phase']): 'wait.reading' | 'wait.thinking' | undefined {
  if (phase === 'preparing') return 'wait.reading';
  if (phase === 'evaluating') return 'wait.thinking';
  return undefined;
}
