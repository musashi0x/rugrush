/**
 * Motion curves for a tab change. One `tide` value runs 0 to 1 and back to 0; it drives two
 * motions of the same water:
 *  - `surge`: a big wave rears up out of the sea at the tapped tab, carrying its icon up;
 *  - `lift`: the whole tab bar (its sea and its icons) rises up the screen under it, the stage
 *    going under water,
 * and both run back the other way as the sea drains: the bar settles into the dock as the big
 * wave sinks back into the sea at the tab.
 *
 * These are worklets: the dock and the stage call them from their animated styles.
 */

/**
 * One body of water: the sea dips first (anticipation), the big wave starts rearing up at
 * SURGE_START and the bar follows it from LIFT_START, and the wave goes on growing with the bar
 * the whole way up, only reaching its full height at the top. Both ease with smoothstep, which
 * still decelerates at the ends (unlike smootherstep), so the bar turns over at the top like a
 * thrown body instead of hanging there.
 */
const ANTICIPATION_END = 0.1;
const SURGE_START = 0.03;
const SURGE_END = 0.9;
const LIFT_START = 0.14;
/**
 * The tide at which the screen is fully hidden on the way up: it is swapped from here, while the
 * bar is still rising, so the sea never has to wait at the top.
 */
export const COVER_TIDE = 0.9;
/** The stage fades out between these lifts; the cover is the second. */
const VEIL_FROM = 0.7;
const VEIL_TO = 0.95;
/** Room left between the top of the screen and the big wave's crest at the top of the rise. */
const TOP_ROOM = 36;
/** How far the sea sinks, in dp, as it gathers itself (and as it lands). */
const DIP = 7;
/** Squash of the tapped icon in the dip, and stretch as the wave flings it up. */
const SQUASH = 0.14;
const STRETCH = 0.16;

/** The tapped icon is flung this many dp above the dock at the height of the surge. */
const BOB = 16;
/** Each tab further away is flung this much less. */
const BOB_FALLOFF = 4;
const BOB_MIN = 4;
/** Icons beside the tapped one tip away from it by up to this many degrees. */
const TILT = 9;
/** How far the screen sinks back and is carried up by the rising sea, and how dark it gets. */
const SINK_SCALE = 0.06;
const SINK_Y = 48;
const DIM = 0.5;

function clamp01(value: number): number {
  'worklet';
  return Math.min(1, Math.max(0, value));
}

function smoothstep(edge0: number, edge1: number, value: number): number {
  'worklet';
  const t = clamp01((value - edge0) / (edge1 - edge0));
  return t * t * (3 - 2 * t);
}

/** The two motions at `tide` (0-1): how far the big wave and the bar have risen. */
export function tidePhases(tide: number): { surge: number; lift: number } {
  'worklet';
  return {
    surge: smoothstep(SURGE_START, SURGE_END, tide),
    lift: smoothstep(LIFT_START, 1, tide),
  };
}

/**
 * How far the whole sea sinks below the dock, in dp: it gathers itself just before the big
 * wave rears up, and (the tide running backwards) settles the same way when it lands.
 */
export function anticipation(tide: number): number {
  'worklet';
  if (tide <= 0 || tide >= ANTICIPATION_END) return 0;
  return DIP * Math.sin((Math.PI * tide) / ANTICIPATION_END);
}

/**
 * Scale of the tapped icon: squashed in the dip, stretched while the big wave is flinging it
 * up fastest, and back to its shape at rest and at the top.
 */
export function iconStretch(tide: number): { sx: number; sy: number } {
  'worklet';
  const t = clamp01((tide - SURGE_START) / (SURGE_END - SURGE_START));
  // The wave's speed, 0 to 1 (smoothstep's slope over its peak)
  const speed = tide > SURGE_START && tide < SURGE_END ? 4 * t * (1 - t) : 0;
  const sy = 1 - SQUASH * (anticipation(tide) / DIP) + STRETCH * speed;
  return { sx: 1 / Math.sqrt(sy), sy };
}

/** Which of the big wave's `count` growth drawings to show when it has risen `surge` (0-1). */
export function surgeFrame(surge: number, count: number): number {
  'worklet';
  return Math.round(clamp01(surge) * (count - 1));
}

/**
 * Height of the big wave's crest above the waterline in drawing `frame`, in sprite px: the
 * drawings grow evenly from `low` (the first) to `high` (the last).
 */
export function surgeCrest(frame: number, count: number, low: number, high: number): number {
  'worklet';
  return low + ((high - low) * frame) / (count - 1);
}

/**
 * Crest of the big wave above the waterline, in sprite px, for a wave risen `surge` (0-1):
 * continuous, so the drawing can be stretched to it between one drawing and the next, and
 * exactly each drawing's own crest when the wave stands on that drawing.
 */
export function surgeHeight(surge: number, count: number, low: number, high: number): number {
  'worklet';
  return surgeCrest(clamp01(surge) * (count - 1), count, low, high);
}

/**
 * translateY of the whole bar, in dp. At rest it sits at `restY` (0 in the dock, or parked below
 * the screen while it is hidden); at `lift` 1 it has risen `reach` above the dock, whatever its
 * rest spot, so the rest spot can change while the bar is up without a jump.
 */
export function barOffset(lift: number, reach: number, restY: number): number {
  'worklet';
  return (1 - lift) * restY - lift * reach;
}

/**
 * How far the bar rises, in dp, from its top edge `barTop` dp down the screen, when the big
 * wave's crest stands `crestAbove` dp above that edge at its full height: far enough to carry
 * the sea over the screen, and no further than keeps that crest on the screen at the top.
 */
export function riseReach(barTop: number, crestAbove: number): number {
  'worklet';
  return Math.max(0, barTop - crestAbove - TOP_ROOM);
}

/**
 * translateX of a row of wave tiles laid out from one tile left of the screen. `clock` counts
 * whole tiles drifted. The result always lies in [-tile, 0), so the row never shows its end.
 */
export function driftX(clock: number, tile: number): number {
  'worklet';
  const travelled = clock * tile;
  return (((travelled % tile) + tile) % tile) - tile;
}

/**
 * How icon `index` rides the surge when tab `tapped` was chosen: `y` in dp (negative is up) and
 * `tilt` in degrees. Still at rest and when the bar has stopped at the top.
 */
export function iconBob(
  lift: number,
  index: number,
  tapped: number,
): { y: number; tilt: number } {
  'worklet';
  const swell = Math.sin(Math.PI * clamp01(lift));
  const distance = Math.abs(index - tapped);
  return {
    y: -swell * Math.max(BOB_MIN, BOB - BOB_FALLOFF * distance),
    tilt: Math.sign(index - tapped) * swell * TILT,
  };
}

/**
 * The screen under the tide: it sinks back, darkens and is carried up a little as the sea comes
 * up, and is fully hidden before the sea closes over the top, so the swap underneath can never
 * show through the troughs.
 */
export function stageVeil(lift: number): {
  opacity: number;
  scale: number;
  y: number;
  dim: number;
} {
  'worklet';
  const l = clamp01(lift);
  return {
    opacity: 1 - smoothstep(VEIL_FROM, VEIL_TO, l),
    scale: 1 - SINK_SCALE * l,
    y: 0 - SINK_Y * l,
    dim: DIM * smoothstep(0, 0.9, l),
  };
}
