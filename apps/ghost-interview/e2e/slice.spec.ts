import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Locator, type Page } from '@playwright/test';
import { installFakeRecognition } from '@ghost-examiner/web/testing/speech-recognition';
import { installFakeSpeech } from '@ghost-examiner/web/testing/speech-synthesis';

// WCAG 2.2 AA (testing-strategy skill).
const WCAG = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'];

const LINES = {
  greeting: "Good evening. I'm your examiner tonight. Please, have a seat.",
  question: 'Why do you want this role?',
  closing: "That's all for tonight. My clipboard is full.",
};
const ANSWER = 'The situation was a report that took two days, so I decided to rewrite it. In the end it takes two minutes.';
const DEMO_LABEL = 'Demo mode: questions and feedback come from simple rules, not AI.';

/**
 * Req 12.4: in demo mode nothing may leave the site's origin. Every request to another origin
 * is blocked before it goes out and recorded; the test fails if the list is not empty.
 */
async function guardNetwork(page: Page, baseURL: string) {
  const origin = new URL(baseURL).origin;
  const foreign: string[] = [];
  await page.route(
    (url) => (url.protocol === 'http:' || url.protocol === 'https:') && url.origin !== origin,
    (route) => {
      foreign.push(route.request().url());
      return route.abort('blockedbyclient');
    },
  );
  return foreign;
}

/** Fails the test on any console error or uncaught exception. */
function watchErrors(page: Page) {
  const errors: string[] = [];
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  page.on('pageerror', (e) => errors.push(e.message));
  return errors;
}

async function expectNoAxeViolations(page: Page, screen: string) {
  const { violations } = await new AxeBuilder({ page }).withTags(WCAG).analyze();
  expect(violations.map((v) => `${screen}: ${v.id} (${v.nodes.map((n) => n.target.join(' ')).join(', ')})`)).toEqual([]);
}

/** Keyboard only: presses Tab until `target` has focus (fails after `max` presses). */
async function tabTo(page: Page, target: Locator, max = 20) {
  for (let i = 0; i < max; i++) {
    await page.keyboard.press('Tab');
    if (await target.evaluate((el) => el === document.activeElement)) return;
  }
  throw new Error(`Tab never reached ${target}`);
}

// Fake speech in every test, so results never depend on the host's voices (spec b task 18).
// Fake speech and recognition in every test, so results never depend on the host's voices or on
// whether its browser can recognize speech (spec b tasks 18 and 33).
test.beforeEach(async ({ page }) => {
  await installFakeSpeech(page);
  await installFakeRecognition(page);
});

const transcriptItems = (page: Page) => page.getByRole('region', { name: 'Transcript' }).getByRole('listitem');
const captions = (page: Page) => page.locator('.ge-captions');

test('the network guard catches a request to another origin (self-check)', async ({ page, baseURL }) => {
  const foreign = await guardNetwork(page, baseURL!);
  await page.goto('');
  await page.evaluate(() => fetch('https://example.com/ghost.png').catch(() => undefined));
  expect(foreign).toEqual(['https://example.com/ghost.png']);
});

