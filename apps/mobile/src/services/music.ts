import { createAudioPlayer, type AudioPlayer } from 'expo-audio';
import { Platform } from 'react-native';

import lobbyWav from '../../assets/audio/lobby-theme.wav';
import loginWav from '../../assets/audio/login-theme.wav';
import roundWav from '../../assets/audio/blitz-round.wav';
import defeatWav from '../../assets/audio/result-defeat.wav';
import drawWav from '../../assets/audio/result-draw.wav';
import victoryWav from '../../assets/audio/result-victory.wav';
import { ensureNativeAudioMode, type SfxMutedSnapshot } from './arcadeSfx';

/** 'lobby' across the app; 'login' on the sign-in screen; 'round' while a Blitz call is live. */
export type MusicScene = 'lobby' | 'login' | 'round';

export interface MusicWanted {
  /** The app's main screens are up. */
  onStage: boolean;
  /** The sign-in screen is up. */
  onLogin: boolean;
  /** A Blitz call is live (from the swipe until the result). */
  inRound: boolean;
  /** The app is in the foreground (not behind the wallet or the home screen). */
  appActive: boolean;
  sound: SfxMutedSnapshot;
}

const SOURCES: Record<MusicScene, number> = { lobby: lobbyWav, login: loginWav, round: roundWav };
// The lobby sits well back, under the Arcade's effects too; the round tune stays under the
// heartbeat, the ticks and the fuse
const VOLUMES: Record<MusicScene, number> = { lobby: 0.3, login: 0.34, round: 0.46 };

// The round tune is four eight-bar sections of 6/8 at 116 dotted quarters a minute
// (scripts/make_pirate_audio.py). Each round enters at the top of the next one, so a run of
// five-second rounds does not play the same five seconds every time.
const ROUND_SECTIONS = 4;
const ROUND_SECTION_SECONDS = (8 * 6 * 60) / 116 / 3;

export function roundThemeEntrySeconds(roundIndex: number): number {
  return (roundIndex % ROUND_SECTIONS) * ROUND_SECTION_SECONDS;
}

/** Which tune should be heard right now; null for silence. */
export function musicScene(wanted: MusicWanted): MusicScene | null {
  if (!canSound(wanted)) return null;
  if (wanted.inRound) return 'round';
  return wanted.onLogin ? 'login' : 'lobby';
}

function canSound(wanted: MusicWanted): boolean {
  // 'unknown' stays silent: the saved mute choice has not been read yet
  return wanted.onStage && wanted.appActive && wanted.sound === 'on';
}

/** The short tune a Blitz result plays: a win, a loss, or a flat price. */
export type ResultStinger = 'victory' | 'defeat' | 'draw';

const STINGER_SOURCES: Record<ResultStinger, number> = {
  victory: victoryWav,
  defeat: defeatWav,
  draw: drawWav,
};
// The lengths of the rendered files (STINGER_SECONDS in scripts/make_pirate_audio.py)
const STINGER_SECONDS: Record<ResultStinger, number> = { victory: 2.8, defeat: 2.7, draw: 1.8 };
const STINGER_VOLUME = 0.85;
const STINGER_STREAK_STEPS = 4;

/** A first win plays as written; each further win of a streak a semitone higher, up to four. */
export function resultStingerRate(streak: number): number {
  const steps = Math.max(0, Math.min(STINGER_STREAK_STEPS, Math.floor(streak) - 1));
  return 2 ** (steps / 12);
}

const players: Partial<Record<MusicScene, AudioPlayer>> = {};
const stingerPlayers: Partial<Record<ResultStinger, AudioPlayer>> = {};
// The stinger sounding now. While there is one, both tunes stay quiet.
let stinger: ResultStinger | null = null;
let stingerTimer: ReturnType<typeof setTimeout> | null = null;
let stingerSeq = 0;
let heard: MusicScene | null = null;
// True once the round tune has been started for the round now live
let roundEntered = false;
let roundsStarted = 0;
// Bumped on every change, so a seek that finishes late knows it has been overtaken
let changeSeq = 0;

function warnDev(context: string, err: unknown) {
  if (typeof __DEV__ !== 'undefined' && __DEV__) {
    console.warn(`[music] ${context}:`, err);
  }
}

function playerFor(scene: MusicScene): AudioPlayer {
  const existing = players[scene];
  if (existing) return existing;
  void ensureNativeAudioMode();
  const created = createAudioPlayer(SOURCES[scene]);
  created.loop = true;
  created.volume = VOLUMES[scene];
  players[scene] = created;
  return created;
}

