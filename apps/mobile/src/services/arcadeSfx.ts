import AsyncStorage from '@react-native-async-storage/async-storage';
import { createAudioPlayer, setAudioModeAsync, type AudioPlayer } from 'expo-audio';
import * as Haptics from 'expo-haptics';
import { Platform } from 'react-native';

import boomWav from '../../assets/audio/boom.wav';
import coinsWav from '../../assets/audio/coins.wav';
import feverWav from '../../assets/audio/fever.wav';
import heartbeatWav from '../../assets/audio/heartbeat.wav';
import jitterWav from '../../assets/audio/jitter.wav';
import rugWav from '../../assets/audio/rug.wav';
import slamWav from '../../assets/audio/slam.wav';
import tapWav from '../../assets/audio/tap.wav';
import tickWav from '../../assets/audio/tick.wav';
import winWav from '../../assets/audio/win.wav';

export type ArcadeSfxName =
  | 'tick'
  | 'heartbeat'
  | 'slam'
  | 'jitter'
  | 'win'
  | 'fever'
  | 'rug'
  | 'boom'
  | 'tap'
  | 'coins';

const SFX_MUTED_KEY = 'rugrush_arcade_sfx_muted';

const NATIVE_SOURCES: Record<ArcadeSfxName, number> = {
  tick: tickWav,
  heartbeat: heartbeatWav,
  slam: slamWav,
  jitter: jitterWav,
  win: winWav,
  fever: feverWav,
  rug: rugWav,
  boom: boomWav,
  tap: tapWav,
  coins: coinsWav,
};

let mutedState = false;
// False until the saved choice has been read (or the player has made one this session)
let mutedKnown = false;
const mutedListeners = new Set<() => void>();

function notifyMutedListeners() {
  for (const listener of [...mutedListeners]) {
    try {
      listener();
    } catch {
      // A listener's failure never blocks the others
    }
  }
}

/** 'unknown' until the saved mute choice has been read; then 'muted' or 'on'. */
export type SfxMutedSnapshot = 'unknown' | 'muted' | 'on';

export function getSfxMutedSnapshot(): SfxMutedSnapshot {
  if (!mutedKnown) return 'unknown';
  return mutedState ? 'muted' : 'on';
}

/** Calls `listener` whenever the mute choice is read or changed. Returns the unsubscribe. */
export function subscribeSfxMuted(listener: () => void): () => void {
  mutedListeners.add(listener);
  return () => {
    mutedListeners.delete(listener);
  };
}
let nativeModeConfigured = false;
const nativePlayers = new Map<ArcadeSfxName, AudioPlayer>();
const nativePlaySeq = new Map<ArcadeSfxName, number>();

function warnDev(context: string, err: unknown) {
  if (typeof __DEV__ !== 'undefined' && __DEV__) {
    console.warn(`[arcadeSfx] ${context}:`, err);
  }
}

// Minimal Web Audio API typings so this compiles cleanly without DOM lib assumptions.
interface WebAudioParam {
  setValueAtTime(value: number, startTime: number): void;
  exponentialRampToValueAtTime(value: number, endTime: number): void;
  linearRampToValueAtTime(value: number, endTime: number): void;
}
interface WebAudioNode {
  connect(dest: WebAudioNode): void;
}
interface WebOscillatorNode extends WebAudioNode {
  type: 'sine' | 'triangle' | 'sawtooth' | 'square';
  frequency: WebAudioParam;
  start(when?: number): void;
  stop(when?: number): void;
}
interface WebGainNode extends WebAudioNode {
  gain: WebAudioParam;
}
interface WebAudioContextLike {
  state: string;
  currentTime: number;
  destination: WebAudioNode;
  resume(): Promise<void>;
  createOscillator(): WebOscillatorNode;
  createGain(): WebGainNode;
}

let webCtx: WebAudioContextLike | null = null;

