import { describe, expect, it } from 'vitest';
import {
  barOffset,
  driftX,
  iconBob,
  stageVeil,
  surgeCrest,
  surgeFrame,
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
      const x = driftX(clock, TILE, 0);
      expect(x).toBeGreaterThan(-TILE - 1e-9);
      expect(x).toBeLessThanOrEqual(0);
    }
    // One whole turn of the clock is one whole tile: the row looks the same
    expect(driftX(1, TILE, 0)).toBeCloseTo(driftX(0, TILE, 0));
    expect(driftX(1.3, TILE, 0)).toBeCloseTo(driftX(0.3, TILE, 0));
    // The surge pushes the waves along while the bar is moving
    expect(driftX(0, TILE, 40)).not.toBeCloseTo(driftX(0, TILE, 0));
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

  it('raises the big wave at the tapped tab before the bar leaves the dock', () => {
    // The same curve runs backwards on the way down: the bar is home before the wave sinks
    const early = tidePhases(0.3);
    expect(early.surge).toBeGreaterThan(0.6);
    expect(early.lift).toBe(0);
    // Both only ever grow with the tide
    let last = tidePhases(0);
    for (let p = 0.05; p <= 1.0001; p += 0.05) {
      const now = tidePhases(p);
      expect(now.surge).toBeGreaterThanOrEqual(last.surge);
      expect(now.lift).toBeGreaterThanOrEqual(last.lift);
      last = now;
    }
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
});
