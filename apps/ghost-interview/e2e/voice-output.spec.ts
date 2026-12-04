import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { installFakeSpeech, speechLog } from '@ghost-examiner/web/testing/speech-synthesis';
import { endLine, toSession } from './flow';

/**
 * The ghost's voice in the app (spec b task 19). The fake runs in manual mode and the page clock
 * is installed, so every assertion is about events and time the test controls, never about how
 * fast a machine happens to run. Task 20 adds the rest of the voice e2e (es-MX, no voices,
 * no API, the axe matrix).
 */
const QUESTION = 'Why do you want this role?';
const WANT = QUESTION.indexOf('want'); // 11: a word boundary ahead of the estimate's start

const fake = (page: Page) => ({
  start: () => page.evaluate(() => window.__fakeSpeech!.control.start()),
  boundary: (charIndex: number) => page.evaluate((c) => window.__fakeSpeech!.control.boundary(c), charIndex),
  end: () => page.evaluate(() => window.__fakeSpeech!.control.end()),
});
const spoken = async (page: Page) => (await speechLog(page)).filter((e) => e.type === 'speak');
/** What the captions mark and which mouth shape the ghost shows, right now. */
const marked = (page: Page) =>
  page.evaluate(() => ({
    word: document.querySelector('.ge-caption-word--current')?.textContent ?? '',
    mouth: document.querySelector('svg[role="img"] [data-part="mouth"] path[visibility="visible"]')?.getAttribute('data-viseme'),
  }));
const transcriptItems = (page: Page) => page.getByRole('region', { name: 'Transcript' }).getByRole('listitem');
const liveRegion = (page: Page) => page.locator('.ge-transcript [aria-live="polite"]');

/** Type, the notice, the role, offline; nothing is spoken before the session. Then the greeting plays and ends: returns once the question is speaking. */
async function toQuestion(page: Page) {
  await page.goto('');
  await page.getByRole('button', { name: 'Type', exact: true }).press('Enter');
  expect(await spoken(page)).toEqual([]); // nothing speaks before the session starts
  await toSession(page);
  await expect(page.locator('.ge-captions .ge-caption-word').first()).toBeVisible();
  await endLine(page); // the greeting, in parts
  await expect.poll(async () => (await spoken(page)).at(-1)?.text).toBe(QUESTION); // the question
}

// Req 12.4 (spec a), task 20: in demo mode nothing leaves the site's origin, voice or not.
let foreign: string[] = [];
test.beforeEach(async ({ page, baseURL }) => {
  foreign = [];
  const origin = new URL(baseURL!).origin;
  await page.route(
    (url) => (url.protocol === 'http:' || url.protocol === 'https:') && url.origin !== origin,
    (route) => {
      foreign.push(route.request().url());
      return route.abort('blockedbyclient');
    },
  );
  await page.clock.install();
});
test.afterEach(() => {
  expect(foreign).toEqual([]);
});

test('the mouth and captions follow the voice events, not the text estimate', async ({ page }) => {
  await installFakeSpeech(page, { manual: true });
  await toQuestion(page);
  expect((await spoken(page)).at(-1)).toEqual({ type: 'speak', text: QUESTION, lang: 'en-US', voice: 'Fake English' });

  // No start event yet: nothing is marked and the mouth rests, although the estimate would
  // already be several words in (a muted line marks "Tell" on its first frame).
  for (let i = 0; i < 6; i++) {
    await page.clock.runFor(100);
    expect(await marked(page)).toEqual({ word: '', mouth: 'rest' });
  }

  // The audio starts and at once reports "want": the marker jumps there; the estimate says "Why".
  await fake(page).start();
  await fake(page).boundary(WANT);
  await page.clock.runFor(32);
  const atWant = await marked(page);
  expect(atWant.word).toBe('want');
  expect(atWant.mouth).not.toBe('rest');

  // Long past the end of the estimate, the line is still the voice's: not finished, not in the transcript.
  await page.clock.runFor(4000);
  expect(await marked(page)).toEqual({ word: '', mouth: 'rest' });
  await expect(transcriptItems(page)).toHaveCount(1); // the greeting only

  // Only the end event ends it. It was heard aloud, so the live region does not repeat it (Req 3.6).
  await fake(page).end();
  await expect(transcriptItems(page)).toHaveText([/Good evening/, QUESTION]);
  await expect(liveRegion(page)).toHaveText('');
});

