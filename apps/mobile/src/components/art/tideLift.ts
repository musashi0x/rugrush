/**
 * Motion curves for a tab change: the sea washes straight up the screen like a wave running up a
 * beach, and drains back. One `tide` value drives all of it:
 *  - 0 to 1, the run-up: the line of foam along the top of the dock draws back, then the water
 *    shoots out and runs up the screen behind it, fast at first and slowing into its highest point;
 *  - 1 to 2, the backwash: the water slides back down to the dock, leaving a wet sheen on the
 *    screen behind it, and its edge settles back where it lies at rest.
 * 0 and 2 are both rest, so a finished tide never has to be reset.
 *
 * These are worklets: the dock and the stage call them from their animated styles. A worklet may
 * only call helpers declared above it (see workletOrder.test.js).
 */

/** The edge draws back over [0, DRAW_END); the water starts out at UP_START. */
const DRAW_END = 0.22;
const UP_START = 0.16;
/** How far the water's edge draws back into the dock, in dp, before it runs, and as it comes home. */
const DIP = 8;
const SETTLE = 5;
/** Of the backwash: the water is home by BACK_END, the dock settles from SETTLE_FROM. */
const BACK_END = 0.88;
const SETTLE_FROM = 0.8;
/** The run-up's fastest slope (runUpShape' at its peak), to scale the icon's stretch by. */
const RUN_UP_TOP_SPEED = 1.5396;
/** Of one idle lap: where the edge is highest. */
const LAP_PEAK = 0.4;
const WET = 0.45;
/**
 * The tide at which the screen is fully hidden on the way up: it is swapped from here, while the
 * water is still running up, so the sea never has to wait at the top.
 */
export const COVER_TIDE = 0.82;
/** The stage fades out between these heights of the water. */
const VEIL_FROM = 0.55;
const VEIL_TO = 0.9;
/** Room left between the top of the screen and the foam at the water's highest. */
const TOP_ROOM = 56;
/** Squash of the tapped icon as the sea draws back, and stretch as the water shoots out. */
const SQUASH = 0.14;
const STRETCH = 0.16;
/** The tapped icon floats this many dp up as the water rushes out; each tab further away less. */
const BOB = 16;
const BOB_FALLOFF = 4;
const BOB_MIN = 4;
/** Icons beside the tapped one tip away from it by up to this many degrees. */
const TILT = 9;
/** How far the screen sinks back under the water, and how dark it gets. */
const SINK_SCALE = 0.04;
const SINK_Y = 20;
const DIM = 0.3;

function clamp01(value: number): number {
  'worklet';
  return Math.min(1, Math.max(0, value));
}

function smoothstep(edge0: number, edge1: number, value: number): number {
  'worklet';
  const t = clamp01((value - edge0) / (edge1 - edge0));
  return t * t * (3 - 2 * t);
}

/**
 * The water's edge lapping at the dock while nothing is happening, `u` (0-1) of the way through
 * one lap: 0 at rest, 1 at the top of the lap; it runs up quicker than it slides back.
 */
export function lap(u: number): number {
  'worklet';
  const t = u - Math.floor(u);
  return t < LAP_PEAK ? smoothstep(0, LAP_PEAK, t) : 1 - smoothstep(LAP_PEAK, 1, t);
}

/**
 * The shape of the run-up, `v` (0-1) of the way through it: it leaves the dock from rest, is
 * fastest a little before halfway, and spends the longer second half slowing into the top.
 */
function runUpShape(v: number): number {
  'worklet';
  const u = clamp01(v);
  return 1 - (1 - u) * (1 - u) * (1 + 2 * u - u * u);
}

/** The run-up, 0-1 of the way up the screen, at `tide` (0-1). */
function runUp(tide: number): number {
  'worklet';
  return runUpShape((tide - UP_START) / (1 - UP_START));
}

/** The backwash `w` (0-1) of the way through: easing off the top, sliding home, easing in. */
function drain(w: number): number {
  'worklet';
  return 1 - smoothstep(0, BACK_END, w);
}

/**
 * Everything the tide shows at `tide` (0-2): `front`, how far up the screen the water has run
 * (0 at the top of the dock, 1 its highest); `dip`, dp its edge has drawn back below where it
 * lies at rest; `wet`, the opacity of the wet sheen just above the draining water.
 */
