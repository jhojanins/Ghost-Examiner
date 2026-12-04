# Ghost Examiner

A reusable **skeleton kit** for face-to-face practice conversations with a calm, animated ghost examiner, plus **two apps** built only from it. Built solo by a student for **Kiroween 2026**, category **Skeleton Crew** (also entered for **Best Student**).

**Live demo:** https://ghost-examiner-kit.netlify.app

## The skeleton and the two apps

| Part | Folder | What it is |
|---|---|---|
| **Kit (the skeleton)** | [`packages/`](packages/) | Reusable for any "examiner" conversation |
| ↳ core | [`packages/core`](packages/core) | Pure TypeScript, no React, no DOM: question engine, input contract, speech timeline, ghost pose, i18n, LLM provider interface, prompt templates and output guards |
| ↳ web | [`packages/web`](packages/web) | Browser side, no React: Web Speech voice in and out, session runtime, file parsing, the proxy provider |
| ↳ ui | [`packages/ui`](packages/ui) | React: the SVG ghost with lip-synced captions, inputs, inline confirmation, consent and privacy screens |
| App | [`apps/ghost-interview`](apps/ghost-interview) | Job-interview practice |
| App | [`apps/ghost-defense`](apps/ghost-defense) | Defend your own thesis or project: the ghost questions you about your file and quotes it |

The two apps differ only by configuration and content. The LLM proxy is a Netlify Edge Function in [`netlify/`](netlify/).

## Try it in 30 seconds

1. Open the [live demo](https://ghost-examiner-kit.netlify.app) and choose **Ghost Defense**.
2. Pick **Voice conversation** (the ghost asks aloud, then listens) or **Type**.
3. Accept the privacy notice, then upload a `.txt` or `.md` file, or press **Sample in English** / **Ejemplo en español**.
4. Check the preview, press **Start**, and choose **Continue offline (demo)** or **Continue with AI**.
5. Answer. Your words are shown first; nothing is sent until you press **Send**.

Use fictional files. The samples are fictional.

## Honest status

| Feature | Status |
|---|---|
| Ghost Interview | Works. Feedback is a **keyword-based demo evaluator**, not AI, and is labeled as such. |
| Ghost Defense, offline | Works with no key: questions and replies come from simple rules on your device, labeled "Demo mode". |
| Ghost Defense, AI | Works through our proxy with **Google Gemini** (and **Groq** as an automatic fallback), only after an explicit consent screen. On their free tiers, the content may be used to improve their products and **humans may read it**. |
| Labels | Every screen says whether replies come from AI, the demo rules, or a mix. Quotes are shown only if they are found in your file. |
| Ghost voice and captions | Local browser voices, live captions, mouth synced to the words, full muted mode. |
| Voice answers | Browser speech recognition. Verified by hand: **Brave on macOS** (the ghost speaks; Brave blocks recognition, so typing is used). Chrome and Safari: covered by automated tests in Chromium with fake speech APIs; a hand check in real Chrome and Safari is **not logged yet**. |
| Languages | English and Spanish, everywhere. |

### Known limits

- **PDF and Word (.docx) are not supported yet** (what's next). Use a text (`.txt`) or Markdown (`.md`) file, or paste the text.
- **Brave blocks speech recognition.** The app says so and falls back to typing.
- **Free-tier rate limits.** When Gemini is busy, the proxy asks Groq once (if the owner set a Groq key); when both fail, that turn is answered by the demo rules and labeled; after two failed turns in a row the rest of the session is demo.
- **Two AI services.** An AI answer may come from Google Gemini or, as a fallback, from Groq (free tiers of both; humans may read what they receive). The labels say AI either way; which one answered is only in the proxy's response header and log.
- **Practice only.** Feedback is never a grade or a hiring or academic verdict.
- **Morse input** was designed (spec c) but postponed; it is not in the apps.

## Accessibility and privacy

- No time limits. Typed answers are always shown and **confirmed by you** (Send) before they are evaluated.
- **Send after a pause** (Voice conversation only): your live words are shown while you speak; after a pause (default 4 s, adjustable 2 to 10 s, or Off) a visible "Sending in 3…" countdown with **Cancel** runs before sending. Speaking again cancels it, fewer than 2 words are never sent, and saying nothing never times out.
- At least two input methods per question (typing always works); everything works by keyboard; WCAG 2.2 AA, checked with axe in English and Spanish, with reduced motion on and off.
- The microphone is used only when you press the voice button, or after each question if you chose Voice conversation; you can turn it off at any time.
- Demo mode sends nothing. In AI mode, only excerpts of your file (at most 6,000 characters per request) and your confirmed answers go to Google Gemini (or Groq when Gemini is busy) through our proxy. Nothing is stored: no accounts, no server-side storage, no tracking. The proxy logs only the task, status codes, latency and which provider answered.
- The proxy has a rate limit, a daily cap and a kill switch, and never sends the API key to the browser.

## Run it locally

You need Node.js 24 or newer and pnpm 12 (the version is pinned in `package.json`).

```sh
pnpm install                          # install everything
pnpm --filter ghost-interview dev     # Ghost Interview at http://localhost:5173/interview/
pnpm --filter ghost-defense dev       # Ghost Defense at http://localhost:5173/defense/
pnpm build                            # build the whole site into dist/ (and scan it for keys)
```

Run one dev server at a time. Locally, Ghost Defense's AI mode has no proxy and falls back to demo.

Checks (all single-shot):

```sh
pnpm typecheck                        # TypeScript in every package, app and the Edge Function
pnpm lint                             # ESLint
pnpm test                             # unit and property-based tests (Vitest + fast-check)
pnpm exec playwright install chromium # once, before the first e2e run
pnpm e2e                              # end-to-end tests with fake speech APIs, axe and a network guard
```

The **GitHub Pages mirror** (backup) has no proxy: there, "Continue with AI" falls back to labeled demo mode.

## How it was built with Kiro

Spec-driven, with steering, skills, a hook and the Playwright MCP server. See [`docs/KIRO_USAGE.md`](docs/KIRO_USAGE.md), [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md), [`.kiro/specs/`](.kiro/specs/), [`.kiro/steering/`](.kiro/steering/), [`.kiro/skills/`](.kiro/skills/) and [`.kiro/hooks/`](.kiro/hooks/). Deploying: [`docs/DEPLOY.md`](docs/DEPLOY.md).

## License

[MIT](LICENSE).