test('sound off mid-line stops the audio, and captions and mouth carry the line to its end', async ({ page }) => {
  await installFakeSpeech(page, { manual: true });
  await toQuestion(page);
  await fake(page).start();
  await page.clock.runFor(300);

  await page.getByRole('button', { name: 'Ghost voice', pressed: true }).press('Enter');
  await expect(page.getByRole('button', { name: 'Ghost voice', pressed: false })).toBeVisible();
  expect((await speechLog(page)).map((e) => e.type).slice(-4)).toEqual(['speak', 'start', 'cancel', 'error']); // "interrupted"

  // The line goes on, muted, on the clock: marked words and mouth shapes until it ends.
  const words = new Set<string>();
  const mouths = new Set<string | null | undefined>();
  for (let i = 0; i < 20; i++) {
    await page.clock.runFor(100);
    const now = await marked(page);
    if (now.word) words.add(now.word);
    mouths.add(now.mouth);
  }
  expect(words.size).toBeGreaterThan(3);
  expect([...mouths].some((m) => m !== 'rest')).toBe(true);

  await page.clock.runFor(3000);
  await expect(transcriptItems(page)).toHaveText([/Good evening/, QUESTION]);
  await expect(liveRegion(page)).toHaveText(QUESTION); // not heard to the end, so it is announced
});

test('after a language switch with no line playing, the sound control says Spanish has no voice', async ({ page }) => {
  await installFakeSpeech(page, { variant: 'en-only', manual: true });
  await toQuestion(page);
  await fake(page).start();
  await fake(page).end(); // the question is over: no line plays now
  await expect(transcriptItems(page)).toHaveCount(2);
  const status = page.locator('.ge-sound-status');
  await expect(status).toHaveText('');
  const before = (await spoken(page)).length;

  await page.getByRole('button', { name: 'Español' }).press('Enter');
  await expect(status).toHaveText('No hay voz para este idioma.');
  expect(await spoken(page)).toHaveLength(before); // nothing new was spoken to find that out

  await page.getByRole('button', { name: 'English' }).press('Enter');
  await expect(status).toHaveText('');
});

// ---- Task 19b: the sound control's layout -------------------------------------------------------

/** Page-coordinate boxes (top, height, left) of what must never move when a reason comes or goes. */
const layout = (page: Page) =>
  page.evaluate(() =>
    Object.fromEntries(
      // The ghost's container, not its <svg>: the float (spec a task 37) moves the svg by transform, which is not layout.
      ['header', '.gd-ghost', '.ge-captions', '.ge-keyboard-field'].map((selector) => {
        const r = document.querySelector(selector)!.getBoundingClientRect();
        return [selector, [Math.round(r.top + window.scrollY), Math.round(r.height), Math.round(r.left)]];
      }),
    ),
  );

/** How the sound button looks (border shape and fill), and whether the reason copies stay invisible. */
const look = (page: Page) =>
  page.evaluate(() => {
    const button = getComputedStyle(document.querySelector('.ge-sound-button')!);
    const copies = [...document.querySelectorAll('.ge-sound-sizer')].map((s) => getComputedStyle(s).visibility);
    return {
      border: button.borderTopStyle,
      filled: button.backgroundColor !== 'rgba(0, 0, 0, 0)',
      hiddenCopies: copies.length === 3 && copies.every((v) => v === 'hidden'),
    };
  });

for (const width of [320, 1280]) {
  test(`at ${width} px, nothing moves when a sound reason appears or goes away`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await installFakeSpeech(page, { manual: true });
    await toSession(page);
    await page.clock.runFor(500); // the greeting waits for the voice to start
    const status = page.locator('.ge-sound-status');
    await expect(status).toHaveText('');
    const before = await layout(page);
    expect(await look(page)).toEqual({ border: 'solid', filled: true, hiddenCopies: true }); // on

    await page.clock.runFor(1600); // no start within 2 s: the voice failed
    await expect(status).toHaveText('The voice failed. Turn it on again.');
    expect(await layout(page)).toEqual(before);
    expect(await look(page)).toEqual({ border: 'dashed', filled: false, hiddenCopies: true }); // unavailable

    await page.getByRole('button', { name: 'Ghost voice' }).press('Enter'); // sound on again: the reason goes
    await expect(status).toHaveText('');
    expect(await layout(page)).toEqual(before);
    expect(await look(page)).toEqual({ border: 'solid', filled: true, hiddenCopies: true });
  });
}