function getWebAudioContext(): WebAudioContextLike | null {
  if (Platform.OS !== 'web') return null;
  const g = globalThis as unknown as {
    AudioContext?: new () => WebAudioContextLike;
    webkitAudioContext?: new () => WebAudioContextLike;
  };
  const Ctor = g.AudioContext ?? g.webkitAudioContext;
  if (!Ctor) return null;
  if (!webCtx) {
    try {
      webCtx = new Ctor();
    } catch {
      return null;
    }
  }
  return webCtx;
}

function playWebTone(
  ctx: WebAudioContextLike,
  opts: {
    type?: 'sine' | 'triangle' | 'sawtooth' | 'square';
    freqStart: number;
    freqEnd?: number;
    duration: number;
    delay?: number;
    volume?: number;
  },
) {
  const now = ctx.currentTime + (opts.delay ?? 0);
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  osc.type = opts.type ?? 'sine';
  osc.frequency.setValueAtTime(Math.max(20, opts.freqStart), now);
  if (opts.freqEnd && opts.freqEnd !== opts.freqStart) {
    osc.frequency.exponentialRampToValueAtTime(Math.max(20, opts.freqEnd), now + opts.duration);
  }
  const vol = opts.volume ?? 0.22;
  gain.gain.setValueAtTime(0.0001, now);
  gain.gain.linearRampToValueAtTime(vol, now + 0.008);
  gain.gain.exponentialRampToValueAtTime(0.0001, now + opts.duration);
  osc.connect(gain);
  gain.connect(ctx.destination);
  osc.start(now);
  osc.stop(now + opts.duration + 0.02);
}

function scheduleWebSfx(ctx: WebAudioContextLike, name: ArcadeSfxName, pitchRatio: number) {
  try {
    switch (name) {
      case 'tap':
        playWebTone(ctx, {
          type: 'sine',
          freqStart: 440 * pitchRatio,
          freqEnd: 250 * pitchRatio,
          duration: 0.05,
          volume: 0.2,
        });
        break;
      case 'tick':
        playWebTone(ctx, {
          type: 'triangle',
          freqStart: 1120 * pitchRatio,
          freqEnd: 680 * pitchRatio,
          duration: 0.055,
          volume: 0.16,
        });
        break;
      case 'heartbeat':
        playWebTone(ctx, {
          type: 'sine',
          freqStart: 98,
          freqEnd: 42,
          duration: 0.11,
          delay: 0,
          volume: 0.34,
        });
        playWebTone(ctx, {
          type: 'sine',
          freqStart: 82,
          freqEnd: 36,
          duration: 0.11,
          delay: 0.11,
          volume: 0.24,
        });
        break;
      case 'slam':
        playWebTone(ctx, {
          type: 'triangle',
          freqStart: 230 * pitchRatio,
          freqEnd: 52,
          duration: 0.14,
          volume: 0.34,
        });
        playWebTone(ctx, {
          type: 'square',
          freqStart: 140 * pitchRatio,
          freqEnd: 46,
          duration: 0.07,
          volume: 0.12,
        });
        break;
      case 'jitter':
        playWebTone(ctx, {
          type: 'square',
          freqStart: 620 * pitchRatio,
          freqEnd: 780 * pitchRatio,
          duration: 0.04,
          volume: 0.09,
        });
        break;
      case 'win': {
        const notes = [523.25, 659.25, 783.99, 1046.5];
        notes.forEach((n, i) => {
          playWebTone(ctx, {
            type: i === notes.length - 1 ? 'triangle' : 'sine',
            freqStart: n * pitchRatio,
            duration: 0.16,
            delay: i * 0.05,
            volume: 0.2,
          });
        });
        break;
      }
      case 'fever': {
        const chord = [440, 554.37, 659.25, 880, 1108.73];
        chord.forEach((n, i) => {
          playWebTone(ctx, {
            type: 'sawtooth',
            freqStart: n * pitchRatio,
            duration: 0.24,
            delay: i * 0.055,
            volume: 0.11,
          });
          playWebTone(ctx, {
            type: 'triangle',
            freqStart: n * pitchRatio,
            duration: 0.28,
            delay: i * 0.055,
            volume: 0.16,
          });
        });
        break;
      }
      case 'rug':
        playWebTone(ctx, {
          type: 'sawtooth',
          freqStart: 185,
          freqEnd: 38,
          duration: 0.38,
          volume: 0.22,
        });
        playWebTone(ctx, {
          type: 'sine',
          freqStart: 130,
          freqEnd: 32,
          duration: 0.42,
          volume: 0.3,
        });
        break;
      case 'boom':
        playWebTone(ctx, {
          type: 'sawtooth',
          freqStart: 120,
          freqEnd: 28,
          duration: 0.45,
          volume: 0.26,
        });
        playWebTone(ctx, {
          type: 'sine',
          freqStart: 90,
          freqEnd: 24,
          duration: 0.48,
          volume: 0.34,
        });
        break;
      case 'coins':
        // The till: a clack, then two strokes of its bell
        playWebTone(ctx, {
          type: 'square',
          freqStart: 320,
          freqEnd: 140,
          duration: 0.04,
          volume: 0.1,
        });
        [2100, 2800].forEach((freq, i) => {
          playWebTone(ctx, {
            type: 'triangle',
            freqStart: freq * pitchRatio,
            duration: 0.3,
            delay: 0.09 + i * 0.125,
            volume: 0.16,
          });
        });
        break;
    }
  } catch (err) {
    warnDev(`playWebSfx(${name}) failed`, err);
  }
}

