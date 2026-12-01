import { kitMessages, type GhostPose, type Locale, type Viseme } from '@ghost-examiner/core';
import { useId, type Ref } from 'react';
import './Ghost.css';

export interface GhostProps {
  pose: GhostPose;
  locale: Locale;
  /** From `useGhostPose`, which animates blink and mouth through it. */
  ref?: Ref<SVGSVGElement>;
}

// Palette (design §5.3, Req 3.11). No purple anywhere.
const INK = '#0b1020'; // eyes, brows, mouth, outlines
const GLASSES = '#e8a13a';
const BOWTIE = '#e8892f';
const MINT = '#e3fbf4';
const MINT_DARK = '#a9e8d6';
const WHITE = '#ffffff';
/** Pixels at the top and bottom of the float (Req 3.10): gentle. */
const FLOAT_PX = 4;
/** The wrapper's transform for a pose's float; positive float is up. Rounded so most frames repeat a value. */
export function floatTransform(float: number): string {
  return `translateY(${-Math.round(float * FLOAT_PX * 10) / 10}px)`;
}

/**
 * One pre-drawn path per viseme; only the active one is visible (no path morphing).
 * None of them curves up at the corners: the examiner never smiles.
 */
const MOUTHS: Record<Viseme, { d: string; filled: boolean; ring?: boolean }> = {
  rest: { d: 'M107,150 Q120,147.5 133,150', filled: false }, // flat, a touch serious
  A: { d: 'M111,145 C111,139 129,139 129,145 C129,156 125,162 120,162 C115,162 111,156 111,145 Z', filled: true }, // tall and open
  E: { d: 'M105,147.5 Q120,143 135,147.5 Q120,154 105,147.5 Z', filled: true }, // the widest, and shallow: level corners
  O: { d: 'M112,151 A8,9 0 1,0 128,151 A8,9 0 1,0 112,151 Z', filled: true }, // a full round opening
  U: { d: 'M115.5,151 A4.5,5 0 1,0 124.5,151 A4.5,5 0 1,0 115.5,151 Z', filled: false, ring: true }, // a small pucker: a ring, not a hole
  MBP: { d: 'M110,149 Q120,152.5 130,149 M112,152 Q120,155 128,152', filled: false }, // lips pressed: two lines
  FV: { d: 'M111,148 Q120,144 129,148 L129,153 Q120,156 111,153 Z M113,147.6 H127 V150.4 H113 Z', filled: true }, // upper teeth on the lower lip: a light band (even-odd hole)
};

/** Round frames, bridge and temples; drawn twice so the orange gets a 2 px dark edge. */
function GlassesFrame({ color, width }: { color: string; width: number }) {
  return (
    <g fill="none" stroke={color} strokeWidth={width} strokeLinecap="round">
      <circle cx="95" cy="108" r="19" />
      <circle cx="145" cy="108" r="19" />
      <path d="M114,106 Q120,100 126,106" />
      <path d="M76,104 L58,98" />
      <path d="M164,104 L182,98" />
    </g>
  );
}

/**
 * The ghost examiner (design §5.3): a pure SVG view of a GhostPose. Expression and blink are
 * exposed as data attributes; Ghost.css turns them into transforms on <g> elements. The float
 * moves a wrapper <div>, not the <svg> (design §5.3, phase 2).
 */
