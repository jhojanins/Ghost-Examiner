import { demoQuestions, demoReply, demoSummary } from './defense/demo';
import { interviewQuestions, interviewReply, interviewSummary } from './defense/interview-demo';
import { demoFeedback } from './demo-feedback';
import type { LLMProvider } from './types';

/**
 * Deterministic offline provider (Req 8.1, 8.3): no network, no randomness, no clock. It
 * returns JSON text like a real provider, so its output goes through the same `isFeedback` guard.
 */
export function createDemoProvider(): LLMProvider {
  return {
    id: 'demo',
    isDemo: true,
    async complete(req) {
      switch (req.task) {
        case 'evaluate-answer':
          return { ok: true, text: JSON.stringify(demoFeedback(req.input, req.locale)) };
        // A practice interview (kind "interview"): interview questions and the keyword feedback above.
        case 'defense-questions':
          return { ok: true, text: JSON.stringify(req.kind === 'interview' ? interviewQuestions(req.input, req.locale) : demoQuestions(req.input, req.locale)) };
        case 'defense-reply':
          return { ok: true, text: JSON.stringify(req.kind === 'interview' ? interviewReply(req.input, req.locale) : demoReply(req.input, req.locale)) };
        case 'defense-summary':
          return { ok: true, text: JSON.stringify(req.kind === 'interview' ? interviewSummary(req.input, req.locale) : demoSummary(req.input, req.locale)) };
      }
    },
  };
}