function startRound(): void {
  const player = playerFor('round');
  if (roundEntered) {
    // Back from the wallet or unmuted mid-round: carry on from where it stopped
    player.play();
    return;
  }
  roundEntered = true;
  const entry = roundThemeEntrySeconds(roundsStarted);
  roundsStarted += 1;
  if (entry === 0 && roundsStarted === 1) {
    player.play();
    return;
  }
  const seq = changeSeq;
  const playIfStillWanted = () => {
    if (seq !== changeSeq || heard !== 'round' || players.round !== player) return;
    try {
      player.play();
    } catch (err) {
      warnDev('play(round) failed', err);
    }
  };
  void player.seekTo(entry).then(playIfStillWanted, playIfStillWanted);
}

/**
 * Makes the music match `wanted`: the lobby tune across the app, the sign-in tune on the sign-in
 * screen, the round tune while a Blitz call is live, silence otherwise. Safe to call on every change; a failure in the audio layer is
 * swallowed and the next change starts clean.
 */
export function syncMusic(wanted: MusicWanted): void {
  if (Platform.OS === 'web') return;
  if (stinger && !canSound(wanted)) stopStinger();
  const scene = stinger ? null : musicScene(wanted);
  if (!wanted.inRound || !wanted.onStage) roundEntered = false;
  if (scene === heard) return;
  changeSeq += 1;
  try {
    if (heard) players[heard]?.pause();
    heard = scene;
    if (scene === 'lobby' || scene === 'login') {
      playerFor(scene).play();
    } else if (scene === 'round') {
      startRound();
    }
  } catch (err) {
    warnDev('sync failed', err);
    releaseMusic();
  }
}

const NOTHING_WANTED: MusicWanted = {
  onStage: false,
  onLogin: false,
  inRound: false,
  appActive: false,
  sound: 'unknown',
};
let wantedNow: MusicWanted = NOTHING_WANTED;

/**
 * Changes part of what is wanted and applies it. The app shell reports the stage, the
 * foreground and the mute choice; the Blitz screen reports only whether a call is live.
 */
export function updateMusic(change: Partial<MusicWanted>): void {
  // The next call going live cuts the last result short
  if (change.inRound && !wantedNow.inRound) stopStinger();
  wantedNow = { ...wantedNow, ...change };
  syncMusic(wantedNow);
}

function stopStinger(): void {
  if (stingerTimer !== null) clearTimeout(stingerTimer);
  stingerTimer = null;
  stingerSeq += 1;
  const sounding = stinger;
  stinger = null;
  if (!sounding) return;
  try {
    stingerPlayers[sounding]?.pause();
  } catch {
    // Ignore: it is being dropped either way
  }
}

/**
 * Plays a result over silence: the tune that was playing stops, and the lobby tune comes back
 * when the stinger has run its length. Returns false, having changed nothing, when it cannot be
 * heard (sound off or not yet known, app in the background, web), so the caller can fall back.
 */
export function playResultStinger(name: ResultStinger, options?: { streak?: number }): boolean {
  if (Platform.OS === 'web' || !canSound(wantedNow)) return false;
  try {
    stopStinger();
    let player = stingerPlayers[name];
    if (!player) {
      void ensureNativeAudioMode();
      player = createAudioPlayer(STINGER_SOURCES[name]);
      player.loop = false;
      player.volume = STINGER_VOLUME;
      stingerPlayers[name] = player;
    }
    const rate = name === 'victory' ? resultStingerRate(options?.streak ?? 1) : 1;
    player.shouldCorrectPitch = false;
    player.setPlaybackRate(rate);

    changeSeq += 1;
    if (heard) players[heard]?.pause();
    heard = null;
    stinger = name;
    const seq = stingerSeq;
    const sounding = player;
    const playIfStillWanted = () => {
      if (seq !== stingerSeq || stinger !== name) return;
      try {
        sounding.play();
      } catch (err) {
        warnDev(`play(${name}) failed`, err);
      }
    };
    void sounding.seekTo(0).then(playIfStillWanted, playIfStillWanted);
    stingerTimer = setTimeout(
      () => {
        stingerTimer = null;
        stinger = null;
        syncMusic(wantedNow);
      },
      (STINGER_SECONDS[name] / rate) * 1000,
    );
    return true;
  } catch (err) {
    warnDev(`stinger(${name}) failed`, err);
    stopStinger();
    syncMusic(wantedNow);
    return false;
  }
}

export function releaseMusic(): void {
  wantedNow = NOTHING_WANTED;
  changeSeq += 1;
  heard = null;
  roundEntered = false;
  roundsStarted = 0;
  stopStinger();
  for (const name of Object.keys(stingerPlayers) as ResultStinger[]) {
    const player = stingerPlayers[name];
    delete stingerPlayers[name];
    try {
      player?.remove();
    } catch {
      // Ignore cleanup errors
    }
  }
  for (const scene of Object.keys(players) as MusicScene[]) {
    const player = players[scene];
    delete players[scene];
    try {
      player?.remove();
    } catch {
      // Ignore cleanup errors
    }
  }
}
