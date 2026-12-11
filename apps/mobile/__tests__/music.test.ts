import { beforeEach, describe, expect, it, vi } from 'vitest';
import lobbyWav from '../assets/audio/lobby-theme.wav';
import roundWav from '../assets/audio/blitz-round.wav';
import {
  roundThemeEntrySeconds,
  releaseMusic,
  musicScene,
  syncMusic,
  type MusicWanted,
  updateMusic,
} from '../src/services/music';

interface MockPlayer {
  source: unknown;
  play: ReturnType<typeof vi.fn>;
  pause: ReturnType<typeof vi.fn>;
  seekTo: ReturnType<typeof vi.fn>;
  remove: ReturnType<typeof vi.fn>;
  volume: number;
  loop: boolean;
  shouldCorrectPitch: boolean;
}

const { platformState, players, createAudioPlayerMock } = vi.hoisted(() => {
  const platformState = { OS: 'android' as 'android' | 'ios' | 'web' };
  const players: MockPlayer[] = [];
  const createAudioPlayerMock = vi.fn((source: unknown) => {
    const player: MockPlayer = {
      source,
      play: vi.fn(),
      pause: vi.fn(),
      seekTo: vi.fn(async () => undefined),
      remove: vi.fn(),
      volume: 1,
      loop: false,
      shouldCorrectPitch: true,
    };
    players.push(player);
    return player;
  });
  return { platformState, players, createAudioPlayerMock };
});

vi.mock('react-native', () => ({
  Platform: {
    get OS() {
      return platformState.OS;
    },
  },
}));
vi.mock('@react-native-async-storage/async-storage', () => ({
  default: { getItem: vi.fn(async () => null), setItem: vi.fn(async () => undefined) },
}));
vi.mock('expo-audio', () => ({
  createAudioPlayer: (source: unknown) => createAudioPlayerMock(source),
  setAudioModeAsync: vi.fn(async () => undefined),
}));
vi.mock('expo-haptics', () => ({
  impactAsync: vi.fn(async () => undefined),
  notificationAsync: vi.fn(async () => undefined),
  selectionAsync: vi.fn(async () => undefined),
  ImpactFeedbackStyle: { Light: 'light', Medium: 'medium', Heavy: 'heavy' },
  NotificationFeedbackType: { Success: 'success', Warning: 'warning', Error: 'error' },
}));

const IN_LOBBY: MusicWanted = { onStage: true, inRound: false, appActive: true, sound: 'on' };
const IN_ROUND: MusicWanted = { ...IN_LOBBY, inRound: true };
const flush = async () => {
  await Promise.resolve();
  await Promise.resolve();
};
const lobby = () => players.find((p) => p.source === lobbyWav)!;
const round = () => players.find((p) => p.source === roundWav)!;

describe('musicScene', () => {
  it('is the lobby tune across the app and the round tune while a Blitz call is live', () => {
    expect(musicScene(IN_LOBBY)).toBe('lobby');
    expect(musicScene(IN_ROUND)).toBe('round');
  });

  it('is silence before the app is up, behind another app, or with sound muted or not yet known', () => {
    expect(musicScene({ ...IN_ROUND, onStage: false })).toBeNull();
    expect(musicScene({ ...IN_LOBBY, appActive: false })).toBeNull();
    expect(musicScene({ ...IN_LOBBY, sound: 'muted' })).toBeNull();
    // Not read from storage yet: a player who muted the game must not hear a burst of music
    expect(musicScene({ ...IN_LOBBY, sound: 'unknown' })).toBeNull();
  });
});

describe('roundThemeEntrySeconds', () => {
  it('enters at the start of the next eight-bar section each round, and wraps after four', () => {
    const section = (8 * 6 * 60) / 116 / 3;
    expect(roundThemeEntrySeconds(0)).toBe(0);
    expect(roundThemeEntrySeconds(1)).toBeCloseTo(section, 6);
    expect(roundThemeEntrySeconds(3)).toBeCloseTo(3 * section, 6);
    expect(roundThemeEntrySeconds(4)).toBe(0);
  });
});

