import React, { useCallback, useEffect, useEffectEvent, useState } from 'react';
import { Pressable, StyleSheet, Text, View, useWindowDimensions } from 'react-native';
import { useReducedMotion } from 'react-native-reanimated';
import { StatusBar } from 'expo-status-bar';
import { pirateTheme } from '../theme/pirateTheme';
import { Sprite, spriteHeight } from './art/Sprite';
import { SPRITES } from './art/sprites';
import { WaveWipe } from './art/WaveWipe';
import { getSfxMutedSnapshot, loadSfxMuted } from '../services/arcadeSfx';
import { playIntroCue, releaseIntroSfx, warmupIntroSfx } from '../services/introSfx';
import {
  introCueFor,
  nextIntroPhase,
  type IntroEvent,
  type IntroPhase,
} from './introSequence';

/** Which of the three sheets is on screen. */
type Scene = 'roll' | 'crown' | 'plunge';

const SCENES: readonly Scene[] = ['roll', 'crown', 'plunge'];
const SHEET = { roll: 'introRoll', crown: 'introCrown', plunge: 'introPlunge' } as const;

/** The hat lands on frame 7 of `intro-crown`; the wordmark cuts in on the burst that follows. */
const WORDMARK_IN_MS = (8 / SPRITES.introCrown.fps) * 1000;
/** The diving logo passes over the wordmark on frame 10 of `intro-plunge` and takes it along. */
const WORDMARK_OUT_MS = (10 / SPRITES.introPlunge.fps) * 1000;
/** Reduced motion: how long the still logo is shown before the cut to the app. */
const STILL_HOLD_MS = 500;
/** If a sheet never reports that it decoded, start anyway rather than sit on an empty screen. */
const DECODE_GRACE_MS = 1200;
/** If the saved session never finishes loading, show the app anyway rather than hold the logo forever. */
const READY_GRACE_MS = 4000;
/** The splash and the wave ring on after the intro unmounts; their players are freed after this. */
const SOUND_TAIL_MS = 2500;

export interface IntroSceneProps {
  /** The app underneath can be shown (the saved session has been restored). */
  ready: boolean;
  /**
   * The logo has left and the wave is about to cover the screen: mount the app now, so it is
   * already drawn when the wave lifts. It stays hidden behind the intro until then.
   */
  onHandOff: () => void;
  /** The wave has left the screen; unmount the intro. */
  onDone: () => void;
}

/**
 * The opening of the app, played over the plain navy the native splash leaves behind: the coin
 * rolls in, the straw hat lands on it and it becomes the logo, the logo dives, and the wave
 * that changes tabs rises over the empty scene and lifts on the Arcade screen.
 *
 * Every drawing is a sprite-sheet frame. A tap skips to the wave.
 */
