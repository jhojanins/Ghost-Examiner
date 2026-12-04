---
name: ghost-visual-polish
description: Visual design rules for Ghost Examiner (landing page, ghost-defense, ghost-interview): mood, one accent per app, system type scale, 8 px spacing, button and card styles, status chips, calm motion that stops with Pause motion or prefers-reduced-motion, and screenshot checks at 360, 768 and 1280 px. Use when changing styles, layout, the landing page, or any visual polish.
---

# Ghost visual polish

## Art direction (v2): a quiet candle-lit examination room at night
- Deep ink-blue background (`--bg-start` to `--bg-end`), a very soft radial glow behind the ghost, a faint fog/noise texture in CSS only (tiny inline SVG data URI or gradients; no external files).
- Calm, slightly serious, uncanny but never scary. The ghost is the hero; everything else supports it.
- ONE accent per app: mint `#7ff5d4` for Interview, amber `#ffd27a` for Defense. Use it sparingly: the primary action, chips, focus, and thin 1 px borders at low opacity. The landing uses each accent only on its own app card.
- Primary cards get a subtle inner glow (inset shadow in the accent at very low opacity).

## Type
- One system font stack (`system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif`). No external fonts, no CDN (privacy: no third-party requests).
- Headlines: large, tight, confident: weight 650 to 700, letter-spacing -0.01em, line height 1.15 to 1.25. Display `clamp(2.25rem, 7vw, 3.5rem)`, title `1.375rem` to `1.5rem`.
- Body 17 to 18 px (`1.0625rem` to `1.125rem`), line height 1.6; caption `0.875rem`. Text columns at most ~65ch.
- One hero idea per screen; strong hierarchy, generous whitespace.

## Space and layout
- 8 px grid: spacing tokens `--space-1` (8 px) to `--space-6` (48 px). Half steps (4 px) only inside controls.
- One card radius (`--radius`, 12 px) and one card padding (`--space-3`, `--space-4` on wide screens).
- Content centered in a readable column. One clear primary action per screen (`ge-button--primary`); everything else secondary or quiet.
- No wall of text: one short paragraph per card, lists for steps.

## Components
- Buttons: primary (accent fill), secondary (accent border, the default `ge-button`), quiet (`ge-button--quiet`, no border, underlined on hover). All >= 44 px tall, >= 24 px targets everywhere.
- Focus ring: 3 px accent outline with 2 px offset; >= 3:1 against every background it can sit on.
- Cards: `--surface` fill with a subtle top gradient, 1 px `--panel-edge` border (>= 3:1 on the page, checked by `edge-contrast.ts`), a soft shadow, and a lift on hover/focus (translateY(-2px), under 150 ms, off with reduced motion). An accent border at low opacity may sit on top, never in place of the 3:1 edge.
- Status chips (AI / Demo / Mixed, Preview): a pill with a border and a text label. Never color alone, never red, never blinking.

## Motion
- Gentle fades and short slides (<= 8 px), under 250 ms, ease-out. A ghost entrance fade, a staggered reveal on the landing page (each item <= 250 ms; the whole sequence under 1 s).
- ALL of it is off with `prefers-reduced-motion: reduce` and, in the apps, with Pause motion (the ghost's `data-reduced-motion='true'` is the hook: `:root:has(.ge-ghost[data-reduced-motion='true'])`).
- Never `transition: all`. Only opacity and transform.

## Never
- Time pressure visuals: countdowns, progress bars that drain, urgent reds. One owner exception (2026-12-03): the "Sending in 3…" countdown with Cancel before a pause-send in Voice conversation; keep it calm and still (no draining ring, no red).
- Flashing or strobing, auto-play audio, scoring theatrics (big scores, confetti, pass/fail stamps).

## Accessibility
- AA contrast everywhere (project rule: text >= 4.5:1 even when large). Recompute any new color pair and note it in a CSS comment.
- Mobile-first, works down to 360 px (and 320 px without horizontal scroll). Keyboard order follows the visual order.
- Existing e2e axe runs stay green; no test ids or roles change for styling.

## Check
- Self-critique loop, at most 3 rounds: Playwright screenshots at 360, 768 and 1280 px of each changed screen, defects listed against the batch rubric, fixed, repeated.
- Playwright screenshots at 360, 768 and 1280 px of each changed screen. Look for overflow, crowding, focus rings cut off, and contrast over gradients.
- Before/after shots of the main screens go in `docs/screenshots/`.
