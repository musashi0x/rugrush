import { beforeEach, describe, expect, it, vi } from 'vitest';
import crownWav from '../assets/audio/intro-crown.wav';
import plungeWav from '../assets/audio/intro-plunge.wav';
import rollWav from '../assets/audio/intro-roll.wav';
import waveWav from '../assets/audio/intro-wave.wav';
import { setSfxMuted } from '../src/services/arcadeSfx';
import { playIntroCue, releaseIntroSfx, warmupIntroSfx } from '../src/services/introSfx';

interface MockPlayer {
  source: unknown;
  play: ReturnType<typeof vi.fn>;
  pause: ReturnType<typeof vi.fn>;
  seekTo: ReturnType<typeof vi.fn>;
  remove: ReturnType<typeof vi.fn>;
  volume: number;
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

const flush = async () => {
  await Promise.resolve();
  await Promise.resolve();
};
const player = (source: unknown) => players.find((p) => p.source === source)!;

describe('intro sounds', () => {
  beforeEach(async () => {
    platformState.OS = 'android';
    releaseIntroSfx();
    players.length = 0;
    createAudioPlayerMock.mockClear();
    await setSfxMuted(false);
  });

  it('loads all four ahead of time, so the first scene is not late', () => {
    warmupIntroSfx();
    expect(players.map((p) => p.source).sort()).toEqual(
      [crownWav, plungeWav, rollWav, waveWav].sort(),
    );
    warmupIntroSfx();
    expect(createAudioPlayerMock).toHaveBeenCalledTimes(4);
  });

  it("plays a scene's sound from the top", async () => {
    warmupIntroSfx();
    playIntroCue('crown');
    await flush();
    expect(player(crownWav).seekTo).toHaveBeenCalledWith(0);
    expect(player(crownWav).play).toHaveBeenCalledTimes(1);
    expect(player(rollWav).play).not.toHaveBeenCalled();
  });

  it('stays silent when sound is muted', async () => {
    await setSfxMuted(true);
    warmupIntroSfx();
    playIntroCue('roll');
    await flush();
    expect(player(rollWav).play).not.toHaveBeenCalled();
  });

  it('cuts the coin and the hat when a skip brings the wave early, but lets the splash ring', async () => {
    warmupIntroSfx();
    playIntroCue('roll');
    playIntroCue('crown');
    playIntroCue('plunge');
    await flush();
    playIntroCue('wave');
    await flush();
    expect(player(rollWav).pause).toHaveBeenCalledTimes(1);
    expect(player(crownWav).pause).toHaveBeenCalledTimes(1);
    expect(player(plungeWav).pause).not.toHaveBeenCalled();
    expect(player(waveWav).play).toHaveBeenCalledTimes(1);
  });

  it('does not start a sound that a skip has already cut', async () => {
    warmupIntroSfx();
    playIntroCue('roll');
    playIntroCue('wave');
    await flush();
    expect(player(rollWav).play).not.toHaveBeenCalled();
  });

  it('keeps the intro going when the audio player throws', async () => {
    createAudioPlayerMock.mockImplementation(() => {
      throw new Error('no audio');
    });
    expect(() => warmupIntroSfx()).not.toThrow();
    expect(() => playIntroCue('roll')).not.toThrow();
    createAudioPlayerMock.mockReset();
  });

  it('frees its players when the intro is over, and does nothing on web', () => {
    warmupIntroSfx();
    releaseIntroSfx();
    expect(players.every((p) => p.remove.mock.calls.length === 1)).toBe(true);

    platformState.OS = 'web';
    players.length = 0;
    warmupIntroSfx();
    playIntroCue('roll');
    expect(players).toHaveLength(0);
  });
});
