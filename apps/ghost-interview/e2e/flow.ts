import { expect, type Page } from '@playwright/test';
import { cleanForSpeech, speechSegments } from '@ghost-examiner/core';

/**
 * The route into a Ghost Interview session (interview with AI, as Ghost Defense): Voice or Type,
 * the privacy notice, the role, then consent. Tests take the offline demo, so nothing leaves the
 * page and the questions are the fixed interview ones.
 */
export const T = {
  en: {
    type: 'Type',
    voice: 'Voice conversation',
    accept: 'I understand, start',
    role: 'Role',
    continue: 'Continue',
    offline: 'Continue offline (demo)',
    greeting: "Good evening. I'm your examiner tonight. Please, have a seat.",
    question: 'Why do you want this role?',
    question1: 'Question 1 of 4',
    field: 'Your answer',
    confirm: 'Your answer',
    send: 'Send',
    reply: "The examiner's reply",
    end: 'End the session',
    summary: 'Interview summary',
  },
  es: {
    type: 'Escribir',
    voice: 'Conversación por voz',
    accept: 'Entendido, empezar',
    role: 'Puesto',
    continue: 'Continuar',
    offline: 'Seguir sin conexión (demo)',
    greeting: 'Buenas noches. Esta noche seré tu examinador. Toma asiento, por favor.',
    question: '¿Por qué quieres este puesto?',
    question1: 'Pregunta 1 de 4',
    field: 'Tu respuesta',
    confirm: 'Tu respuesta',
    send: 'Enviar',
    reply: 'La respuesta del examinador',
    end: 'Terminar la sesión',
    summary: 'Resumen de la entrevista',
  },
} as const;
export type Lang = keyof typeof T;

/** From a fresh page to a started offline session (the greeting is about to play). By keyboard. */
export async function toSession(page: Page, { lang = 'en' as Lang, voice = false } = {}) {
  const t = T[lang];
  await page.goto('');
  if (lang === 'es') await page.getByRole('button', { name: 'Español' }).press('Enter');
  await page.getByRole('button', { name: voice ? t.voice : t.type, exact: true }).press('Enter');
  await page.getByRole('button', { name: t.accept }).press('Enter');
  await page.getByRole('textbox', { name: t.role, exact: true }).fill('Barista');
  await page.getByRole('button', { name: t.continue, exact: true }).press('Enter');
  await page.getByRole('button', { name: t.offline }).press('Enter');
  await expect(page.getByRole('heading', { level: 2, name: t.question1 })).toBeVisible();
}

/**
 * With the manual fake voice, ends the line on screen. The ghost speaks a line in parts (one per
 * sentence), so each part is ended in turn, once the app has handed it to the synth (as in the
 * Ghost Defense voice tests).
 */
export async function endLine(page: Page) {
  const words = await page.locator('.ge-captions .ge-caption-word').evaluateAll((els) => els.map((e) => e.getAttribute('data-text') ?? ''));
  const parts = speechSegments(cleanForSpeech(words.join(' '))).length;
  const spoken = () => page.evaluate(() => window.__fakeSpeech!.log.filter((e) => e.type === 'speak').length);
  const first = await spoken();
  for (let i = 0; i < parts; i++) {
    await expect.poll(spoken).toBeGreaterThanOrEqual(first + i); // the part was handed to the synth
    await page.evaluate(() => window.__fakeSpeech!.control.end());
  }
}

/** With the manual fake voice: the greeting and the first question play to their end: the answering screen. */
export async function toAnswering(page: Page, lang: Lang = 'en') {
  await toSession(page, { lang });
  await expect(page.locator('.ge-captions .ge-caption-word').first()).toBeVisible(); // the greeting is on screen
  await endLine(page); // the greeting
  await expect(page.locator('.ge-captions')).toContainText('?'); // the question is playing
  await endLine(page);
  await expect(page.getByRole('region', { name: lang === 'es' ? 'Transcripción' : 'Transcript' }).getByRole('listitem')).toHaveText([T[lang].greeting, T[lang].question]);
}
