import { describe, expect, it } from 'vitest';
import { cleanForSpeech, QUOTE_PAUSE_MS, SENTENCE_PAUSE_MS, speechSegments } from './speakable';
import { tokenize } from './timeline';

const parts = (text: string) => speechSegments(text).map((s) => [text.slice(s.start, s.end), s.pauseAfter]);

describe('cleanForSpeech: what the voice should not read aloud (voice mini-batch)', () => {
  it.each([
    ['**Bold** and `code`', '  Bold   and  code '],
    ['# Title\n> quoted\n- item\n* star\n1. kept', '  Title\n  quoted\n  item\n  star\n1. kept'],
    ['See [the report](https://example.org/x) now', 'See  the report                         now'],
    ['a | b ~ c \\ d <e> {f} ^g', 'a   b   c   d  e   f   g'],
    ['_stress_ and snake_case', ' stress  and snake_case'],
    ['wait - this — and that', 'wait , this , and that'],
  ])('%j', (input, spoken) => {
    expect(cleanForSpeech(input)).toBe(spoken);
  });

  it('keeps letters, accents, numbers and spoken punctuation, in EN and ES', () => {
    const kept = '¿Cuántas pruebas hiciste? «Cuatro», dijo; 14 % más… It’s 3.5 (about) "fine"!';
    expect(cleanForSpeech(kept)).toBe(kept);
  });

  it('keeps the length and the word count, so boundary offsets and lip-sync still line up', () => {
    const text = 'I noted: **"a queue"**. Is that [right](x)? - Yes `ok`.';
    const clean = cleanForSpeech(text);
    expect(clean).toHaveLength(text.length);
    // Every spoken word sits inside one word of the original, so its offset maps to that word.
    const original = tokenize(text);
    for (const t of tokenize(clean)) {
      expect(original.some((o) => o.from <= t.from && t.from + t.text.length <= o.from + o.text.length)).toBe(true);
    }
  });
});

describe('speechSegments: pauses between sentences and around quotes', () => {
  it('a short pause after each sentence, none at the end', () => {
    expect(parts('Good start. Add one result! Done?')).toEqual([
      ['Good start. ', SENTENCE_PAUSE_MS],
      ['Add one result! ', SENTENCE_PAUSE_MS],
      ['Done?', 0],
    ]);
  });

  it('a longer pause before and after a quote, in EN and ES quote marks', () => {
    expect(parts('I noted: "a queue". Is that what you meant?')).toEqual([
      ['I noted: ', QUOTE_PAUSE_MS],
      ['"a queue". ', QUOTE_PAUSE_MS],
      ['Is that what you meant?', 0],
    ]);
    expect(parts('Anoté: «una cola». ¿Es lo que quisiste decir?')).toEqual([
      ['Anoté: ', QUOTE_PAUSE_MS],
      ['«una cola». ', QUOTE_PAUSE_MS],
      ['¿Es lo que quisiste decir?', 0],
    ]);
    expect(parts('Fine. “Quoted” here')).toEqual([
      ['Fine. ', QUOTE_PAUSE_MS], // a sentence end next to a quote takes the longer pause
      ['“Quoted” ', QUOTE_PAUSE_MS],
      ['here', 0],
    ]);
    expect(QUOTE_PAUSE_MS).toBeGreaterThan(SENTENCE_PAUSE_MS);
  });

  it('no cut inside numbers, after an apostrophe, or before trailing spaces only', () => {
    expect(parts("It's 3.5 times faster.  ")).toEqual([["It's 3.5 times faster.  ", 0]]);
    expect(parts('Wait... really?')).toEqual([['Wait... ', SENTENCE_PAUSE_MS], ['really?', 0]]);
  });

  it('segments tile the text exactly, and every segment has a word', () => {
    for (const text of ['One. Two. ', '"Only a quote"', 'Hello', '  Lead. "q" . tail', 'a "b" c "d" e.']) {
      const segs = speechSegments(text);
      expect(segs.map((s) => text.slice(s.start, s.end)).join('')).toBe(text);
      expect(segs.every((s) => /\S/.test(text.slice(s.start, s.end)))).toBe(true);
      expect(segs.at(-1)?.pauseAfter).toBe(0);
    }
  });
});