function playWebSfx(name: ArcadeSfxName, pitchRatio: number) {
  const ctx = getWebAudioContext();
  if (!ctx) return;

  if (ctx.state === 'suspended') {
    void ctx
      .resume()
      .then(() => {
        if (!mutedState) {
          scheduleWebSfx(ctx, name, pitchRatio);
        }
      })
      .catch(() => {});
    return;
  }

  scheduleWebSfx(ctx, name, pitchRatio);
}

export async function ensureNativeAudioMode() {
  if (nativeModeConfigured || Platform.OS === 'web') return;
  nativeModeConfigured = true;
  try {
    await setAudioModeAsync({
      playsInSilentMode: true,
      interruptionMode: 'mixWithOthers',
    });
  } catch (err) {
    nativeModeConfigured = false;
    warnDev('setAudioModeAsync failed', err);
  }
}

function playNativeSfx(name: ArcadeSfxName, pitchRatio: number, volume?: number) {
  void ensureNativeAudioMode();
  try {
    let player = nativePlayers.get(name);
    if (!player) {
      player = createAudioPlayer(NATIVE_SOURCES[name]);
      nativePlayers.set(name, player);
    }
    const clampedRate = Math.max(0.75, Math.min(1.65, pitchRatio));
    player.shouldCorrectPitch = false;
    // `playbackRate` is getter-only on native expo-audio AudioPlayer (Android & iOS);
    // assigning to it throws a TypeError in strict mode and aborts playback.
    player.setPlaybackRate(clampedRate);
    player.volume = volume ?? (name === 'jitter' ? 0.5 : 0.9);

    const seq = (nativePlaySeq.get(name) ?? 0) + 1;
    nativePlaySeq.set(name, seq);

    const startPlayback = () => {
      if (mutedState || nativePlaySeq.get(name) !== seq || nativePlayers.get(name) !== player) {
        return;
      }
      try {
        player.play();
      } catch (err) {
        warnDev(`play(${name}) failed`, err);
      }
    };

    void player
      .seekTo(0, 0, 0)
      .then(startPlayback)
      .catch((err) => {
        warnDev(`seekTo(${name}) failed`, err);
        startPlayback();
      });
  } catch (err) {
    warnDev(`playNativeSfx(${name}) failed`, err);
  }
}

export async function loadSfxMuted(): Promise<boolean> {
  try {
    const raw = await AsyncStorage.getItem(SFX_MUTED_KEY);
    mutedState = raw === '1';
  } catch {
    // Keep the current choice
  }
  mutedKnown = true;
  notifyMutedListeners();
  return mutedState;
}

