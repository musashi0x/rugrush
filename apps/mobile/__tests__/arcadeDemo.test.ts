import { describe, expect, it } from 'vitest';
import {
  DEMO_SCENES,
  DEMO_TIMING,
  demoCallIsRight,
  demoCaption,
  demoVerdict,
  nextDemoStep,
  type DemoStep,
} from '../src/utils/arcadeDemo';

describe('the how-to-play loop', () => {
  it('shows a swipe right, a swipe left, a right call and a wrong one', () => {
    const calls = DEMO_SCENES.map((scene) => scene.auto?.call);
    expect(calls).toContain('PUMP');
    expect(calls).toContain('DUMP');
    const outcomes = DEMO_SCENES.flatMap((scene) =>
      scene.auto ? [demoCallIsRight(scene, scene.auto.call)] : [],
    );
    expect(outcomes).toContain(true);
    expect(outcomes).toContain(false);
  });

  it('opens on a win: the first thing a new player sees is what a right call looks like', () => {
    const first = DEMO_SCENES[0];
    expect(first.auto && demoCallIsRight(first, first.auto.call)).toBe(true);
  });

  it('shows the third way to lose: one chart where nobody calls and the fuse burns out', () => {
    expect(DEMO_SCENES.filter((scene) => scene.auto === null)).toHaveLength(1);
  });

  it('makes every call under a burning fuse, each later than the last', () => {
    const times = DEMO_SCENES.flatMap((scene) => (scene.auto ? [scene.auto.atMs] : []));
    for (const atMs of times) {
      expect(atMs).toBeGreaterThan(1000);
      expect(atMs).toBeLessThan(DEMO_TIMING.fuseMs);
    }
    expect([...times].sort((a, b) => a - b)).toEqual(times);
  });

  it('leaves the wrong call to the last second', () => {
    const wrong = DEMO_SCENES.find(
      (scene) => scene.auto && !demoCallIsRight(scene, scene.auto.call),
    )!;
    expect(DEMO_TIMING.fuseMs - wrong.auto!.atMs).toBeLessThanOrEqual(1000);
  });

  it('draws every chart the way the server deals one: 30 candles from 100, in order', () => {
    for (const scene of DEMO_SCENES) {
      expect(scene.candles).toHaveLength(30);
      expect(scene.candles[0][1]).toBe(100);
      scene.candles.forEach(([time, open, high, low, close, volume], index) => {
        expect(time).toBe(index * 60);
        expect(high).toBeGreaterThanOrEqual(Math.max(open, close));
        expect(low).toBeLessThanOrEqual(Math.min(open, close));
        expect(low).toBeGreaterThan(0);
        expect(volume).toBeGreaterThanOrEqual(0);
        expect(volume).toBeLessThanOrEqual(1000);
      });
      expect(scene.movePct).not.toBe(0);
    }
    expect(new Set(DEMO_SCENES.map((scene) => scene.key)).size).toBe(DEMO_SCENES.length);
  });

  it('is the same chart every time: nothing in the demo is random', () => {
    expect(DEMO_SCENES[0].candles[29]).toEqual(DEMO_SCENES[0].candles[29]);
    expect(DEMO_SCENES[0].candles).not.toEqual(DEMO_SCENES[1].candles);
  });
});

describe('demoCallIsRight', () => {
  it('follows the hidden candle', () => {
    const up = { ...DEMO_SCENES[0], movePct: 2.5 };
    const down = { ...DEMO_SCENES[0], movePct: -1.2 };
    expect(demoCallIsRight(up, 'PUMP')).toBe(true);
    expect(demoCallIsRight(up, 'DUMP')).toBe(false);
    expect(demoCallIsRight(down, 'DUMP')).toBe(true);
    expect(demoCallIsRight(down, 'PUMP')).toBe(false);
  });
});

