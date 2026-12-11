import { createAudioPlayer, type AudioPlayer } from 'expo-audio';
import { Platform } from 'react-native';

import lobbyWav from '../../assets/audio/lobby-theme.wav';
import roundWav from '../../assets/audio/blitz-round.wav';
import { ensureNativeAudioMode, type SfxMutedSnapshot } from './arcadeSfx';

/** 'lobby' everywhere in the app; 'round' while a Blitz call is live. */
export type MusicScene = 'lobby' | 'round';

export interface MusicWanted {
  /** The app's main screens are up. */
  onStage: boolean;
  /** A Blitz call is live (from the swipe until the result). */
  inRound: boolean;
  /** The app is in the foreground (not behind the wallet or the home screen). */
  appActive: boolean;
  sound: SfxMutedSnapshot;
}

const SOURCES: Record<MusicScene, number> = { lobby: lobbyWav, round: roundWav };
// The lobby sits well back, under the Arcade's effects too; the round tune stays under the
// heartbeat, the ticks and the fuse
const VOLUMES: Record<MusicScene, number> = { lobby: 0.3, round: 0.46 };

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
  // 'unknown' stays silent: the saved mute choice has not been read yet
  if (!wanted.onStage || !wanted.appActive || wanted.sound !== 'on') return null;
  return wanted.inRound ? 'round' : 'lobby';
}

const players: Partial<Record<MusicScene, AudioPlayer>> = {};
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
 * Makes the music match `wanted`: the lobby tune across the app, the round tune while a Blitz
 * call is live, silence otherwise. Safe to call on every change; a failure in the audio layer is
 * swallowed and the next change starts clean.
 */
export function syncMusic(wanted: MusicWanted): void {
  if (Platform.OS === 'web') return;
  const scene = musicScene(wanted);
  if (!wanted.inRound || !wanted.onStage) roundEntered = false;
  if (scene === heard) return;
  changeSeq += 1;
  try {
    if (heard) players[heard]?.pause();
    heard = scene;
    if (scene === 'lobby') {
      playerFor('lobby').play();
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
  wantedNow = { ...wantedNow, ...change };
  syncMusic(wantedNow);
}

export function releaseMusic(): void {
  wantedNow = NOTHING_WANTED;
  changeSeq += 1;
  heard = null;
  roundEntered = false;
  roundsStarted = 0;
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
