/**
 * Motion curves for a tab change. The whole tab bar (its sea and its icons) rises up over the
 * screen and settles back into the dock. `lift` runs 0 (the bar resting in the dock) to 1 (its top
 * edge at the top of the screen, the stage under water) and back to 0.
 *
 * These are worklets: the dock and the stage call them from their animated styles.
 */

/** The tapped icon is flung this many dp above the dock at the height of the surge. */
const BOB = 16;
/** Each tab further away is flung this much less. */
const BOB_FALLOFF = 4;
const BOB_MIN = 4;
/** Icons beside the tapped one tip away from it by up to this many degrees. */
const TILT = 9;
/** How far the screen sinks back and drops under the rising sea. */
const SINK_SCALE = 0.06;
const SINK_Y = 28;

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
 * translateY of the whole bar, in dp. At rest it sits at `restY` (0 in the dock, or parked below
 * the screen while it is hidden); at `lift` 1 it has risen `reach` above the dock, whatever its
 * rest spot, so the rest spot can change while the bar is up without a jump.
 */
export function barOffset(lift: number, reach: number, restY: number): number {
  'worklet';
  return (1 - lift) * restY - lift * reach;
}

/**
 * translateX of a row of wave tiles laid out from one tile left of the screen. `clock` counts
 * whole tiles drifted; `surge` is extra dp pushed along while the bar moves. The result always
 * lies in [-tile, 0), so the row never shows its end.
 */
export function driftX(clock: number, tile: number, surge: number): number {
  'worklet';
  const travelled = clock * tile + surge;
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
 * The screen under the tide: it sinks back as the sea comes up and is fully hidden before the
 * sea closes over the top, so the swap underneath can never show through the troughs.
 */
export function stageVeil(lift: number): { opacity: number; scale: number; y: number } {
  'worklet';
  const l = clamp01(lift);
  return {
    opacity: 1 - smoothstep(0.72, 0.98, l),
    scale: 1 - SINK_SCALE * l,
    y: 0 - SINK_Y * l,
  };
}