describe('syncMusic', () => {
  beforeEach(() => {
    platformState.OS = 'android';
    releaseMusic();
    players.length = 0;
    createAudioPlayerMock.mockClear();
  });

  it('loops the lobby tune and does not restart it when nothing changed', () => {
    syncMusic(IN_LOBBY);
    syncMusic(IN_LOBBY);
    expect(players).toHaveLength(1);
    expect(lobby().loop).toBe(true);
    expect(lobby().play).toHaveBeenCalledTimes(1);
  });

  it('swaps to the round tune when a call goes live, and back to the lobby when it ends', async () => {
    syncMusic(IN_LOBBY);
    syncMusic(IN_ROUND);
    await flush();
    expect(lobby().pause).toHaveBeenCalledTimes(1);
    expect(round().loop).toBe(true);
    expect(round().play).toHaveBeenCalledTimes(1);

    syncMusic(IN_LOBBY);
    expect(round().pause).toHaveBeenCalledTimes(1);
    // The lobby carries on from where it stopped
    expect(lobby().play).toHaveBeenCalledTimes(2);
    expect(lobby().seekTo).not.toHaveBeenCalled();
    expect(players).toHaveLength(2);
  });

  it('enters each new round at the next section of the round tune', async () => {
    syncMusic(IN_ROUND);
    await flush();
    syncMusic(IN_LOBBY);
    syncMusic(IN_ROUND);
    await flush();
    expect(round().seekTo).toHaveBeenLastCalledWith(roundThemeEntrySeconds(1));
    expect(round().play).toHaveBeenCalledTimes(2);
  });

  it('picks the round tune up where it was when the app returns or sound is unmuted mid-round', async () => {
    syncMusic(IN_ROUND);
    await flush();
    syncMusic({ ...IN_ROUND, appActive: false });
    expect(round().pause).toHaveBeenCalledTimes(1);
    syncMusic(IN_ROUND);
    await flush();
    syncMusic({ ...IN_ROUND, sound: 'muted' });
    syncMusic(IN_ROUND);
    await flush();
    expect(round().play).toHaveBeenCalledTimes(3);
    expect(round().seekTo).not.toHaveBeenCalled();
    // Nothing else started while the app was away or muted
    expect(players).toHaveLength(1);
  });

  it('does not start the round tune if the round ended while it was still seeking', async () => {
    syncMusic(IN_ROUND);
    await flush();
    syncMusic(IN_LOBBY);
    let finishSeek!: () => void;
    round().seekTo.mockImplementationOnce(
      () =>
        new Promise<void>((resolve) => {
          finishSeek = resolve;
        }),
    );
    syncMusic(IN_ROUND);
    syncMusic(IN_LOBBY);
    finishSeek();
    await flush();
    expect(round().play).toHaveBeenCalledTimes(1);
    expect(lobby().play).toHaveBeenCalledTimes(2);
  });

  it('goes quiet when the app shell goes away', () => {
    syncMusic(IN_LOBBY);
    syncMusic({ ...IN_LOBBY, onStage: false });
    expect(lobby().pause).toHaveBeenCalledTimes(1);
  });

  it('never loads a tune for a player who has sound muted', () => {
    syncMusic({ ...IN_LOBBY, sound: 'muted' });
    syncMusic({ ...IN_ROUND, sound: 'muted' });
    expect(players).toHaveLength(0);
  });

  it('keeps the game running when the audio player throws', async () => {
    createAudioPlayerMock.mockImplementationOnce(() => {
      throw new Error('no audio device');
    });
    expect(() => syncMusic(IN_LOBBY)).not.toThrow();
    // The next change gets a fresh player
    syncMusic(IN_ROUND);
    await flush();
    expect(round().play).toHaveBeenCalledTimes(1);
  });

  it('does nothing on web', () => {
    platformState.OS = 'web';
    syncMusic(IN_LOBBY);
    expect(players).toHaveLength(0);
  });

  it('releases both players', async () => {
    syncMusic(IN_LOBBY);
    syncMusic(IN_ROUND);
    await flush();
    releaseMusic();
    expect(lobby().remove).toHaveBeenCalledTimes(1);
    expect(round().remove).toHaveBeenCalledTimes(1);
  });
});

describe('updateMusic', () => {
  beforeEach(() => {
    platformState.OS = 'android';
    releaseMusic();
    players.length = 0;
    createAudioPlayerMock.mockClear();
  });

  it('lets the app shell and the Blitz screen each report their own part', async () => {
    // The Blitz screen cannot start anything before the app shell says sound is on
    updateMusic({ inRound: false });
    expect(players).toHaveLength(0);

    updateMusic({ onStage: true, appActive: true, sound: 'on' });
    expect(lobby().play).toHaveBeenCalledTimes(1);

    updateMusic({ inRound: true });
    await flush();
    expect(lobby().pause).toHaveBeenCalledTimes(1);
    expect(round().play).toHaveBeenCalledTimes(1);

    // Leaving the Blitz tab mid-round: back to the lobby tune
    updateMusic({ inRound: false });
    expect(round().pause).toHaveBeenCalledTimes(1);
    expect(lobby().play).toHaveBeenCalledTimes(2);

    updateMusic({ sound: 'muted' });
    expect(lobby().pause).toHaveBeenCalledTimes(2);
  });
});

