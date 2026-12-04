import { describe, expect, it } from 'vitest';
import { LONG_WAIT_MS, waitLine } from './wait-state';

describe('waitLine (Batch 3)', () => {
  it('says the file is being read while the questions are prepared, and that the ghost thinks while a reply is awaited', () => {
    expect(waitLine('preparing')).toBe('wait.reading');
    expect(waitLine('evaluating')).toBe('wait.thinking');
  });
  it('says nothing when no request is awaited', () => {
    for (const phase of ['intro', 'privacy', 'asking', 'answering', 'confirming', 'feedback', 'summary'] as const) expect(waitLine(phase)).toBeUndefined();
  });
  it('offers the offline demo after 15 s, never sooner', () => {
    expect(LONG_WAIT_MS).toBe(15_000);
  });
});
