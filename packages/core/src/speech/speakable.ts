/**
 * Text as the ghost's voice should hear it (voice mini-batch), pure. Both functions keep every
 * character offset: removed symbols become spaces, so a boundary event's `charIndex` and the
 * lip-sync words (`tokenize`) still point at the same place in the original line.
 */

/** A short pause after a sentence, and a slightly longer one before and after a quote (ms). */
export const SENTENCE_PAUSE_MS = 250;
export const QUOTE_PAUSE_MS = 450;

const blank = (s: string) => ' '.repeat(s.length);

/**
 * Removes what a voice would read aloud as symbols: Markdown emphasis, code ticks, heading, quote
 * and list markers, link targets, and stray symbols. A lone dash becomes a comma (a spoken pause).
 */
export function cleanForSpeech(text: string): string {
  return text
    .replace(/\[([^\]\n]*)\]\(([^)\n]*)\)/g, (_, label: string, url: string) => ` ${label}  ${blank(url)} `) // [label](url)
    .replace(/^([ \t]*)(#{1,6}|>|[-*+])(?=[ \t])/gm, (_, lead: string, mark: string) => lead + blank(mark)) // line markers
    .replace(/\*+|`+|(?<![\p{L}\p{N}])_+|_+(?![\p{L}\p{N}])/gu, blank) // emphasis and code; snake_case stays
    .replace(/(?<=\s|^)[-–—](?=\s|$)/g, ',')
    .replace(/[|~\\<>{}^[\]#]/g, ' ');
}

export interface SpeechSegment {
  start: number;
  end: number;
  /** Silence after this part, in ms; 0 for the last one. */
  pauseAfter: number;
}

const OPENING = new Set(['“', '«', '"']);
const CLOSING = new Set(['”', '»', '"']);

/**
 * Splits a line into parts to speak one after another (voice mini-batch): after each sentence end
 * (`.`, `!`, `?`, `…` and following whitespace), and before and after each quotation (“…”, «…»,
 * "…"). The parts tile the text exactly; a part with no word joins the one before it.
 */
export function speechSegments(text: string): SpeechSegment[] {
  const cuts: { at: number; pause: number }[] = [];
  const cut = (at: number, pause: number) => {
    const last = cuts.at(-1);
    if (last?.at === at) last.pause = Math.max(last.pause, pause);
    else cuts.push({ at, pause });
  };
  let inQuote = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (!inQuote && OPENING.has(c) && (i === 0 || /\s/.test(text[i - 1]))) {
      inQuote = true;
      cut(i, QUOTE_PAUSE_MS);
      continue;
    }
    if (inQuote && CLOSING.has(c)) {
      inQuote = false;
      // The quote's part ends after its closing mark, trailing punctuation and spaces.
      const after = /^[\s.,;:!?…]*/.exec(text.slice(i + 1))![0];
      cut(i + 1 + after.length, QUOTE_PAUSE_MS);
      i += after.length;
      continue;
    }
    if (!inQuote && /[.!?…]/.test(c)) {
      const run = /^[.!?…]*[)\]»”"']*\s+/.exec(text.slice(i + 1));
      if (run && /\s/.test(run[0].at(-1)!)) {
        cut(i + 1 + run[0].length, SENTENCE_PAUSE_MS);
        i += run[0].length;
      }
    }
  }
  const segments: SpeechSegment[] = [];
  let start = 0;
  for (const { at, pause } of [...cuts, { at: text.length, pause: 0 }]) {
    if (at <= start) continue;
    const prev = segments.at(-1);
    if (!/\S/.test(text.slice(start, at)) && prev) prev.end = at; // whitespace only: joins the last part
    else if (!/\S/.test(text.slice(start, at))) continue; // leading whitespace: joins the next part
    else segments.push({ start: segments.length ? start : 0, end: at, pauseAfter: pause });
    start = at;
  }
  if (segments.length) segments.at(-1)!.pauseAfter = 0;
  return segments;
}