export async function setSfxMuted(muted: boolean): Promise<void> {
  mutedState = muted;
  mutedKnown = true;
  notifyMutedListeners();
  try {
    await AsyncStorage.setItem(SFX_MUTED_KEY, muted ? '1' : '0');
  } catch {
    // Non-fatal persistence failure
  }
}

export function isSfxMuted(): boolean {
  return mutedState;
}

export function playArcadeSfx(
  name: ArcadeSfxName,
  options?: { pitchRatio?: number; volume?: number },
): void {
  if (mutedState) return;
  const pitchRatio = options?.pitchRatio ?? 1;
  if (Platform.OS === 'web') {
    playWebSfx(name, pitchRatio);
  } else {
    playNativeSfx(name, pitchRatio, options?.volume);
  }
}

/**
 * The sound of pressing a button: a knock on the hull. 'main' is a full button, 'small' a chip,
 * tab or text link (higher and quieter, so a row of them does not thud).
 */
export function playButtonTap(kind: 'main' | 'small' = 'main'): void {
  if (kind === 'main') {
    playArcadeSfx('tap', { pitchRatio: 1, volume: 0.7 });
  } else {
    playArcadeSfx('tap', { pitchRatio: 1.22, volume: 0.5 });
  }
}

/** `onPressIn` handler for chips, tabs and text links. */
export function playSmallButtonTap(): void {
  playButtonTap('small');
}

// One recording of a cash register serves both: as it is for a payment, and a little quicker
// and higher when the money comes the other way, so the two can be told apart
const COINS_VOLUME = 0.9;
const COINS_RETURNED_RATE = 1.12;

/** The till rings: tickets were paid for and are in the stack. */
export function playCoinsPaid(): void {
  playArcadeSfx('coins', { pitchRatio: 1, volume: COINS_VOLUME });
}

/** The till rings higher: a cash-out was accepted, or a payout reached the wallet. */
export function playCoinsReturned(): void {
  playArcadeSfx('coins', { pitchRatio: COINS_RETURNED_RATE, volume: COINS_VOLUME });
}

/** Pre-warms native SFX players so the first call/reveal has zero audio latency. */
export function warmupArcadeSfx(): void {
  if (Platform.OS === 'web') return;
  void ensureNativeAudioMode();
  for (const name of Object.keys(NATIVE_SOURCES) as ArcadeSfxName[]) {
    if (!nativePlayers.has(name)) {
      try {
        nativePlayers.set(name, createAudioPlayer(NATIVE_SOURCES[name]));
      } catch {
        // Ignore warmup failures on unsupported platforms/tests
      }
    }
  }
}

export function releaseArcadeSfx(): void {
  for (const player of nativePlayers.values()) {
    try {
      player.remove();
    } catch {
      // Ignore cleanup errors
    }
  }
  nativePlayers.clear();
  nativePlaySeq.clear();
}

// Escalating Haptic patterns tuned for mobile tactile tension
export function triggerHeartbeatHaptic(urgentLevel: 1 | 2 | 3): void {
  if (Platform.OS === 'web') return;
  const firstStyle =
    urgentLevel >= 3
      ? Haptics.ImpactFeedbackStyle.Heavy
      : urgentLevel === 2
        ? Haptics.ImpactFeedbackStyle.Medium
        : Haptics.ImpactFeedbackStyle.Light;
  void Haptics.impactAsync(firstStyle).catch(() => {});
  setTimeout(() => {
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
  }, 110);
}

export function triggerSlamHaptic(): void {
  if (Platform.OS === 'web') return;
  void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Heavy).catch(() => {});
}

export function triggerJitterHaptic(): void {
  if (Platform.OS === 'web') return;
  void Haptics.selectionAsync().catch(() => {});
}

export function triggerWinHaptic(streak: number): void {
  if (Platform.OS === 'web') return;
  void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
  if (streak >= 3) {
    setTimeout(() => {
      void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Heavy).catch(() => {});
    }, 95);
  }
}

export function triggerRugHaptic(): void {
  if (Platform.OS === 'web') return;
  void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error).catch(() => {});
  setTimeout(() => {
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Heavy).catch(() => {});
  }, 120);
}