export function swash(tide: number): { front: number; dip: number; wet: number } {
  'worklet';
  if (tide <= 0 || tide >= 2) return { front: 0, dip: 0, wet: 0 };
  if (tide <= 1) {
    return {
      front: runUp(tide),
      dip: tide < DRAW_END ? DIP * Math.sin((Math.PI * tide) / DRAW_END) : 0,
      wet: 0,
    };
  }
  const w = tide - 1;
  return {
    front: drain(w),
    dip: w > SETTLE_FROM ? SETTLE * Math.sin((Math.PI * (w - SETTLE_FROM)) / (1 - SETTLE_FROM)) : 0,
    wet: WET * smoothstep(0, 0.06, w) * (1 - smoothstep(0.3, 0.85, w)),
  };
}

/**
 * How hard the water is running at `tide` (0-2), up the screen or back down it: 0 still, 1 the
 * run-up at its fastest. It churns the foam and sets the water's surface flowing.
 */
export function surge(tide: number): number {
  'worklet';
  if (tide <= 0 || tide >= 2) return 0;
  const h = 0.004;
  const slope = Math.abs(swash(tide + h).front - swash(tide - h).front) / (2 * h);
  return clamp01(slope / (RUN_UP_TOP_SPEED / (1 - UP_START)));
}

/**
 * Where a new run-up starts when a tab is tapped at `tide`: carry on if the water is still running
 * up; if it is draining, the point of the run-up at the same height, so it turns around where it
 * is; once it is home, a fresh tide.
 */
export function riseFrom(tide: number): number {
  'worklet';
  if (tide <= 1) return Math.max(0, tide);
  const front = swash(tide).front;
  if (front <= 0) return 0;
  // The run-up only ever rises, so halve the way in to the point at that height
  let low = 0;
  let high = 1;
  for (let i = 0; i < 24; i++) {
    const mid = (low + high) / 2;
    if (runUpShape(mid) < front) low = mid;
    else high = mid;
  }
  return UP_START + ((low + high) / 2) * (1 - UP_START);
}

/** How far up the screen, in dp, the water runs from the dock's top edge `barTop` dp down it. */
export function washReach(barTop: number): number {
  'worklet';
  return Math.max(0, barTop - TOP_ROOM);
}

/**
 * Scale of the tapped icon: squashed as the sea draws back, stretched as the water shoots out,
 * and its own shape again as the water slows near the top and all the way back.
 */
export function iconStretch(tide: number): { sx: number; sy: number } {
  'worklet';
  if (tide <= 0 || tide >= 1) return { sx: 1, sy: 1 };
  const draw = tide < DRAW_END ? Math.sin((Math.PI * tide) / DRAW_END) : 0;
  const v = clamp01((tide - UP_START) / (1 - UP_START));
  // The water's speed, 0-1 (the run-up's slope over its peak)
  const speed = tide > UP_START ? (v * (1 - v) * (8 - 4 * v)) / RUN_UP_TOP_SPEED : 0;
  const sy = 1 - SQUASH * draw + STRETCH * speed;
  return { sx: 1 / Math.sqrt(sy), sy };
}

/**
 * translateX of a row of tiles laid out from one tile left of the screen. `clock` counts whole
 * tiles drifted. The result always lies in [-tile, 0), so the row never shows its end.
 */
export function driftX(clock: number, tile: number): number {
  'worklet';
  const travelled = clock * tile;
  return (((travelled % tile) + tile) % tile) - tile;
}

/**
 * How icon `index` floats on the water when tab `tapped` was chosen and the water is `front` of
 * the way up: `y` in dp (negative is up) and `tilt` in degrees. Still at rest and at the top.
 */
export function iconBob(
  front: number,
  index: number,
  tapped: number,
): { y: number; tilt: number } {
  'worklet';
  const swell = Math.sin(Math.PI * clamp01(front));
  const distance = Math.abs(index - tapped);
  return {
    y: -swell * Math.max(BOB_MIN, BOB - BOB_FALLOFF * distance),
    tilt: Math.sign(index - tapped) * swell * TILT,
  };
}

/**
 * The screen under the water: it sinks back and darkens a little as the water comes up over it,
 * and is fully hidden before the water is at its highest, so the swap can never show through.
 */
export function stageVeil(front: number): {
  opacity: number;
  scale: number;
  y: number;
  dim: number;
} {
  'worklet';
  const f = clamp01(front);
  return {
    opacity: 1 - smoothstep(VEIL_FROM, VEIL_TO, f),
    scale: 1 - SINK_SCALE * f,
    y: 0 - SINK_Y * f,
    dim: DIM * smoothstep(0, 0.9, f),
  };
}
