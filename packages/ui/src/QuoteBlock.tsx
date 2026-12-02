import { kitMessages, type Locale } from '@ghost-examiner/core';
import { useId } from 'react';
import './tokens.css';
import './QuoteBlock.css';
export interface QuoteBlockProps {
  locale: Locale;
  quote: string;
  /** The file's language (ghost-defense-live Req 2.4), so screen readers read the quote correctly. */
  lang: Locale;
  /** The Markdown heading of the quoted section, when the file has one (Batch 4). Text from the file. */
  section?: string;
}
/**
 * A passage of the user's file (Req 6.7): labeled "From your file", shown as plain text in a
 * `blockquote` with the file's `lang`. Quotes are shown, never spoken (owner decision 5).
 * The section name sits outside the figure's name, so the label stays the same.
 */
export function QuoteBlock({ locale, quote, lang, section }: QuoteBlockProps) {
  const id = useId();
  const m = kitMessages[locale];
  return (
    <figure className="ge-quote" aria-labelledby={id}>
      <figcaption className="ge-quote-caption">
        <span id={id} className="ge-quote-label">
          {m['defense.quote.label']}
        </span>
        {section && (
          <span className="ge-quote-section">
            {m['defense.quote.section']}
            <span lang={lang}>{section}</span>
          </span>
        )}
      </figcaption>
      <blockquote className="ge-quote-text" lang={lang}>
        {quote}
      </blockquote>
    </figure>
  );
}
