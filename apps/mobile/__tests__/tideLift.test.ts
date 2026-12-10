import { describe, expect, it } from 'vitest';
import {
  COVER_TIDE,
  anticipation,
  barOffset,
  driftX,
  iconBob,
  iconStretch,
  riseReach,
  stageVeil,
  surgeCrest,
  surgeFrame,
  surgeHeight,
  tidePhases,
} from '../src/components/art/tideLift';

const REACH = 700;
const TILE = 256;

describe('tab bar tide', () => {
  it('rests in the dock, and lifts its top edge to the top of the screen when full', () => {
    expect(barOffset(0, REACH, 0)).toBe(0);
    expect(barOffset(1, REACH, 0)).toBe(-REACH);
    expect(barOffset(0.5, REACH, 0)).toBeCloseTo(-REACH / 2);
  });

  it('reaches the same height from below the screen, so its rest spot can change while it is up', () => {
    // Hidden (sign-in screen): parked just below the screen
    expect(barOffset(0, REACH, 120)).toBe(120);
    expect(barOffset(1, REACH, 120)).toBe(barOffset(1, REACH, 0));
  });

  it('drifts the waves sideways forever without a visible jump', () => {
    for (const clock of [0, 0.25, 0.999, 1, 3.4]) {
      const x = driftX(clock, TILE);
      expect(x).toBeGreaterThan(-TILE - 1e-9);
      expect(x).toBeLessThanOrEqual(0);
    }
    // One whole turn of the clock is one whole tile: the row looks the same
    expect(driftX(1, TILE)).toBeCloseTo(driftX(0, TILE));
    expect(driftX(1.3, TILE)).toBeCloseTo(driftX(0.3, TILE));
  });

  it('keeps every icon still at rest and when the bar has stopped at the top', () => {
    for (const lift of [0, 1]) {
      for (const index of [0, 1, 2, 3]) {
        const { y, tilt } = iconBob(lift, index, 1);
        expect(Math.abs(y)).toBeLessThan(1e-9);
        expect(Math.abs(tilt)).toBeLessThan(1e-9);
      }
    }
  });

  it('lifts the tapped icon highest and tips its neighbours away from it', () => {
    const tapped = iconBob(0.5, 2, 2);
    const near = iconBob(0.5, 1, 2);
    const far = iconBob(0.5, 0, 2);
    expect(tapped.y).toBeLessThan(near.y);
    expect(near.y).toBeLessThan(far.y);
    expect(tapped.tilt).toBe(0);
    expect(near.tilt).toBeLessThan(0);
    expect(iconBob(0.5, 3, 2).tilt).toBeGreaterThan(0);
  });

  it('hides the screen completely while the sea is over it, and shows it whole at rest', () => {
    const covered = stageVeil(1);
    expect(covered.opacity).toBe(0);
    const calm = stageVeil(0);
    expect(calm.opacity).toBe(1);
    expect(calm.scale).toBe(1);
    expect(calm.y).toBe(0);
    // Early in the rise the screen is still there, sinking back
    const early = stageVeil(0.3);
    expect(early.opacity).toBe(1);
    expect(early.scale).toBeLessThan(1);
  });

  it('is calm at the start and fully up at the top of the tide', () => {
    expect(tidePhases(0)).toEqual({ surge: 0, lift: 0 });
    expect(tidePhases(1)).toEqual({ surge: 1, lift: 1 });
  });

  it('grows the big wave together with the rising bar, the wave a little ahead', () => {
    // The wave rears up first: the bar has not left the dock yet when it starts
    const early = tidePhases(0.1);
    expect(early.surge).toBeGreaterThan(0);
    expect(early.lift).toBe(0);
    for (let p = 0; p <= 1.0001; p += 0.01) {
      const { surge, lift } = tidePhases(p);
      // Ahead of the bar all the way up...
      expect(surge).toBeGreaterThanOrEqual(lift);
      // ...but still growing while the bar climbs: it is only full height near the top
      if (lift < 0.85) expect(surge).toBeLessThan(0.99);
    }
    // Both only ever grow with the tide
    let last = tidePhases(0);
    for (let p = 0.05; p <= 1.0001; p += 0.05) {
      const now = tidePhases(p);
      expect(now.surge).toBeGreaterThanOrEqual(last.surge);
      expect(now.lift).toBeGreaterThanOrEqual(last.lift);
      last = now;
    }
  });

  it('turns over at the top like a thrown body instead of hanging there', () => {
    // Share of the rise the bar spends within 3% of the top
    let near = 0;
    for (let p = 0; p <= 1; p += 0.001) if (tidePhases(p).lift > 0.97) near += 0.001;
    expect(near).toBeLessThan(0.095);
    // ...while still slowing into it, with no sharp corner at the top
    expect(1 - tidePhases(0.99).lift).toBeLessThan(0.002);
  });

  it('hides the screen on the way up, early enough to swap it before the top', () => {
    expect(COVER_TIDE).toBeLessThan(0.93);
    expect(stageVeil(tidePhases(COVER_TIDE).lift).opacity).toBe(0);
    // ...and not while the water is still low over it
    expect(tidePhases(COVER_TIDE).lift).toBeGreaterThan(0.9);
  });

  it('rises only so far that the crest of the big wave stays on the screen', () => {
    // Bar top 800 dp down the screen, the tallest crest 230 dp above the bar's top edge
    const crestTop = 800 - riseReach(800, 230) - 230;
    expect(crestTop).toBeGreaterThanOrEqual(16);
    expect(crestTop).toBeLessThan(80);
    // A bar with no room above it does not rise at all, rather than sink
    expect(riseReach(100, 230)).toBe(0);
  });

  it('shows the first drawing of the wave when calm and the last when it has fully risen', () => {
    expect(surgeFrame(0, 10)).toBe(0);
    expect(surgeFrame(1, 10)).toBe(9);
    expect(surgeFrame(-0.2, 10)).toBe(0);
    expect(surgeFrame(1.3, 10)).toBe(9);
    expect(surgeFrame(0.5, 10)).toBeGreaterThan(3);
    expect(surgeFrame(0.5, 10)).toBeLessThan(6);
  });

  it('puts the crest of each drawing where that drawing has it, so the icon rides the wave', () => {
    expect(surgeCrest(0, 10, 8, 349)).toBe(8);
    expect(surgeCrest(9, 10, 8, 349)).toBe(349);
    expect(surgeCrest(3, 10, 8, 349)).toBeCloseTo(8 + (341 * 3) / 9);
  });

  it('moves the front of the water up without ever stalling between the two phases', () => {
    // Front of the water: the bar's lift plus the big wave's crest above it, in dp
    const WAVE = 220;
    const front = (p: number) => {
      const { surge, lift } = tidePhases(p);
      return WAVE * surge + REACH * lift;
    };
    const total = front(1);
    for (let p = 0.15; p < 0.8; p += 0.05) {
      expect(front(p + 0.05) - front(p)).toBeGreaterThan(total * 0.02);
    }
  });

  it('dips the sea before the wave rears up, and settles the same way when it lands', () => {
    expect(anticipation(0)).toBe(0);
    expect(anticipation(0.06)).toBeGreaterThan(4);
    expect(anticipation(0.2)).toBe(0);
    expect(anticipation(1)).toBe(0);
    // The wave only starts once the dip has begun
    expect(tidePhases(0.02).surge).toBe(0);
  });

  it('squashes the tapped icon in the dip and stretches it as the wave shoots it up', () => {
    const rest = iconStretch(0);
    expect(rest.sx).toBe(1);
    expect(rest.sy).toBe(1);
    expect(iconStretch(0.06).sy).toBeLessThan(0.95);
    expect(iconStretch(0.06).sx).toBeGreaterThan(1);
    expect(iconStretch(0.3).sy).toBeGreaterThan(1.05);
    const top = iconStretch(1);
    expect(top.sy).toBeCloseTo(1);
  });

  it('grows the crest smoothly between drawings, matching each drawing exactly on its frame', () => {
    expect(surgeHeight(0, 10, 8, 349)).toBe(8);
    expect(surgeHeight(1, 10, 8, 349)).toBe(349);
    // On a drawing: its own crest
    expect(surgeHeight(3 / 9, 10, 8, 349)).toBeCloseTo(surgeCrest(3, 10, 8, 349));
    // Between drawings: in between, not stuck on either
    const mid = surgeHeight(3.5 / 9, 10, 8, 349);
    expect(mid).toBeGreaterThan(surgeCrest(3, 10, 8, 349));
    expect(mid).toBeLessThan(surgeCrest(4, 10, 8, 349));
  });
});