export function Ghost({ pose, locale, ref }: GhostProps) {
  const gradientId = `ge-body-${useId().replace(/[^a-zA-Z0-9_-]/g, '')}`;
  const label = kitMessages[locale][`ghost.label.${pose.expression}`];

  return (
    <div className="ge-ghost-float" style={{ transform: floatTransform(pose.float) }}>
      <svg
        ref={ref}
        className="ge-ghost"
        viewBox="0 0 240 280"
        role="img"
        aria-label={label}
        data-expression={pose.expression}
        data-activity={pose.activity}
        data-blink={pose.blink}
      >
        <defs>
          <linearGradient id={gradientId} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" stopColor={WHITE} />
            <stop offset="0.6" stopColor={MINT} />
            <stop offset="1" stopColor={MINT_DARK} />
          </linearGradient>
        </defs>

        {/* Rounded top and a three-lobe hem. */}
        <path
          data-part="body"
          fill={`url(#${gradientId})`}
          d="M38,250 L38,116 C38,66 76,36 120,36 C164,36 202,66 202,116 L202,250 Q175,276 147,250 Q120,276 93,250 Q65,276 38,250 Z"
        />

        <g data-part="brows" stroke={INK} strokeWidth="4" strokeLinecap="round">
          <g className="ge-brow ge-brow-left">
            <path d="M83,76 L107,76" />
          </g>
          <g className="ge-brow ge-brow-right">
            <path d="M133,76 L157,76" />
          </g>
        </g>

        <g data-part="eye-left" className="ge-eye">
          <g className="ge-eye-lid">
            <ellipse cx="95" cy="108" rx="6" ry="8" fill={INK} />
          </g>
        </g>
        <g data-part="eye-right" className="ge-eye">
          <g className="ge-eye-lid">
            <ellipse cx="145" cy="108" rx="6" ry="8" fill={INK} />
          </g>
        </g>

        <g data-part="glasses">
          <GlassesFrame color={INK} width={8} />
          <GlassesFrame color={GLASSES} width={4} />
        </g>

        <g data-part="mouth" className="ge-mouth">
          {(Object.keys(MOUTHS) as Viseme[]).map((viseme) => {
            const { d, filled, ring } = MOUTHS[viseme];
            return (
              <path
                key={viseme}
                data-viseme={viseme}
                d={d}
                visibility={viseme === pose.viseme ? 'visible' : 'hidden'}
                fill={filled ? INK : 'none'}
                fillRule="evenodd"
                stroke={INK}
                strokeWidth={filled ? '2' : ring ? '3' : '3.5'}
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            );
          })}
        </g>

        <g data-part="bowtie" fill={BOWTIE} stroke={INK} strokeWidth="2" strokeLinejoin="round">
          <path d="M120,182 L96,170 L96,194 Z" />
          <path d="M120,182 L144,170 L144,194 Z" />
          <rect x="113" y="175" width="14" height="14" rx="3" />
        </g>

        {/* Held at the lower right, tilted a little; it reaches past the body onto the scene. */}
        <g data-part="clipboard" transform="rotate(-6 186 188)" stroke={INK} strokeLinejoin="round">
          <rect x="158" y="150" width="56" height="76" rx="5" fill={MINT_DARK} strokeWidth="2" />
          <rect x="164" y="160" width="44" height="60" rx="2" fill={WHITE} strokeWidth="1" />
          <path d="M170,174 H202 M170,184 H202 M170,194 H196 M170,204 H200" fill="none" strokeWidth="1.2" />
          <rect x="176" y="144" width="20" height="10" rx="2" fill={GLASSES} strokeWidth="2" />
        </g>

        <g data-part="hands" fill={MINT} stroke={INK} strokeWidth="1.8" strokeLinejoin="round">
          {/* Lower hand under the clipboard, thumb over its front edge. */}
          <path d="M150,212 C150,203 160,200 168,204 L174,208 C177,211 175,216 171,216 L170,222 C162,226 150,222 150,212 Z" />
          <path d="M166,207 C170,203 176,205 175,210" fill="none" />
          {/* Upper hand at the side, holding it steady. */}
          <path d="M206,160 C214,158 220,166 218,176 C217,184 210,188 205,184 L203,176 C201,170 201,162 206,160 Z" />
        </g>
        {/* Listening and thinking looks (batch 2): static marks that fade in, never move or flash. */}
        {/* They sit on the page background, so they take the app's accent color (Ghost.css), not ink. */}
        <g data-part="listening" className="ge-listening" fill="none" strokeWidth="4.5" strokeLinecap="round" aria-hidden="true">
          <path d="M29,95 Q19,110 29,125" />
          <path d="M18,86 Q4,110 18,134" />
        </g>
        <g data-part="thinking" className="ge-thinking" aria-hidden="true">
          <circle cx="178" cy="42" r="4.5" />
          <circle cx="191" cy="30" r="5.5" />
          <circle cx="206" cy="16" r="6.5" />
        </g>
      </svg>
    </div>
  );
}