for (const lang of ['en', 'es'] as const) {
  // In the Ghost Defense layout (interview with AI) the stage sits above the turn, so the field is
  // below the fold at 320x700: the question heading takes focus and is in view; the field is reachable.
  test(`at 320x700 in ${lang}, with a reason showing, the header is compact, nothing overflows, and the question is in view`, async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 700 });
    await installFakeSpeech(page, { manual: true });
    await toSession(page, { lang });
    await page.clock.runFor(2100); // the voice never starts: failed
    await expect(page.locator('.ge-sound-status')).toHaveText(
      lang === 'es' ? 'La voz falló. Vuelve a encenderla.' : 'The voice failed. Turn it on again.',
    );
    const heading = page.getByRole('heading', { level: 2, name: lang === 'es' ? 'Pregunta 1 de 4' : 'Question 1 of 4' });
    await expect(heading).toBeFocused();
    await expect(heading).toBeInViewport();

    const seen = await page.evaluate(() => ({
      scrollX: document.documentElement.scrollWidth > document.documentElement.clientWidth,
      soundTop: document.querySelector('.ge-sound-button')!.getBoundingClientRect().top,
      languageTops: [...document.querySelectorAll('.ge-language-button')].map((b) => b.getBoundingClientRect().top),
    }));
    expect(seen.scrollX).toBe(false);
    expect(seen.languageTops).toEqual([seen.soundTop, seen.soundTop]); // sound and language buttons in one row
    await page.locator('.ge-keyboard-field').scrollIntoViewIfNeeded();
    await expect(page.locator('.ge-keyboard-field')).toBeInViewport();
  });
}

// ---- Task 20 coverage: the voice per language, no voices, no API, and axe on those states --------

const WCAG = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'];
const STATES = [
  { variant: 'two-voices', lang: 'es', voice: 'es-MX:Fake Español', reason: '' },
  { variant: 'no-voices', lang: 'en', voice: undefined, reason: 'No voice for this language.' },
  { variant: 'no-api', lang: 'en', voice: undefined, reason: "This browser can't speak aloud." },
] as const;

for (const { variant, lang, voice, reason } of STATES) {
  test(`${variant} in ${lang}: the right voice or a muted line with its reason, no errors, no axe violations`, async ({ page }) => {
    const errors: string[] = [];
    page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
    page.on('pageerror', (e) => errors.push(e.message));
    await installFakeSpeech(page, { variant, manual: true });
    await toSession(page, { lang });

    if (voice) {
      await expect.poll(async () => (await spoken(page)).length).toBe(1);
      expect((await spoken(page)).map((e) => `${e.lang}:${e.voice}`)).toEqual([voice]); // the greeting's first part, in the right voice
      await endLine(page); // the greeting
      await expect(page.locator('.ge-captions')).toContainText('?');
      await endLine(page); // the question
    } else {
      expect(await speechLog(page).catch(() => [])).toEqual([]); // nothing reaches a speech API
      for (let i = 0; i < 4; i++) await page.clock.runFor(5000); // the muted greeting and question play to their end on the clock
    }
    await expect(page.locator('.ge-transcript-list li')).toHaveCount(2); // the answering screen, in either language
    await expect(page.locator('.ge-sound-status')).toHaveText(reason);

    await page.clock.resume(); // axe needs real timers
    for (const reducedMotion of ['no-preference', 'reduce'] as const) {
      await page.emulateMedia({ reducedMotion });
      const { violations } = await new AxeBuilder({ page }).withTags(WCAG).analyze();
      expect(violations.map((v) => `${reducedMotion}: ${v.id}`)).toEqual([]);
    }
    expect(errors).toEqual([]);
  });
}
