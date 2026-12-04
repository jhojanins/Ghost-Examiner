import { format, type Locale } from '../../i18n/i18n';
import { kitMessages } from '../../i18n/kit-messages';
import { demoFeedback } from '../demo-feedback';
import { sentences } from './demo';
import type { DefenseQuestionsInput, DefenseReplyInput, DefenseSummaryInput, ExcerptInput } from './types';

/**
 * The offline interview (kind "interview"): fixed interview questions and the keyword feedback
 * Ghost Interview always had (situation, action, result). Deterministic and labeled Demo by the
 * app; the output has the shapes of the defense tasks, so it passes the same guards. Questions and
 * points cite the first quotable sentence of the role text, which the interview app never shows.
 */
const QUESTIONS = ['interview.demo.q.motivation', 'interview.demo.q.problem', 'interview.demo.q.team', 'interview.demo.q.skill'] as const;

// The key points of the original slice pack. Cues are lowercase, without accents (the heuristic strips them).
const STAR: Record<Locale, { label: string; cues: string[] }[]> = {
  en: [
    { label: 'the situation', cues: ['situation', 'context', 'the problem was', 'challenge', 'deadline'] },
    { label: 'the action you took', cues: ['i decided', 'i built', 'i wrote', 'i fixed', 'i changed', 'i organized', 'i asked', 'i suggested', 'i led', 'i learned'] },
    { label: 'the result', cues: ['result', 'saved', 'improved', 'reduced', 'increased', 'in the end', 'percent'] },
  ],
  es: [
    { label: 'la situación', cues: ['situacion', 'contexto', 'el problema era', 'reto', 'desafio', 'plazo'] },
    { label: 'la acción que tomaste', cues: ['decidi', 'construi', 'escribi', 'arregle', 'cambie', 'organice', 'pregunte', 'propuse', 'dirigi', 'aprendi'] },
    { label: 'el resultado', cues: ['resultado', 'ahorramos', 'ahorre', 'mejoro', 'mejore', 'redujimos', 'aumento', 'al final', 'por ciento'] },
  ],
};

/** The role's sentence to cite: the first quotable sentence of the first excerpt. */
function anchor(excerpts: readonly ExcerptInput[]): { excerptId: string; quote: string } | undefined {
  const first = excerpts[0];
  const quote = first && sentences(first)[0];
  return first && quote ? { excerptId: first.id, quote } : undefined;
}

export function interviewQuestions(input: DefenseQuestionsInput, locale: Locale) {
  const m = kitMessages[locale];
  const at = anchor(input.excerpts);
  if (!at) return { questions: [] };
  return { questions: QUESTIONS.slice(0, input.count).map((key) => ({ ...at, prompt: m[key] })) };
}

export function interviewReply(input: DefenseReplyInput, locale: Locale) {
  const m = kitMessages[locale];
  const fb = demoFeedback({ question: input.question, keyPoints: STAR[locale], answer: input.answer }, locale);
  const say = [fb.strength, fb.improvement];
  if (fb.reaction === 'approving') return { kind: 'acknowledgment', say };
  if (input.followUpAllowed) return { kind: 'follow-up', say, followUp: m['defense.demo.followUp'] };
  // Not a correction of facts: it marks the turn as one to practice again in the summary.
  const at = anchor(input.excerpts);
  return at ? { kind: 'correction', ...at, say } : { kind: 'acknowledgment', say };
}

export function interviewSummary(input: DefenseSummaryInput, locale: Locale) {
  const m = kitMessages[locale];
  const strength = input.turns.some((t) => t.kind === 'acknowledgment') ? m['interview.demo.strength.ack'] : m['defense.demo.strength.effort'];
  const at = anchor(input.excerpts);
  const weak = input.turns.filter((t) => t.kind !== 'acknowledgment').slice(0, 3);
  const review = at ? weak.map((t) => ({ ...at, point: format(m['interview.demo.review'], { question: t.question }) })) : [];
  return { strength, review };
}
