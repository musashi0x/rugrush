import { createAudioPlayer, type AudioPlayer } from 'expo-audio';
import { Platform } from 'react-native';

import crownWav from '../../assets/audio/intro-crown.wav';
import plungeWav from '../../assets/audio/intro-plunge.wav';
import rollWav from '../../assets/audio/intro-roll.wav';
import waveWav from '../../assets/audio/intro-wave.wav';
import type { IntroCue } from '../components/introSequence';
import { ensureNativeAudioMode, getSfxMutedSnapshot } from './arcadeSfx';

/**
 * The sounds of the opening sequence, one per scene. Each file is timed to the frames of its
 * sprite sheet (scripts/make_pirate_audio.py), so it only has to start with the scene.
 */
const SOURCES: Record<IntroCue, number> = {
  roll: rollWav,
  crown: crownWav,
  plunge: plungeWav,
  wave: waveWav,
};
const VOLUME = 0.85;

const players: Partial<Record<IntroCue, AudioPlayer>> = {};
// Bumped when a cue is played or cut, so a start that arrives late knows it has been overtaken
const playSeq: Record<IntroCue, number> = { roll: 0, crown: 0, plunge: 0, wave: 0 };

function warnDev(context: string, err: unknown) {
  if (typeof __DEV__ !== 'undefined' && __DEV__) {
    console.warn(`[introSfx] ${context}:`, err);
  }
}

function playerFor(cue: IntroCue): AudioPlayer {
  const existing = players[cue];
  if (existing) return existing;
  void ensureNativeAudioMode();
  const created = createAudioPlayer(SOURCES[cue]);
  created.volume = VOLUME;
  players[cue] = created;
  return created;
}

/** Loads the four players before the first scene, so its sound does not start late. */
export function warmupIntroSfx(): void {
  if (Platform.OS === 'web') return;
  for (const cue of Object.keys(SOURCES) as IntroCue[]) {
    try {
      playerFor(cue);
    } catch (err) {
      warnDev(`warmup(${cue}) failed`, err);
    }
  }
}

function cut(cue: IntroCue): void {
  playSeq[cue] += 1;
  try {
    players[cue]?.pause();
  } catch {
    // Ignore: it is being dropped either way
  }
}

/**
 * Plays a scene's sound from the top. Silent unless the saved sound choice is known to be on.
 * The wave arriving cuts the coin and the hat (a skip brought it early); the splash rings on.
 */
export function playIntroCue(cue: IntroCue): void {
  if (Platform.OS === 'web' || getSfxMutedSnapshot() !== 'on') return;
  try {
    if (cue === 'wave') {
      cut('roll');
      cut('crown');
    }
    const player = playerFor(cue);
    playSeq[cue] += 1;
    const seq = playSeq[cue];
    const start = () => {
      if (playSeq[cue] !== seq || players[cue] !== player) return;
      try {
        player.play();
      } catch (err) {
        warnDev(`play(${cue}) failed`, err);
      }
    };
    void player.seekTo(0).then(start, start);
  } catch (err) {
    warnDev(`cue(${cue}) failed`, err);
  }
}

export function releaseIntroSfx(): void {
  for (const cue of Object.keys(players) as IntroCue[]) {
    const player = players[cue];
    delete players[cue];
    playSeq[cue] += 1;
    try {
      player?.remove();
    } catch {
      // Ignore cleanup errors
    }
  }
}
