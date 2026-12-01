---
name: ghost-visual-polish
description: Visual design rules for Ghost Examiner (landing page, ghost-defense, ghost-interview): mood, one accent per app, system type scale, 8 px spacing, button and card styles, status chips, calm motion that stops with Pause motion or prefers-reduced-motion, and screenshot checks at 360, 768 and 1280 px. Use when changing styles, layout, the landing page, or any visual polish.
---

# Ghost visual polish

## Mood
- Calm, slightly serious, uncanny but never scary.
- Dark, quiet background. ONE accent per app: mint `#7ff5d4` for Interview, amber `#ffd27a` for Defense. The landing page uses each accent only on its own app card.
- The ghost is the hero. Everything else supports it: no competing illustrations or loud decoration.

## Type
- One system font stack (`system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif`). No external fonts, no CDN (privacy: no third-party requests).
- Scale (tokens in `packages/ui/src/tokens.css`): display `clamp(2rem, 6vw, 3rem)`, title `1.375rem`, body `1rem`, caption `0.875rem` (never below; captions of the ghost keep their own size).
- Line height 1.5 for body, 1.2 for display. Text columns at most ~65ch.

## Space and layout
- 8 px grid: spacing tokens `--space-1` (8 px) to `--space-6` (48 px). Half steps (4 px) only inside controls.
- One card radius (`--radius`, 12 px) and one card padding (`--space-3`, `--space-4` on wide screens).
- Content centered in a readable column. One clear primary action per screen (`ge-button--primary`); everything else secondary or quiet.
- No wall of text: one short paragraph per card, lists for steps.

## Components
- Buttons: primary (accent fill), secondary (accent border, the default `ge-button`), quiet (`ge-button--quiet`, no border, underlined on hover). All >= 44 px tall, >= 24 px targets everywhere.
- Focus ring: 3 px accent outline with 2 px offset; >= 3:1 against every background it can sit on.
- Cards: `--surface` fill with a subtle top gradient, 1 px `--panel-edge` border (>= 3:1 on the page, checked by `edge-contrast.ts`).
- Status chips (AI / Demo / Mixed, Preview): a pill with a border and a text label. Never color alone, never red, never blinking.

## Motion
- Gentle fades and short slides (<= 8 px), under 250 ms, ease-out. A ghost entrance fade, a staggered reveal on the landing page (each item <= 250 ms; the whole sequence under 1 s).
- ALL of it is off with `prefers-reduced-motion: reduce` and, in the apps, with Pause motion (the ghost's `data-reduced-motion='true'` is the hook: `:root:has(.ge-ghost[data-reduced-motion='true'])`).
- Never `transition: all`. Only opacity and transform.

## Never
- Time pressure visuals: countdowns, progress bars that drain, urgent reds.
- Flashing or strobing, auto-play audio, scoring theatrics (big scores, confetti, pass/fail stamps).

## Accessibility
- AA contrast everywhere (project rule: text >= 4.5:1 even when large). Recompute any new color pair and note it in a CSS comment.
- Mobile-first, works down to 360 px (and 320 px without horizontal scroll). Keyboard order follows the visual order.
- Existing e2e axe runs stay green; no test ids or roles change for styling.

## Check
- Playwright screenshots at 360, 768 and 1280 px of each changed screen. Look for overflow, crowding, focus rings cut off, and contrast over gradients.
- Before/after shots of the main screens go in `docs/screenshots/`.
