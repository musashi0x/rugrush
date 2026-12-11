import type { ArcadeCandle, Direction } from '../types/api';

/**
 * The how-to-play loop the Arcade runs on its own chart before a run starts: a swipe right, a
 * swipe left, a right call, a wrong one and a fuse left to burn out. Everything here is canned (no server, no tickets,
 * no points) and drawn in the shape the server deals a chart, so the real chart, fog and
 * candle-31 reveal play it.
 */
export interface DemoScene {
  key: string;
  timeframe: '1m' | '15m';
  candles: ArcadeCandle[];
  /** How the hidden candle closes against candle 30, in percent. */
  movePct: number;
  /**
   * The call the loop makes when the player does not swipe the chart themselves, and how far
   * into the fuse it makes it. `null`: nobody calls, and the fuse burns out.
   */
  auto: { call: Direction; atMs: number } | null;
}

/** A fixed chart from a seed: the same candles on every device, every time. */
function buildCandles(seed: number, driftPct: number): ArcadeCandle[] {
  let state = seed;
  const rand = () => {
    state = (state * 1664525 + 1013904223) % 4294967296;
    return state / 4294967296;
  };
  const round = (value: number) => Number(value.toFixed(4));

  const rows: ArcadeCandle[] = [];
  let open = 100;
  for (let index = 0; index < 30; index += 1) {
    const close = open * (1 + ((rand() - 0.5) * 2.4 + driftPct) / 100);
    const high = Math.max(open, close) * (1 + (rand() * 0.7) / 100);
    const low = Math.min(open, close) * (1 - (rand() * 0.7) / 100);
    rows.push([index * 60, round(open), round(high), round(low), round(close), 150 + rand() * 850]);
    open = round(close);
  }
  const busiest = Math.max(...rows.map((row) => row[5]));
  return rows.map((row) => [
    row[0],
    row[1],
    row[2],
    row[3],
    row[4],
    Number(((row[5] / busiest) * 1000).toFixed(2)),
  ]);
}

/** The fuse on a demo chart, and how long the loop holds a landing and a verdict. */
export const DEMO_TIMING = { fuseMs: 5000, revealMaxMs: 1800, resultMs: 2400 } as const;

// Each call comes later under the fuse than the one before: the loop tightens as it goes
export const DEMO_SCENES: DemoScene[] = [
  // Swipe right, and the candle agrees
  {
    key: 'climb',
    timeframe: '1m',
    candles: buildCandles(7, 0.28),
    movePct: 2.4,
    auto: { call: 'PUMP', atMs: 2800 },
  },
  // Swipe left, and the candle agrees
  {
    key: 'slide',
    timeframe: '15m',
    candles: buildCandles(23, -0.3),
    movePct: -1.8,
    auto: { call: 'DUMP', atMs: 3400 },
  },
  // A chart that looks like a climb and is not, called in the last second: being rugged
  {
    key: 'trap',
    timeframe: '1m',
    candles: buildCandles(41, 0.32),
    movePct: -3.1,
    auto: { call: 'PUMP', atMs: 4200 },
  },
  // Nobody calls: the fuse reaches the keg
  { key: 'fuse', timeframe: '15m', candles: buildCandles(58, 0.04), movePct: 1.6, auto: null },
];

export function demoCallIsRight(scene: DemoScene, call: Direction): boolean {
  return call === 'PUMP' ? scene.movePct > 0 : scene.movePct < 0;
}

export type DemoStage = 'ask' | 'reveal' | 'result';

/** The one line above the chart. `ranked` is a signed-in player, whose run rides on a ticket. */
export function demoCaption(p: {
  scene: DemoScene;
  stage: DemoStage;
  call: Direction | null;
  ranked: boolean;
}): string {
  if (p.stage !== 'result') {
    if (!p.scene.auto) return 'Call it before the fuse burns out';
    return p.scene.auto.call === 'PUMP'
      ? 'Higher next? Swipe right to PUMP'
      : 'Lower next? Swipe left to DUMP';
  }
  if (!p.call) {
    return p.ranked ? 'Too slow: keg blows, ticket gone' : 'Too slow: keg blows, run over';
  }
  if (demoCallIsRight(p.scene, p.call)) {
    return p.ranked ? 'Right call: points, ticket stays' : 'Right call: points and a streak';
  }
  return p.ranked ? 'Wrong call: rugged, ticket gone' : 'Wrong call: rugged, run over';
}

/** The banner over the chart once the hidden candle has landed, or the fuse has burnt out. */
export function demoVerdict(
  scene: DemoScene,
  call: Direction | null,
): { win: boolean; label: string; detail: string } {
  if (!call) return { win: false, label: 'KEG BLEW!', detail: 'RUN OVER' };
  return demoCallIsRight(scene, call)
    ? { win: true, label: 'DIRECT HIT!', detail: '+63 PTS' }
    : { win: false, label: 'RUGGED!', detail: 'RUN OVER' };
}

export interface DemoStep {
  /** Which scene is on the chart. */
  index: number;
  /** Charts shown so far: a fresh key for every one, so the fog and the card start clean. */
  plays: number;
  stage: DemoStage;
  call: Direction | null;
}

export const DEMO_START: DemoStep = { index: 0, plays: 0, stage: 'ask', call: null };

export type DemoEvent =
  | { type: 'call'; direction: Direction }
  // The hidden candle reached its close
  | { type: 'landed' }
  // Nobody called before the fuse reached the keg
  | { type: 'burnt' }
  | { type: 'next' };

/** The loop's only moves. An event that does not belong to the current stage changes nothing. */
export function nextDemoStep(step: DemoStep, event: DemoEvent): DemoStep {
  if (event.type === 'call') {
    return step.stage === 'ask' ? { ...step, stage: 'reveal', call: event.direction } : step;
  }
  if (event.type === 'burnt') {
    return step.stage === 'ask' ? { ...step, stage: 'result' } : step;
  }
  if (event.type === 'landed') {
    return step.stage === 'reveal' ? { ...step, stage: 'result' } : step;
  }
  return {
    index: (step.index + 1) % DEMO_SCENES.length,
    plays: step.plays + 1,
    stage: 'ask',
    call: null,
  };
}
