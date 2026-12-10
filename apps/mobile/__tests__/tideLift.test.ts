import { describe, expect, it } from 'vitest';
import {
  COVER_TIDE,
  driftX,
  iconBob,
  iconStretch,
  lap,
  riseFrom,
  stageVeil,
  surge,
  swash,
  washReach,
} from '../src/components/art/tideLift';

const TILE = 256;
const calm = { front: 0, dip: 0, wet: 0 };

describe('swash: the sea washing up the screen and draining back', () => {
  it('is calm before the tap and again once it has drained (0 and 2 are both rest)', () => {
    expect(swash(0)).toEqual(calm);
    expect(swash(2)).toEqual(calm);
  });

  it('draws back into the dock before it runs up', () => {
    // The water has not started up while its edge draws back...
    expect(swash(0.08).front).toBe(0);
    expect(swash(0.08).dip).toBeGreaterThan(4);
    // ...and is on its way by the time the edge is back
    expect(swash(0.4).front).toBeGreaterThan(0.2);
    expect(swash(0.4).dip).toBe(0);
  });

  it('runs up fast and slows into its highest point', () => {
    let last = 0;
    for (let t = 0; t <= 1.0001; t += 0.02) {
      const { front } = swash(t);
      expect(front).toBeGreaterThanOrEqual(last);
      last = front;
    }
    expect(swash(1).front).toBe(1);
    // Its speed early in the run is several times its speed near the top
    const early = swash(0.35).front - swash(0.3).front;
    const late = swash(0.95).front - swash(0.9).front;
    expect(early).toBeGreaterThan(late * 3);
    // ...but it leaves the dock from rest and never crosses the screen in a jump: no step of a
    // twentieth of the run-up covers more than a tenth of the way
    expect(swash(0.17).front).toBeLessThan(0.005);
    for (let t = 0.16; t < 1; t += 0.042) {
      expect(swash(t + 0.042).front - swash(t).front).toBeLessThan(0.1);
    }
  });

  it('turns at the top without a corner and without hanging there', () => {
    // No corner: just either side of the top it is still all but at the top
    expect(1 - swash(0.995).front).toBeLessThan(0.002);
    expect(1 - swash(1.005).front).toBeLessThan(0.002);
    // No hang: a fifth of the run before the top, and a little way into the fall, it is well below
    expect(swash(0.8).front).toBeLessThan(0.97);
    expect(swash(1.15).front).toBeLessThan(0.97);
  });

  it('drains back all the way and its edge settles as the water comes home', () => {
    let last = 1;
    for (let t = 1; t <= 2.0001; t += 0.02) {
      const { front } = swash(t);
      expect(front).toBeLessThanOrEqual(last);
      last = front;
    }
    expect(swash(1.9).front).toBe(0);
    let settled = 0;
    for (let t = 1.8; t < 2; t += 0.01) settled = Math.max(settled, swash(t).dip);
    expect(settled).toBeGreaterThan(2);
  });

  it('leaves no foam behind on the screen as it drains', () => {
    expect(swash(1.2)).not.toHaveProperty('lace');
  });

  it('wets the screen behind the draining water only', () => {
    for (let t = 0; t <= 1; t += 0.05) expect(swash(t).wet).toBe(0);
    expect(swash(1.1).wet).toBeGreaterThan(0.2);
    expect(swash(1.95).wet).toBe(0);
  });

  it('hides the screen on the way up, early enough to swap it before the top', () => {
    expect(COVER_TIDE).toBeLessThan(0.9);
    expect(swash(COVER_TIDE).front).toBeGreaterThan(0.9);
    expect(stageVeil(swash(COVER_TIDE).front).opacity).toBe(0);
  });

  it('runs up again from wherever the water is when another tab is tapped', () => {
    // Still running up: carry on
    expect(riseFrom(0.4)).toBe(0.4);
    // Draining: the run-up point at the same height, so the water turns around where it is
    for (const t of [1.05, 1.3, 1.6]) {
      const from = riseFrom(t);
      expect(from).toBeLessThanOrEqual(1);
      expect(swash(from).front).toBeCloseTo(swash(t).front, 3);
    }
    // Drained: a fresh tide, dip and all
    expect(riseFrom(1.95)).toBe(0);
    expect(riseFrom(2)).toBe(0);
  });

  it('stops just short of the top of the screen', () => {
    const top = 800 - washReach(800);
    expect(top).toBeGreaterThanOrEqual(16);
    expect(top).toBeLessThan(120);
    expect(washReach(10)).toBe(0);
  });

  it('hides the screen completely while the water is over it, and shows it whole at rest', () => {
    expect(stageVeil(1).opacity).toBe(0);
    const rest = stageVeil(0);
    expect(rest.opacity).toBe(1);
    expect(rest.scale).toBe(1);
    expect(rest.y).toBe(0);
    expect(rest.dim).toBe(0);
    const early = stageVeil(0.3);
    expect(early.opacity).toBe(1);
    expect(early.scale).toBeLessThan(1);
  });

  it('laps gently at the edge of the dock while nothing is happening', () => {
    expect(lap(0)).toBe(0);
    expect(lap(1)).toBeCloseTo(0);
    let peak = 0;
    let at = 0;
    for (let u = 0; u <= 1; u += 0.01) {
      if (lap(u) > peak) [peak, at] = [lap(u), u];
      // No jumps anywhere in the cycle
      expect(Math.abs(lap(u + 0.01) - lap(u))).toBeLessThan(0.06);
    }
    expect(peak).toBeCloseTo(1);
    // It runs up quicker than it slides back
    expect(at).toBeLessThan(0.5);
  });

  it('is still at rest, before the water leaves the dock and at its highest', () => {
    expect(surge(0)).toBe(0);
    expect(surge(2)).toBe(0);
    expect(surge(0.1)).toBe(0);
    expect(surge(1)).toBeLessThan(0.05);
  });

  it('surges while the water is running, up the screen and back down it', () => {
    let peak = 0;
    for (let t = 0; t <= 1; t += 0.01) peak = Math.max(peak, surge(t));
    expect(peak).toBeGreaterThan(0.95);
    expect(peak).toBeLessThanOrEqual(1);
    expect(surge(1.4)).toBeGreaterThan(0.5);
    for (let t = 0; t <= 2; t += 0.005) {
      expect(surge(t)).toBeGreaterThanOrEqual(0);
      expect(surge(t)).toBeLessThanOrEqual(1);
      expect(Math.abs(surge(t + 0.005) - surge(t))).toBeLessThan(0.05);
    }
  });

  it('drifts the foam sideways forever without a visible jump', () => {
    for (const clock of [0, 0.25, 0.999, 1, 3.4]) {
      const x = driftX(clock, TILE);
      expect(x).toBeGreaterThan(-TILE - 1e-9);
      expect(x).toBeLessThanOrEqual(0);
    }
    expect(driftX(1, TILE)).toBeCloseTo(driftX(0, TILE));
    expect(driftX(1.3, TILE)).toBeCloseTo(driftX(0.3, TILE));
  });

  it('keeps every icon still at rest and when the water is at its highest', () => {
    for (const front of [0, 1]) {
      for (const index of [0, 1, 2, 3]) {
        const { y, tilt } = iconBob(front, index, 1);
        expect(Math.abs(y)).toBeLessThan(1e-9);
        expect(Math.abs(tilt)).toBeLessThan(1e-9);
      }
    }
  });

  it('floats the tapped icon highest as the water rushes out and tips its neighbours away', () => {
    const tapped = iconBob(0.5, 2, 2);
    const near = iconBob(0.5, 1, 2);
    const far = iconBob(0.5, 0, 2);
    expect(tapped.y).toBeLessThan(near.y);
    expect(near.y).toBeLessThan(far.y);
    expect(tapped.tilt).toBe(0);
    expect(near.tilt).toBeLessThan(0);
    expect(iconBob(0.5, 3, 2).tilt).toBeGreaterThan(0);
  });

  it('squashes the tapped icon as the sea draws back and stretches it as the water shoots out', () => {
    expect(iconStretch(0)).toEqual({ sx: 1, sy: 1 });
    expect(iconStretch(0.08).sy).toBeLessThan(0.95);
    expect(iconStretch(0.08).sx).toBeGreaterThan(1);
    let stretched = 0;
    for (let t = 0.16; t < 0.5; t += 0.01) stretched = Math.max(stretched, iconStretch(t).sy);
    expect(stretched).toBeGreaterThan(1.04);
    expect(iconStretch(1).sy).toBeCloseTo(1);
    expect(iconStretch(1.5)).toEqual({ sx: 1, sy: 1 });
    // No jump in shape anywhere on the run up
    for (let t = 0; t < 1; t += 0.002) {
      expect(Math.abs(iconStretch(t + 0.002).sy - iconStretch(t).sy)).toBeLessThan(0.02);
    }
  });
});
