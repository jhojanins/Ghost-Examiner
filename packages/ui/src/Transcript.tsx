import { kitMessages, type Locale } from '@ghost-examiner/core';
import { useEffect, useId, useRef, useState } from 'react';
import './Transcript.css';

/** A finished ghost line. The app keeps the list (the session view holds only the current line). */
export interface TranscriptLine {
  id: number;
  text: string;
  locale: Locale;
  /** The user heard it spoken aloud, so it is listed but not announced again (Req 3.6). */
  heard: boolean;
}

export interface TranscriptProps {
  lines: readonly TranscriptLine[];
  /** UI language, for the heading. Each line keeps its own `lang`. */
  locale: Locale;
  /** A short history strip that scrolls (keyboard-focusable) and stays at the newest line. */
  compact?: boolean;
}

/**
 * Transcript of finished ghost lines (Req 4.4). The list itself is not live. A separate,
 * visually hidden polite live region holds only the newest line, keyed by line id, so:
 * - each finished line is announced exactly once (a re-render or language switch with the same
 *   lines leaves the node untouched, so nothing is re-read);
 * - a new line with the same words still gets a new node and is announced;
 * - lines already present at mount are listed but not announced;
 * - a line the user heard spoken aloud is listed but not announced, so a screen reader doesn't
 *   repeat the ghost's audio (spec b Req 3.6).
 */
export function Transcript({ lines, locale, compact = false }: TranscriptProps) {
  const headingId = useId();
  // The lines present at mount, by id: runtime lines (the waiting line) have negative ids, so
  // "newer than the highest id" would miss them.
  const [atMount] = useState(() => new Set(lines.map((l) => l.id)));
  const newest = lines.at(-1);
  const announce = newest && !atMount.has(newest.id) && !newest.heard ? newest : undefined;
  const list = useRef<HTMLOListElement>(null);
  useEffect(() => {
    if (compact && list.current) list.current.scrollTop = list.current.scrollHeight;
  }, [compact, lines.length]);

  return (
    <section className={compact ? 'ge-transcript ge-transcript--compact' : 'ge-transcript'} aria-labelledby={headingId}>
      <h2 id={headingId} className="ge-transcript-heading">
        {kitMessages[locale]['transcript.heading']}
      </h2>
      {/* Compact: the list scrolls, so it takes focus for keyboard scrolling (WCAG 2.1.1). */}
      <ol ref={list} className="ge-transcript-list" tabIndex={compact && lines.length > 0 ? 0 : undefined} aria-labelledby={compact ? headingId : undefined}>
        {lines.map((line) => (
          <li key={line.id} lang={line.locale}>
            {line.text}
          </li>
        ))}
      </ol>
      <div className="ge-visually-hidden" aria-live="polite">
        {announce && (
          <p key={announce.id} lang={announce.locale}>
            {announce.text}
          </p>
        )}
      </div>
    </section>
  );
}
