import { describe, expect, it } from 'vitest';
import { splitExcerpts } from '../../document/excerpts';
import { kitMessages } from '../../i18n/kit-messages';
import { createDemoProvider } from '../demo-provider';
import type { LLMRequest } from '../types';
import { parseDefenseQuestions, parseDefenseReply, parseDefenseSummary } from './guards';

// Fictional role text, as Ghost Interview builds it (test data only).
const excerpts = splitExcerpts('Role: barista. This is the role I am practicing for.\n\nBusy café, early shifts, latte art.', { maxChars: 1500 });
const input = excerpts.map(({ id, text }) => ({ id, text }));
const demo = createDemoProvider();
const ask = async (req: LLMRequest) => {
  const r = await demo.complete(req);
  if (!r.ok) throw new Error(r.error);
  return JSON.parse(r.text) as unknown;
};
const reply = (answer: string, followUpAllowed = true): LLMRequest => ({
  task: 'defense-reply',
  locale: 'en',
  kind: 'interview',
  maxOutputTokens: 400,
  input: { excerpts: input, question: 'Tell me about a time you solved a difficult problem.', quote: '', answer, followUpAllowed },
});

describe('the offline interview (kind "interview")', () => {
  it('asks interview questions, not questions about a file, and they pass the question guard', async () => {
    for (const locale of ['en', 'es'] as const) {
      const raw = await ask({ task: 'defense-questions', locale, kind: 'interview', maxOutputTokens: 800, input: { excerpts: input, count: 4, fileLang: locale } });
      const parsed = parseDefenseQuestions(raw, { excerpts, locale, count: 4 });
      expect(parsed.ok && parsed.value.map((q) => q.prompt)).toEqual(
        (['motivation', 'problem', 'team', 'skill'] as const).map((k) => kitMessages[locale][`interview.demo.q.${k}`]),
      );
    }
  });
  it('replies with the keyword feedback: what was covered, and what to add', async () => {
    const good = parseDefenseReply(await ask(reply('The situation was a broken till at rush hour. I decided to take cash only, and in the end we saved the morning.')), { excerpts, locale: 'en', followUpAllowed: true });
    expect(good.ok && good.value).toMatchObject({ kind: 'acknowledgment', say: ['You covered the situation.', 'Add one result you can measure.'] });
    const vague = parseDefenseReply(await ask(reply('I am good with people.')), { excerpts, locale: 'en', followUpAllowed: true });
    expect(vague.ok && vague.value).toMatchObject({ kind: 'follow-up', followUp: kitMessages.en['defense.demo.followUp'] });
    const last = parseDefenseReply(await ask(reply('I am good with people.', false)), { excerpts, locale: 'en', followUpAllowed: false });
    expect(last.ok && last.value.kind).toBe('correction'); // marked to practice again, never a follow-up
  });
  it('summarizes: a strength, and the weaker answers as points to practice; all through the guard', async () => {
    const turns = [
      { question: 'Why do you want this role?', answer: 'I like coffee.', kind: 'follow-up' as const },
      { question: 'Tell me about a problem.', answer: 'The situation was hard; I decided; the result improved.', kind: 'acknowledgment' as const },
    ];
    const parsed = parseDefenseSummary(await ask({ task: 'defense-summary', locale: 'en', kind: 'interview', maxOutputTokens: 500, input: { turns, excerpts: input } }), { excerpts, locale: 'en' });
    expect(parsed.ok && parsed.value.strength).toBe(kitMessages.en['interview.demo.strength.ack']);
    expect(parsed.ok && parsed.value.review.map((r) => r.point)).toEqual(['Practice this one again with one concrete example: Why do you want this role?']);
  });
  it('a request without the kind still gets the defense demo', async () => {
    const raw = (await ask({ task: 'defense-questions', locale: 'en', maxOutputTokens: 800, input: { excerpts: input, count: 4, fileLang: 'en' } })) as { questions: { prompt: string }[] };
    expect(raw.questions.map((q) => q.prompt)).not.toContain(kitMessages.en['interview.demo.q.motivation']);
  });
});
