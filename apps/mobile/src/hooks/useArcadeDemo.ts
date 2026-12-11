import { useCallback, useEffect, useReducer } from 'react';
import type { Direction } from '../types/api';
import {
  DEMO_SCENES,
  DEMO_START,
  DEMO_TIMING,
  nextDemoStep,
  type DemoScene,
  type DemoStep,
} from '../utils/arcadeDemo';

export interface UseArcadeDemoReturn {
  scene: DemoScene;
  step: DemoStep;
  /** Changes with every chart shown, so the card and the fog start clean. */
  playKey: string;
  /** A call on the demo chart: the loop's own swipe, or the player trying one. */
  call: (direction: Direction) => void;
  /** The hidden candle reached its close. */
  landed: () => void;
}

/** If the card's swipe never reports back, the loop makes the call itself this much later. */
const SWIPE_FALLBACK_MS = 500;

/**
 * Runs the how-to-play loop while `active`: waits for a swipe under a burning fuse, swipes the
 * card itself when none comes (`swipe` plays the real card's stamp and reports back through
 * `call`) or lets the fuse burn out, shows the verdict, then deals the next canned chart.
 * Paused, it holds its place; a chart that was still asking starts its fuse again.
 */
export function useArcadeDemo(
  active: boolean,
  swipe: (direction: Direction) => void,
): UseArcadeDemoReturn {
  const [step, dispatch] = useReducer(nextDemoStep, DEMO_START);
  const scene = DEMO_SCENES[step.index];
  const { stage, plays } = step;
  const auto = scene.auto;

  useEffect(() => {
    if (!active) return;
    const timers: ReturnType<typeof setTimeout>[] = [];
    if (stage === 'ask') {
      if (auto) {
        timers.push(setTimeout(() => swipe(auto.call), auto.atMs));
        timers.push(
          setTimeout(
            () => dispatch({ type: 'call', direction: auto.call }),
            auto.atMs + SWIPE_FALLBACK_MS,
          ),
        );
      } else {
        timers.push(setTimeout(() => dispatch({ type: 'burnt' }), DEMO_TIMING.fuseMs));
      }
    } else if (stage === 'reveal') {
      // The chart reports the landing itself; this only keeps the loop moving if it cannot
      timers.push(setTimeout(() => dispatch({ type: 'landed' }), DEMO_TIMING.revealMaxMs));
    } else {
      timers.push(setTimeout(() => dispatch({ type: 'next' }), DEMO_TIMING.resultMs));
    }
    return () => timers.forEach(clearTimeout);
  }, [active, auto, plays, stage, swipe]);

  const call = useCallback((direction: Direction) => dispatch({ type: 'call', direction }), []);
  const landed = useCallback(() => dispatch({ type: 'landed' }), []);

  return { scene, step, playKey: `demo-${plays}`, call, landed };
}
