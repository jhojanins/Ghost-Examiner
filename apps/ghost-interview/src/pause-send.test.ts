import { describe, expect, it } from 'vitest';
import { COUNTDOWN_MS, PAUSE_CHOICES, pauseSend, wordCount, type PauseInput } from './pause-send';

/** Listening since t=0; the last result came at `lastSpeechAt`; the default 4 s pause. */
const at = (now: number, patch: Partial<PauseInput> = {}): ReturnType<typeof pauseSend> =>
  pauseSend({ now, listening: true, text: 'the tank heats', lastSpeechAt: 1000, pauseMs: 4000, ...patch });

describe('pauseSend: send after a pause in Voice conversation (owner decision, Req 7.1)', () => {
  it('waits for the whole pause with no new speech, then counts down from 3, then sends', () => {
    expect(at(1000)).toEqual({ step: 'waiting' });
    expect(at(4999)).toEqual({ step: 'waiting' });
    expect(at(5000)).toEqual({ step: 'counting', seconds: 3 });
    expect(at(6001)).toEqual({ step: 'counting', seconds: 2 });
    expect(at(7999)).toEqual({ step: 'counting', seconds: 1 });
    expect(at(5000 + COUNTDOWN_MS)).toEqual({ step: 'send' });
    expect(COUNTDOWN_MS).toBe(3000);
  });

  it('new speech starts the pause again (the caller passes the newer result time)', () => {
    expect(at(6500, { lastSpeechAt: 6000 })).toEqual({ step: 'waiting' });
    expect(at(10000, { lastSpeechAt: 6000 })).toEqual({ step: 'counting', seconds: 3 });
  });

  it('follows the chosen pause: 2 s and 10 s', () => {
    expect(at(3000, { pauseMs: 2000 })).toEqual({ step: 'counting', seconds: 3 });
    expect(at(10999, { pauseMs: 10000 })).toEqual({ step: 'waiting' });
    expect(at(11000, { pauseMs: 10000 })).toEqual({ step: 'counting', seconds: 3 });
    expect(PAUSE_CHOICES).toEqual([2000, 3000, 4000, 6000, 10000, null]);
  });

  it('Off, not listening, or cancelled after the last speech: never counts, never sends', () => {
    expect(at(60000, { pauseMs: null })).toEqual({ step: 'off' });
    expect(at(60000, { listening: false })).toEqual({ step: 'off' });
    expect(at(60000, { cancelledAt: 5500 })).toEqual({ step: 'off' });
    expect(at(60000, { cancelledAt: 900 })).toEqual({ step: 'send' }); // a cancel before newer speech no longer holds
    expect(at(60000, { cancelledAt: 1000 })).toEqual({ step: 'off' }); // a cancel at the same moment as the last result holds
  });

  it('under 2 words never sends: one word waits; nothing at all only gets "take your time", never a timeout', () => {
    expect(at(60000, { text: 'tank' })).toEqual({ step: 'waiting' });
    expect(at(60000, { text: 'heats water' })).toEqual({ step: 'send' }); // exactly 2 words is enough
    expect(at(60000, { text: '  ' })).toEqual({ step: 'patient' });
    expect(at(3999, { text: '', lastSpeechAt: 0 })).toEqual({ step: 'waiting' });
    expect(at(4000, { text: '', lastSpeechAt: 0 })).toEqual({ step: 'patient' });
    expect(at(3_600_000, { text: '', lastSpeechAt: 0 })).toEqual({ step: 'patient' }); // an hour: still no send
  });

  it('wordCount: words split on any whitespace', () => {
    expect([wordCount(''), wordCount(' a '), wordCount('a b'), wordCount('a\n b\tc')]).toEqual([0, 1, 2, 3]);
  });
});