describe('demoCaption', () => {
  const pump = DEMO_SCENES.find((scene) => scene.auto?.call === 'PUMP')!;
  const dump = DEMO_SCENES.find((scene) => scene.auto?.call === 'DUMP')!;
  const unanswered = DEMO_SCENES.find((scene) => scene.auto === null)!;

  it('teaches the gesture of the scene', () => {
    expect(demoCaption({ scene: pump, stage: 'ask', call: null, ranked: true })).toMatch(
      /swipe right/i,
    );
    expect(demoCaption({ scene: dump, stage: 'ask', call: null, ranked: true })).toMatch(
      /swipe left/i,
    );
  });

  it('points at the fuse on the chart nobody answers', () => {
    expect(demoCaption({ scene: unanswered, stage: 'ask', call: null, ranked: true })).toMatch(
      /fuse/i,
    );
  });

  it('says a burnt fuse costs the ticket too', () => {
    expect(
      demoCaption({ scene: unanswered, stage: 'result', call: null, ranked: true }),
    ).toMatch(/too slow.*ticket gone/i);
  });

  it('tells a signed-in player what happens to the ticket', () => {
    const up = { ...pump, movePct: 3 };
    expect(demoCaption({ scene: up, stage: 'result', call: 'PUMP', ranked: true })).toMatch(
      /ticket stays/i,
    );
    expect(demoCaption({ scene: up, stage: 'result', call: 'DUMP', ranked: true })).toMatch(
      /ticket gone/i,
    );
  });

  it('never mentions a ticket to a guest, whose runs cost none', () => {
    for (const scene of DEMO_SCENES) {
      for (const call of ['PUMP', 'DUMP', null] as const) {
        for (const stage of ['ask', 'reveal', 'result'] as const) {
          expect(demoCaption({ scene, stage, call, ranked: false })).not.toMatch(/ticket/i);
        }
      }
    }
  });

  it('fits the one-line prompt row', () => {
    for (const scene of DEMO_SCENES) {
      for (const ranked of [true, false]) {
        for (const call of ['PUMP', 'DUMP', null] as const) {
          for (const stage of ['ask', 'reveal', 'result'] as const) {
            expect(demoCaption({ scene, stage, call, ranked }).length).toBeLessThanOrEqual(36);
          }
        }
      }
    }
  });
});

describe('demoVerdict', () => {
  it('names a right call and a wrong one the way the game does', () => {
    const up = { ...DEMO_SCENES[0], movePct: 3 };
    expect(demoVerdict(up, 'PUMP')).toMatchObject({ win: true, label: 'DIRECT HIT!' });
    expect(demoVerdict(up, 'DUMP')).toMatchObject({ win: false, label: 'RUGGED!' });
  });

  it('calls a burnt fuse what the game calls it', () => {
    expect(demoVerdict(DEMO_SCENES[0], null)).toMatchObject({ win: false, label: 'KEG BLEW!' });
  });
});

describe('nextDemoStep', () => {
  const start: DemoStep = { index: 0, plays: 0, stage: 'ask', call: null };

  it('locks in a call only while the chart is asking', () => {
    const called = nextDemoStep(start, { type: 'call', direction: 'DUMP' });
    expect(called).toMatchObject({ stage: 'reveal', call: 'DUMP' });
    expect(nextDemoStep(called, { type: 'call', direction: 'PUMP' })).toBe(called);
  });

  it('shows the verdict once the hidden candle lands', () => {
    const called = nextDemoStep(start, { type: 'call', direction: 'PUMP' });
    expect(nextDemoStep(called, { type: 'landed' })).toMatchObject({ stage: 'result' });
    expect(nextDemoStep(start, { type: 'landed' })).toBe(start);
  });

  it('ends the chart unanswered when the fuse burns out while it is asking', () => {
    expect(nextDemoStep(start, { type: 'burnt' })).toMatchObject({ stage: 'result', call: null });
    const called = nextDemoStep(start, { type: 'call', direction: 'PUMP' });
    expect(nextDemoStep(called, { type: 'burnt' })).toBe(called);
  });

  it('moves on to the next chart and loops for ever', () => {
    let step = start;
    for (let i = 0; i < DEMO_SCENES.length; i += 1) {
      step = nextDemoStep(step, { type: 'call', direction: 'PUMP' });
      step = nextDemoStep(step, { type: 'landed' });
      step = nextDemoStep(step, { type: 'next' });
      expect(step).toMatchObject({ stage: 'ask', call: null, plays: i + 1 });
    }
    expect(step.index).toBe(0);
  });
});
