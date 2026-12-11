import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import lobbyWav from '../assets/audio/lobby-theme.wav';
import roundWav from '../assets/audio/blitz-round.wav';
import loginWav from '../assets/audio/login-theme.wav';
import defeatWav from '../assets/audio/result-defeat.wav';
import drawWav from '../assets/audio/result-draw.wav';
import victoryWav from '../assets/audio/result-victory.wav';
import {
  playResultStinger,
  resultStingerRate,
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
  setPlaybackRate: ReturnType<typeof vi.fn>;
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
      setPlaybackRate: vi.fn(),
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

const IN_LOBBY: MusicWanted = {
  onStage: true,
  onLogin: false,
  inRound: false,
  appActive: true,
  sound: 'on',
};
const AT_LOGIN: MusicWanted = { ...IN_LOBBY, onLogin: true };
const IN_ROUND: MusicWanted = { ...IN_LOBBY, inRound: true };
const flush = async () => {
  await Promise.resolve();
  await Promise.resolve();
};
const lobby = () => players.find((p) => p.source === lobbyWav)!;
const round = () => players.find((p) => p.source === roundWav)!;
const login = () => players.find((p) => p.source === loginWav)!;
const victory = () => players.find((p) => p.source === victoryWav)!;
const defeat = () => players.find((p) => p.source === defeatWav)!;
const draw = () => players.find((p) => p.source === drawWav)!;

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

describe('the sign-in screen', () => {
  beforeEach(() => {
    platformState.OS = 'android';
    releaseMusic();
    players.length = 0;
    createAudioPlayerMock.mockClear();
  });

  it('has a tune of its own', () => {
    expect(musicScene(AT_LOGIN)).toBe('login');
    expect(musicScene({ ...AT_LOGIN, sound: 'muted' })).toBeNull();
    expect(musicScene({ ...AT_LOGIN, appActive: false })).toBeNull();
  });

  it('takes over from the lobby tune while it is up and hands back when it closes', () => {
    updateMusic({ onStage: true, appActive: true, sound: 'on' });
    expect(lobby().play).toHaveBeenCalledTimes(1);

    updateMusic({ onLogin: true });
    expect(lobby().pause).toHaveBeenCalledTimes(1);
    expect(login().loop).toBe(true);
    expect(login().play).toHaveBeenCalledTimes(1);

    // Behind the wallet while signing in, then back
    updateMusic({ appActive: false });
    expect(login().pause).toHaveBeenCalledTimes(1);
    updateMusic({ appActive: true });
    expect(login().play).toHaveBeenCalledTimes(2);

    updateMusic({ onLogin: false });
    expect(login().pause).toHaveBeenCalledTimes(2);
    expect(lobby().play).toHaveBeenCalledTimes(2);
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


describe('resultStingerRate', () => {
  it('plays a first win as written and each win of a streak a semitone higher, up to four', () => {
    expect(resultStingerRate(0)).toBe(1);
    expect(resultStingerRate(1)).toBe(1);
    expect(resultStingerRate(2)).toBeCloseTo(2 ** (1 / 12), 6);
    expect(resultStingerRate(5)).toBeCloseTo(2 ** (4 / 12), 6);
    expect(resultStingerRate(40)).toBeCloseTo(2 ** (4 / 12), 6);
  });
});

describe('playResultStinger', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    platformState.OS = 'android';
    releaseMusic();
    players.length = 0;
    createAudioPlayerMock.mockClear();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  const settle = async () => {
    await vi.advanceTimersByTimeAsync(0);
  };

  it('stops the round tune for the result, plays it from the top, then brings the lobby back', async () => {
    updateMusic({ onStage: true, appActive: true, sound: 'on', inRound: true });
    await settle();
    expect(round().play).toHaveBeenCalledTimes(1);

    expect(playResultStinger('defeat')).toBe(true);
    await settle();
    expect(round().pause).toHaveBeenCalledTimes(1);
    expect(defeat().loop).toBe(false);
    expect(defeat().seekTo).toHaveBeenCalledWith(0);
    expect(defeat().play).toHaveBeenCalledTimes(1);

    // The round is over, but the lobby waits for the result to finish
    updateMusic({ inRound: false });
    expect(players.find((p) => p.source === lobbyWav)).toBeUndefined();
    await vi.advanceTimersByTimeAsync(2600);
    expect(players.find((p) => p.source === lobbyWav)).toBeUndefined();
    await vi.advanceTimersByTimeAsync(200);
    expect(lobby().play).toHaveBeenCalledTimes(1);
  });

  it('has its own sound for a win, a loss and a flat price', async () => {
    updateMusic({ onStage: true, appActive: true, sound: 'on' });
    playResultStinger('victory');
    playResultStinger('draw');
    playResultStinger('defeat');
    await settle();
    expect(victory()).toBeDefined();
    expect(draw()).toBeDefined();
    expect(defeat()).toBeDefined();
    // Only the last one asked for is heard
    expect(victory().play).not.toHaveBeenCalled();
    expect(draw().play).not.toHaveBeenCalled();
    expect(defeat().play).toHaveBeenCalledTimes(1);
  });

  it('plays a streak win higher and hands back to the lobby that much sooner', async () => {
    updateMusic({ onStage: true, appActive: true, sound: 'on' });
    expect(lobby().play).toHaveBeenCalledTimes(1);
    playResultStinger('victory', { streak: 5 });
    await settle();
    expect(victory().shouldCorrectPitch).toBe(false);
    expect(victory().setPlaybackRate).toHaveBeenLastCalledWith(resultStingerRate(5));
    expect(lobby().pause).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(2800 / resultStingerRate(5) - 50);
    expect(lobby().play).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(100);
    expect(lobby().play).toHaveBeenCalledTimes(2);
  });

  it('is cut short by the next call going live', async () => {
    updateMusic({ onStage: true, appActive: true, sound: 'on', inRound: true });
    await settle();
    playResultStinger('victory');
    updateMusic({ inRound: false });
    await settle();
    expect(victory().play).toHaveBeenCalledTimes(1);

    updateMusic({ inRound: true });
    await settle();
    expect(victory().pause).toHaveBeenCalledTimes(1);
    expect(round().play).toHaveBeenCalledTimes(2);
    // Its timer is gone too: nothing swaps the tune again when it would have ended
    await vi.advanceTimersByTimeAsync(4000);
    expect(round().pause).toHaveBeenCalledTimes(1);
  });

  it('stops when sound is muted or the app goes behind another one', async () => {
    updateMusic({ onStage: true, appActive: true, sound: 'on' });
    playResultStinger('draw');
    await settle();
    updateMusic({ sound: 'muted' });
    expect(draw().pause).toHaveBeenCalledTimes(1);

    updateMusic({ sound: 'on' });
    expect(lobby().play).toHaveBeenCalledTimes(2);
    playResultStinger('draw');
    await settle();
    updateMusic({ appActive: false });
    expect(draw().pause).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(4000);
    expect(lobby().play).toHaveBeenCalledTimes(2);
  });

  it('declines, and touches nothing, when sound is off, unknown, in the background or on web', () => {
    expect(playResultStinger('victory')).toBe(false);
    updateMusic({ onStage: true, appActive: true, sound: 'muted' });
    expect(playResultStinger('victory')).toBe(false);
    updateMusic({ sound: 'unknown' });
    expect(playResultStinger('victory')).toBe(false);
    updateMusic({ sound: 'on', appActive: false });
    expect(playResultStinger('victory')).toBe(false);
    expect(players).toHaveLength(0);

    platformState.OS = 'web';
    updateMusic({ appActive: true });
    expect(playResultStinger('victory')).toBe(false);
    expect(players).toHaveLength(0);
  });

  it('gives the lobby back at once if the audio player throws', async () => {
    updateMusic({ onStage: true, appActive: true, sound: 'on' });
    createAudioPlayerMock.mockImplementationOnce(() => {
      throw new Error('no audio');
    });
    expect(playResultStinger('victory')).toBe(false);
    expect(lobby().play.mock.calls.length - lobby().pause.mock.calls.length).toBe(1);
  });

  it('is released with the rest of the music', async () => {
    updateMusic({ onStage: true, appActive: true, sound: 'on' });
    playResultStinger('victory');
    await settle();
    releaseMusic();
    expect(victory().remove).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(4000);
    expect(createAudioPlayerMock).toHaveBeenCalledTimes(2);
  });
});
