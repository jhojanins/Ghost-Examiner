import { kitMessages, type GhostPose, type Locale, type Viseme } from '@ghost-examiner/core';
import { useId, type CSSProperties, type Ref } from 'react';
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

/** The body's outline: a rounded crown, a slight flare and a four-lobe wavy hem (v2). */
const BODY =
  'M36,252 C38,210 39,160 40,116 C42,66 78,36 120,36 C162,36 198,66 200,116 C201,160 202,210 204,252 Q190,276 172,258 Q156,278 138,260 Q120,278 102,260 Q84,278 68,258 Q50,276 36,252 Z';
/**
 * The ghost examiner (design §5.3): a pure SVG view of a GhostPose. Expression and blink are
 * exposed as data attributes; Ghost.css turns them into transforms on <g> elements. The float
 * moves a wrapper <div>, not the <svg> (design §5.3, phase 2); the wrapper also carries the float
 * as `--ge-float`, so the contact shadow can shrink as the ghost rises (batch 6).
 */
export function Ghost({ pose, locale, ref }: GhostProps) {
  const gradientId = `ge-body-${useId().replace(/[^a-zA-Z0-9_-]/g, '')}`;
  const label = kitMessages[locale][`ghost.label.${pose.expression}`];
  const style = { transform: floatTransform(pose.float), '--ge-float': String(Math.round(pose.float * 100) / 100) } as CSSProperties;
  return (
    <div className="ge-ghost-float" style={style}>
      <svg
        ref={ref}
        className="ge-ghost"
        viewBox="0 0 240 300"
        role="img"
        aria-label={label}
        data-expression={pose.expression}
        data-activity={pose.activity}
        data-blink={pose.blink}
      >
        <defs>
          <linearGradient id={gradientId} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" stopColor={WHITE} />
            <stop offset="0.55" stopColor={MINT} />
            <stop offset="1" stopColor={MINT_DARK} />
          </linearGradient>
          {/* Volume: light from the upper left, the far edges a little deeper. */}
          <radialGradient id={`${gradientId}-light`} cx="0.4" cy="0.3" r="0.8">
            <stop offset="0" stopColor={WHITE} stopOpacity="0.9" />
            <stop offset="0.45" stopColor={WHITE} stopOpacity="0" />
            <stop offset="0.8" stopColor={MINT_DARK} stopOpacity="0" />
            <stop offset="1" stopColor={MINT_DARK} stopOpacity="0.75" />
          </radialGradient>
          {/* Ghost v3: a soft glow around the figure; Ghost.css brightens it slowly while the ghost speaks. */}
          <radialGradient id={`${gradientId}-halo`}>
            <stop offset="0.35" stopColor={WHITE} stopOpacity="0.16" />
            <stop offset="1" stopColor={WHITE} stopOpacity="0" />
          </radialGradient>
          <radialGradient id={`${gradientId}-shadow`}>
            <stop offset="0" stopColor={MINT_DARK} stopOpacity="0.55" />
            <stop offset="1" stopColor={MINT_DARK} stopOpacity="0" />
          </radialGradient>
        </defs>
        {/* Soft light on the floor below; Ghost.css shrinks it as the ghost floats up. */}
        <g className="ge-shadow" aria-hidden="true">
          <ellipse cx="120" cy="286" rx="78" ry="10" fill={`url(#${gradientId}-shadow)`} />
        </g>
        <g className="ge-halo" aria-hidden="true">
          <ellipse cx="120" cy="150" rx="118" ry="140" fill={`url(#${gradientId}-halo)`} />
        </g>
        <g className="ge-figure">
          {/* Ghost v3: a slow idle sway of the whole figure, inside the activity tilt and lean. */}
          <g className="ge-sway">
            {/* A faint edge glow: a thin, see-through stroke behind the body. */}
            <path d={BODY} fill="none" stroke={WHITE} strokeWidth="5" strokeOpacity="0.14" strokeLinejoin="round" />
            <path data-part="body" fill={`url(#${gradientId})`} d={BODY} />
            <path d={BODY} fill={`url(#${gradientId}-light)`} />
            {/* Cloth folds: three soft lines toward the hem. */}
            <g data-part="folds" className="ge-folds" fill="none" stroke={MINT_DARK} strokeWidth="2.5" strokeLinecap="round">
              <path d="M66,206 Q72,230 68,254" />
              <path d="M104,222 Q108,242 104,258" />
              <path d="M140,230 Q137,246 140,258" />
            </g>
            <g data-part="brows" stroke={INK} strokeWidth="5.5" strokeLinecap="round" fill="none">
              <g className="ge-brow ge-brow-left">
                <path d="M81,77 Q94,72.5 107,75" />
              </g>
              <g className="ge-brow ge-brow-right">
                <path d="M133,75 Q146,72.5 159,77" />
              </g>
            </g>
            <g data-part="eye-left" className="ge-eye">
              <g className="ge-gaze">
                <g className="ge-eye-lid">
                  <ellipse cx="95" cy="108" rx="6.5" ry="8.5" fill={INK} />
                  <circle cx="97.5" cy="104.5" r="2.2" fill={WHITE} />
                </g>
              </g>
            </g>
            <g data-part="eye-right" className="ge-eye">
              <g className="ge-gaze">
                <g className="ge-eye-lid">
                  <ellipse cx="145" cy="108" rx="6.5" ry="8.5" fill={INK} />
                  <circle cx="147.5" cy="104.5" r="2.2" fill={WHITE} />
                </g>
              </g>
            </g>
            <g data-part="glasses">
              <GlassesFrame color={INK} width={8} />
              <GlassesFrame color={GLASSES} width={4} />
            </g>
            {/* A tiny glint on each frame's upper left; Ghost.css brightens it now and then, slowly. */}
            <g className="ge-glint" fill="none" stroke={WHITE} strokeWidth="2.6" strokeLinecap="round" aria-hidden="true">
              <path d="M77.5,101 Q79.5,94.5 85.5,91.5" />
              <path d="M127.5,101 Q129.5,94.5 135.5,91.5" />
            </g>
            <g data-part="mouth" className="ge-mouth">
              {/* Drawn 1.45 times larger around the mouth's center, so each shape reads clearly at 160 px (v3). */}
              <g transform="translate(120 151) scale(1.45) translate(-120 -151)">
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
            </g>
            <g data-part="bowtie" fill={BOWTIE} stroke={INK} strokeWidth="2" strokeLinejoin="round">
              <path d="M120,184 L95,171 Q92,184 95,197 Z" />
              <path d="M120,184 L145,171 Q148,184 145,197 Z" />
              <path d="M100,178 L111,183 M100,190 L111,185 M140,178 L129,183 M140,190 L129,185" fill="none" strokeWidth="1.2" />
              <rect x="113" y="177" width="14" height="14" rx="3.5" />
            </g>
            {/* The lower mitten sits behind the board; only its thumb comes over the front edge. */}
            <g data-part="hand-back" fill={MINT} stroke={INK} strokeWidth="1.8" strokeLinejoin="round">
              <path d="M148,214 C147,204 157,199 166,202 L176,206 L174,226 C163,230 149,225 148,214 Z" />
            </g>
            {/* Held at the lower right, tilted a little: a hardboard with a metal clip and a sheet. */}
            <g data-part="clipboard" transform="rotate(-6 186 190)" stroke={INK} strokeLinejoin="round">
              <rect x="158" y="150" width="56" height="78" rx="5" fill={GLASSES} strokeWidth="2" />
              <rect x="163" y="160" width="46" height="63" rx="1.5" fill={WHITE} strokeWidth="1" />
              <path d="M169,172 H192" fill="none" strokeWidth="2.2" strokeLinecap="round" />
              <path d="M169,182 H203 M169,191 H203 M169,200 H197 M169,209 H201" fill="none" strokeWidth="1.2" strokeLinecap="round" />
              <rect x="196" y="167" width="8" height="8" rx="1.5" fill="none" strokeWidth="1.2" />
              <path d="M197.5,171 L199.5,173.5 L203,168.5" fill="none" strokeWidth="1.4" strokeLinecap="round" />
              {/* The clip: a plate with a hanging ring. */}
              <rect x="173" y="144" width="26" height="12" rx="3" fill={MINT} strokeWidth="2" />
              <circle cx="186" cy="146" r="2.5" fill={GLASSES} strokeWidth="1.5" />
            </g>
            <g data-part="hands" fill={MINT} stroke={INK} strokeWidth="1.8" strokeLinejoin="round">
              {/* Thumb of the lower hand, over the board's front edge. */}
              <path d="M152,211 C154,204 164,202 169,207 C172,211 168,216 161,216 C156,216 152,214 152,211 Z" />
              {/* Upper hand at the side, fingers wrapped round the edge. */}
              <path d="M207,160 C215,158 221,166 219,176 C218,184 211,188 206,184 L204,176 C202,170 202,162 207,160 Z" />
              <path d="M209,171 Q213,172 214,176" fill="none" strokeWidth="1.2" strokeLinecap="round" />
            </g>
          </g>
        </g>
        {/* Listening and thinking looks (batch 2): static marks that fade in, never move or flash. */}
        {/* They sit on the page background, so they take the app's accent color (Ghost.css), not ink. */}
        <g data-part="listening" className="ge-listening" fill="none" strokeWidth="4.5" strokeLinecap="round" aria-hidden="true">
          <path d="M27,95 Q17,110 27,125" />
          <path d="M16,86 Q2,110 16,134" />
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
