import { expect, test, type Page, type Route } from '@playwright/test';
import { installFakeRecognition } from '@ghost-examiner/web/testing/speech-recognition';
import { installFakeSpeech } from '@ghost-examiner/web/testing/speech-synthesis';
import { guardNetwork, h2, matrix, tabTo, watchErrors } from './helpers';

/**
 * Waiting states (Batch 3): while the questions are prepared the ghost thinks and a polite status
 * says the file is being read; while a reply is awaited, that it thinks about the answer. After
 * 15 s (page clock) the user may keep waiting or switch to the offline demo; nothing switches by
 * itself. A fake proxy holds the requests until the test lets them go.
 */
const T = {
  en: {
    type: 'Type',
    privacy: 'Privacy notice',
    accept: 'I understand, start',
    sample: 'Sample in English',
    preview: 'What the ghost will read',
    start: 'Start',
    consent: 'Before the AI reads your file',
    ai: 'Continue with AI',
    preparing: 'Reading your file',
    reading: 'Reading your file…',
    thinking: 'Thinking about your answer…',
    long: 'This is taking longer than usual. You can keep waiting or switch to the offline demo.',
    keep: 'Keep waiting',
    demo: 'Switch to the offline demo',
    question: 'Question 1 of 4',
    reply: "The examiner's reply",
    field: 'Your answer',
    send: 'Send',
    prompt: 'What does this part show about your project?',
    aiLabel: "Questions and replies come from AI: Google Gemini, or Groq when Gemini is busy, through this site's server.",
    demoLabel: 'Demo mode: questions and feedback come from simple rules, not AI.',
    mixedLabel: "Mixed: some questions or replies come from simple rules, the rest from AI (Google Gemini, or Groq when Gemini is busy, through this site's server).",
  },
  es: {
    type: 'Escribir',
    privacy: 'Aviso de privacidad',
    accept: 'Entendido, empezar',
    sample: 'Ejemplo en español',
    preview: 'Lo que leerá el fantasma',
    start: 'Empezar',
    consent: 'Antes de que la IA lea tu archivo',
    ai: 'Seguir con IA',
    preparing: 'Leyendo tu archivo',
    reading: 'Leyendo tu archivo…',
    long: 'Esto está tardando más de lo normal. Puedes seguir esperando o pasar a la demo sin conexión.',
    keep: 'Seguir esperando',
    demo: 'Pasar a la demo sin conexión',
    question: 'Pregunta 1 de 4',
    prompt: '¿Qué muestra esta parte sobre tu proyecto?',
    aiLabel: 'Las preguntas y respuestas salen de IA: Google Gemini, o Groq cuando Gemini está ocupado, a través del servidor de este sitio.',
  },
} as const;
type Lang = keyof typeof T;
interface Body {
  task: string;
  locale: Lang;
  input: { excerpts: { id: string; text: string }[] };
}

const sentence = (text: string) => text.split('\n').filter((l) => !l.startsWith('#')).join(' ').trim().split(/(?<=\.)\s+/)[0];
/**
 * The fake proxy. Requests for `held` tasks wait until `release()`. The stream endpoint answers
 * 404, so replies take the non-streaming request (whose wait the 8 s first-sentence rule doesn't cut).
 */
async function heldProxy(page: Page, held: string[]) {
  const sent: string[] = [];
  let release!: () => void;
  const gate = new Promise<void>((resolve) => (release = resolve));
  const serve = async (route: Route) => {
    const body = JSON.parse(route.request().postData() ?? '{}') as Body;
    const stream = route.request().url().endsWith('/stream');
    sent.push(`${stream ? 'stream' : 'llm'}:${body.task}`);
    if (stream) return route.fulfill({ status: 404, contentType: 'application/json', body: '{"error":"not-found"}' });
    if (held.includes(body.task)) await gate;
    const answer =
      body.task === 'defense-questions'
        ? { questions: body.input.excerpts.slice(0, 4).map((e) => ({ excerptId: e.id, quote: sentence(e.text), prompt: T[body.locale].prompt })) }
        : { kind: 'acknowledgment', say: ['That matches your file.'] };
    return route.fulfill({ status: 200, contentType: 'text/plain', body: JSON.stringify(answer) }).catch(() => {}); // the page may be gone
  };
  await page.route('**/api/llm', serve);
  await page.route('**/api/llm/stream', serve);
  return { sent, release: () => release() };
}

async function toAi(page: Page, lang: Lang) {
  const t = T[lang];
  await page.goto('');
  if (lang === 'es') await page.getByRole('button', { name: 'Español' }).press('Enter');
  await tabTo(page, page.getByRole('button', { name: t.type }));
  await page.keyboard.press('Enter');
  await expect(page.getByRole('dialog', { name: t.privacy })).toBeVisible();
  await tabTo(page, page.getByRole('button', { name: t.accept }));
  await page.keyboard.press('Enter');
  await tabTo(page, page.getByRole('button', { name: t.sample }));
  await page.keyboard.press('Enter');
  await expect(h2(page, t.preview)).toBeFocused();
  await tabTo(page, page.getByRole('button', { name: t.start }));
  await page.keyboard.press('Enter');
  await expect(h2(page, t.consent)).toBeFocused();
  await tabTo(page, page.getByRole('button', { name: t.ai }));
  await page.keyboard.press('Enter');
}
const status = (page: Page) => page.locator('.gd-wait [aria-live="polite"]');
const ghost = (page: Page) => page.locator('svg.ge-ghost');