export function IntroScene({ ready: appReady, onHandOff, onDone }: IntroSceneProps) {
  const { width, height } = useWindowDimensions();
  const reducedMotion = useReducedMotion();
  const [phase, setPhase] = useState<IntroPhase>(reducedMotion ? 'hold' : 'roll');
  // The sheet last shown: it stays (frozen) under the wave when the player skips
  const [scene, setScene] = useState<Scene>(reducedMotion ? 'crown' : 'roll');
  const [decoded, setDecoded] = useState(0);
  const [graceOver, setGraceOver] = useState(false);
  const [wordmark, setWordmark] = useState(reducedMotion);
  const [stillShown, setStillShown] = useState(false);
  const [waitedOut, setWaitedOut] = useState(false);
  const ready = appReady || waitedOut;

  const started = decoded >= SCENES.length || graceOver;

  const send = useCallback(
    (event: IntroEvent) => {
      setPhase((current) => nextIntroPhase(current, event, { reducedMotion, ready }));
    },
    [ready, reducedMotion],
  );

  if ((phase === 'roll' || phase === 'crown' || phase === 'plunge') && phase !== scene) {
    setScene(phase);
  }

  // The app became ready while the finished logo was waiting for it
  const [wasReady, setWasReady] = useState(ready);
  if (ready !== wasReady) {
    setWasReady(ready);
    if (ready && (!reducedMotion || stillShown)) {
      setPhase(nextIntroPhase(phase, 'ready', { reducedMotion, ready }));
    }
  }

  useEffect(() => {
    const timer = setTimeout(() => setGraceOver(true), DECODE_GRACE_MS);
    return () => clearTimeout(timer);
  }, []);

  // Sound: the players are loaded while the sheets decode, and the saved mute choice is read
  // now, because the screens that normally read it are not mounted yet
  useEffect(() => {
    warmupIntroSfx();
    if (getSfxMutedSnapshot() === 'unknown') void loadSfxMuted();
    return () => {
      setTimeout(releaseIntroSfx, SOUND_TAIL_MS);
    };
  }, []);

  // Each scene starts its own sound; the files are timed to the frames of the sheets
  useEffect(() => {
    if (!started) return;
    const cue = introCueFor(phase);
    if (cue) playIntroCue(cue);
  }, [phase, started]);

  useEffect(() => {
    const timer = setTimeout(() => setWaitedOut(true), READY_GRACE_MS);
    return () => clearTimeout(timer);
  }, []);

  useEffect(() => {
    if (phase !== 'crown' && phase !== 'plunge') return;
    const timer = setTimeout(
      () => setWordmark(phase === 'crown'),
      phase === 'crown' ? WORDMARK_IN_MS : WORDMARK_OUT_MS,
    );
    return () => clearTimeout(timer);
  }, [phase]);

  useEffect(() => {
    if (!reducedMotion || phase !== 'hold' || !started) return;
    const timer = setTimeout(() => {
      setStillShown(true);
      send('holdElapsed');
    }, STILL_HOLD_MS);
    return () => clearTimeout(timer);
  }, [phase, reducedMotion, send, started]);

  // With no wave to hide the swap, the app is mounted behind the still logo instead
  const handOff =
    phase === 'wave' || phase === 'reveal' || phase === 'done' || (reducedMotion && started && ready);
  const announce = useEffectEvent((leaving: boolean, finished: boolean) => {
    if (leaving) onHandOff();
    if (finished) onDone();
  });
  useEffect(() => {
    announce(handOff, phase === 'done');
  }, [handOff, phase]);

  const spriteWidth = Math.round(Math.min(300, width * 0.74));
  const cell = spriteHeight('introCrown', spriteWidth);
  const top = Math.round(height * 0.42 - cell / 2);
  const left = Math.round((width - spriteWidth) / 2);

  // From `reveal` on, the wave alone is left: the app shows through underneath it
  const covering = phase !== 'reveal' && phase !== 'done';
  const playing = (target: Scene) => started && phase === target;

  return (
    <View
      pointerEvents={covering ? 'auto' : 'none'}
      style={[StyleSheet.absoluteFill, covering && styles.backdrop]}
    >
      <StatusBar style="light" />
      {covering ? (
        <>
          {/* Under the sprites: the diving logo passes in front of it */}
          {wordmark && started ? (
            <Text
              allowFontScaling={false}
              style={[styles.wordmark, { top: top + Math.round(cell * 0.895) }]}
            >
              RugRush
            </Text>
          ) : null}
          {SCENES.map((name) => (
            <Sprite
              key={name}
              name={SHEET[name]}
              width={spriteWidth}
              playing={playing(name)}
              onLoad={() => setDecoded((n) => n + 1)}
              onEnd={() => {
                if (phase === name) send('spriteEnd');
              }}
              // Every sheet is mounted from the start so its bitmap is decoded before its turn
              style={[styles.sprite, { left, top }, (scene !== name || !started) && styles.hidden]}
            />
          ))}
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Skip intro"
            style={StyleSheet.absoluteFill}
            onPress={() => send('skip')}
          />
        </>
      ) : null}
      <WaveWipe
        trigger={phase === 'roll' || phase === 'crown' || phase === 'hold' || phase === 'plunge' ? 0 : 1}
        onCovered={() => send('waveCovered')}
        onDone={() => send('waveDone')}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  backdrop: {
    backgroundColor: pirateTheme.colors.abyssalSea,
  },
  sprite: {
    position: 'absolute',
  },
  hidden: {
    opacity: 0,
  },
  wordmark: {
    position: 'absolute',
    left: 0,
    right: 0,
    textAlign: 'center',
    fontFamily: pirateTheme.fonts.display,
    fontSize: 44,
    lineHeight: 52,
    letterSpacing: 0.5,
    color: pirateTheme.colors.treasureGold,
    textShadowColor: pirateTheme.colors.ink,
    textShadowOffset: { width: 3, height: 4 },
    textShadowRadius: 0,
  },
});