test('slice: keyboard only, the role, consent, confirmation before the reply, captions and transcript per line, the summary, no foreign requests, no axe violations', async ({
  page,
  baseURL,
}) => {
  const foreign = await guardNetwork(page, baseURL!);
  const errors = watchErrors(page);
  await page.goto('');

  // Intro. Not a Preview build, and this browser can recognize speech (the fake): not a Preview session.
  await expect(page.getByRole('heading', { level: 1, name: 'Ghost Interview' })).toBeVisible();
  await expect(page.getByText('Preview', { exact: true })).toHaveCount(0);
  await expectNoAxeViolations(page, 'intro');

  // Type -> privacy dialog; Esc closes it, Type opens it again.
  const type = page.getByRole('button', { name: 'Type', exact: true });
  await tabTo(page, type);
  await page.keyboard.press('Enter');
  const dialog = page.getByRole('dialog', { name: 'Privacy notice' });
  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole('heading', { name: 'Privacy notice' })).toBeFocused();
  await expectNoAxeViolations(page, 'privacy dialog');
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
  await type.press('Enter');
  await expect(dialog).toBeVisible();

  // Accept -> the setup: the role is required, the notes are optional.
  await tabTo(page, dialog.getByRole('button', { name: 'I understand, start' }));
  await page.keyboard.press('Enter');
  await expect(page.getByRole('heading', { level: 2, name: 'The role you are practicing for' })).toBeFocused();
  const role = page.getByRole('textbox', { name: 'Role', exact: true });
  await tabTo(page, page.getByRole('button', { name: 'Continue', exact: true }));
  await page.keyboard.press('Enter');
  await expect(page.getByText('Type the role you are practicing for.')).toBeVisible();
  await expect(role).toBeFocused();
  await expect(role).toHaveAttribute('aria-invalid', 'true');
  await expectNoAxeViolations(page, 'setup with an error');
  await page.keyboard.type('Junior developer');
  await tabTo(page, page.getByRole('textbox', { name: 'Job description or CV notes (optional)' }));
  await page.keyboard.type('A small team that builds a booking app.');
  await tabTo(page, page.getByRole('button', { name: 'Continue', exact: true }));
  await page.keyboard.press('Enter');

  // Consent, as in Ghost Defense, worded for an interview. Offline: nothing leaves the page.
  await expect(page.getByRole('heading', { level: 2, name: 'Before the AI hears your answers' })).toBeFocused();
  await expectNoAxeViolations(page, 'consent');
  await tabTo(page, page.getByRole('button', { name: 'Continue offline (demo)' }));
  await page.keyboard.press('Enter');

  // The session: the greeting, then the first interview question, labeled demo.
  await expect(page.getByRole('heading', { level: 2, name: 'Question 1 of 4' })).toBeVisible();
  await expect(page.getByText(DEMO_LABEL)).toBeVisible();
  await expect(page.locator('.gd-question')).toHaveText(LINES.question);
  await expect(transcriptItems(page)).toHaveText([LINES.greeting, LINES.question], { timeout: 10_000 });
  await expectNoAxeViolations(page, 'answering');

  // Type and submit -> the confirmation shows that exact text, with Send focused.
  await tabTo(page, page.getByRole('textbox', { name: 'Your answer' }));
  await page.keyboard.type(ANSWER);
  await page.keyboard.press('Control+Enter');
  const confirm = page.getByRole('region', { name: 'Your answer' });
  await expect(confirm.locator('blockquote')).toHaveText(ANSWER);
  await expect(confirm.getByText('How you answered: Typed')).toBeVisible();
  await expect(confirm.getByRole('button', { name: 'Send' })).toBeFocused();
  await expect(page.getByRole('region', { name: "The examiner's reply" })).toHaveCount(0); // confirmation comes first
  await expectNoAxeViolations(page, 'confirming');

  // Send -> the examiner's reply: the keyword feedback of the offline demo.
  await page.keyboard.press('Enter');
  const reply = page.getByRole('region', { name: "The examiner's reply" });
  await expect(reply.getByRole('heading', { level: 2 })).toBeFocused();
  await expect(reply.getByText('You covered the situation.')).toBeVisible();
  await expect(reply.getByText('Add one result you can measure.')).toBeVisible();
  await expect(captions(page)).toHaveText(/You covered the situation\.|Add one result you can measure\./);
  await expectNoAxeViolations(page, 'reply');

  // Continue -> question 2; End -> the closing line and the summary, labeled as the demo's.
  await tabTo(page, reply.getByRole('button', { name: 'Continue' }));
  await page.keyboard.press('Enter');
  await expect(page.getByRole('heading', { level: 2, name: 'Question 2 of 4' })).toBeFocused();
  await tabTo(page, page.getByRole('button', { name: 'End the session' }));
  await page.keyboard.press('Enter');
  const summary = page.getByRole('heading', { level: 2, name: 'Interview summary' });
  await expect(summary).toBeFocused();
  await expect(page.getByText('Practice feedback, not a grade. Written by the offline demo rules.')).toBeVisible();
  await expect(captions(page)).toHaveText(LINES.closing, { timeout: 10_000 });
  await expectNoAxeViolations(page, 'summary');

  expect(foreign).toEqual([]);
  expect(errors).toEqual([]);
});