test.beforeEach(async ({ page }) => {
  await installFakeSpeech(page);
  await installFakeRecognition(page);
});

for (const lang of ['en', 'es'] as const) {
  const t = T[lang];
  test(`${lang}: reading the file, the ghost thinks; after 15 s the choice appears, never sooner; Keep waiting keeps AI; axe on the long wait`, async ({ page, baseURL }) => {
    await page.clock.install();
    const foreign = await guardNetwork(page, baseURL!);
    const errors = watchErrors(page);
    const proxy = await heldProxy(page, ['defense-questions']);
    await toAi(page, lang);
    await expect(h2(page, t.preparing)).toBeFocused();
    await expect(status(page)).toHaveText(t.reading);
    await page.clock.runFor(14_000); // every timer fires: the greeting and the waiting line play out on the page clock
    await expect(ghost(page)).toHaveAttribute('data-activity', 'thinking');
    await expect(page.getByRole('button', { name: t.keep })).toHaveCount(0);
    await page.clock.fastForward(1_500);
    await expect(status(page)).toHaveText(t.reading + t.long);
    await expect(page.getByRole('button', { name: t.demo })).toBeVisible();
    await expect(h2(page, t.preparing)).toBeFocused(); // the choice appears without taking focus
    expect(await matrix(page, `${lang} long wait`)).toEqual([]);
    await tabTo(page, page.getByRole('button', { name: t.keep }));
    await page.keyboard.press('Enter');
    await expect(page.getByRole('button', { name: t.demo })).toHaveCount(0);
    await expect(h2(page, t.preparing)).toBeFocused();
    await expect(status(page)).toHaveText(t.reading);
    proxy.release();
    await expect(h2(page, t.question)).toBeFocused();
    await expect(page.locator('.gd-panel').getByText(t.prompt)).toBeVisible(); // the AI's questions
    await expect(page.getByText(t.aiLabel)).toBeVisible();
    await expect(status(page)).toHaveText('');
    expect(proxy.sent).toEqual(['llm:defense-questions']);
    expect(foreign).toEqual([]);
    expect(errors).toEqual([]);
  });
}

test('en: Switch to the offline demo while the questions are prepared: demo questions at once, the demo label, nothing more sent', async ({ page, baseURL }) => {
  const t = T.en;
  await page.clock.install();
  const foreign = await guardNetwork(page, baseURL!);
  const errors = watchErrors(page);
  const proxy = await heldProxy(page, ['defense-questions']);
  await toAi(page, 'en');
  await page.clock.fastForward(15_500);
  await tabTo(page, page.getByRole('button', { name: t.demo }));
  await page.keyboard.press('Enter');
  await expect(h2(page, t.question)).toBeFocused();
  await expect(page.locator('.gd-panel').getByText(t.prompt)).toHaveCount(0);
  await expect(page.getByText(t.demoLabel)).toBeVisible();
  await expect(page.getByRole('button', { name: t.demo })).toHaveCount(0);
  proxy.release(); // the AI's late answer is ignored
  await tabTo(page, page.getByRole('textbox', { name: t.field }));
  await page.keyboard.type('It keeps the orders in a queue.');
  await page.keyboard.press('Control+Enter');
  await page.keyboard.press('Enter');
  await expect(h2(page, t.reply)).toBeFocused();
  await expect(page.getByText(t.demoLabel)).toBeVisible();
  expect(proxy.sent).toEqual(['llm:defense-questions']);
  expect(foreign).toEqual([]);
  expect(errors).toEqual([]);
});

test('en: while a reply is awaited, "Thinking about your answer…"; after 15 s Switch gives the demo reply and the mixed label', async ({ page, baseURL }) => {
  const t = T.en;
  await page.clock.install();
  const foreign = await guardNetwork(page, baseURL!);
  const errors = watchErrors(page, [404]);
  const proxy = await heldProxy(page, ['defense-reply']);
  await toAi(page, 'en');
  await expect(h2(page, t.question)).toBeFocused();
  await tabTo(page, page.getByRole('textbox', { name: t.field }));
  await page.keyboard.type('It keeps the orders in a queue.');
  await page.keyboard.press('Control+Enter');
  await expect(page.getByRole('button', { name: t.send })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(status(page)).toHaveText(t.thinking);
  await expect(ghost(page)).toHaveAttribute('data-activity', 'thinking');
  await page.clock.fastForward(15_500);
  await expect(status(page)).toHaveText(t.thinking + t.long);
  await tabTo(page, page.getByRole('button', { name: t.demo }));
  await page.keyboard.press('Enter');
  await expect(h2(page, t.reply)).toBeFocused();
  await expect(page.getByText(t.mixedLabel)).toBeVisible(); // pinned: no "next turn tries AI again"
  await expect(status(page)).toHaveText('');
  proxy.release();
  expect(proxy.sent).toEqual(['llm:defense-questions', 'stream:defense-reply', 'llm:defense-reply']);
  expect(foreign).toEqual([]);
  expect(errors).toEqual([]);
});
