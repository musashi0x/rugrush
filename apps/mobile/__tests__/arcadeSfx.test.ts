import { beforeEach, describe, expect, it, vi } from 'vitest';
import coinsWav from '../assets/audio/coins.wav';
import tapWav from '../assets/audio/tap.wav';
import {
  getSfxMutedSnapshot,
  loadSfxMuted,
  playArcadeSfx,
  playButtonTap,
  playCoinsPaid,
  playCoinsReturned,
  releaseArcadeSfx,
  setSfxMuted,
  subscribeSfxMuted,
  warmupArcadeSfx,
} from '../src/services/arcadeSfx';

interface MockAudioPlayer {
  source: unknown;
  play: ReturnType<typeof vi.fn>;
  pause: ReturnType<typeof vi.fn>;
  seekTo: ReturnType<typeof vi.fn>;
  setPlaybackRate: ReturnType<typeof vi.fn>;
  remove: ReturnType<typeof vi.fn>;
  volume: number;
  shouldCorrectPitch: boolean;
  readonly playbackRate: number;
}

const { platformState, createdPlayers, createAudioPlayerMock, setAudioModeAsyncMock } =
  vi.hoisted(() => {
    const platformState = { OS: 'android' as 'android' | 'ios' | 'web' };
    const createdPlayers: MockAudioPlayer[] = [];

    const createAudioPlayerMock = vi.fn((source: unknown) => {
      let rate = 1;
      const player = {
        source,
        play: vi.fn(),
        pause: vi.fn(),
        seekTo: vi.fn(async () => undefined),
        setPlaybackRate: vi.fn((nextRate: number) => {
          rate = nextRate;
        }),
        remove: vi.fn(),
        volume: 1,
        shouldCorrectPitch: true,
      };
      // Mirrors native expo-audio (Android & iOS), where `playbackRate` is getter-only.
      Object.defineProperty(player, 'playbackRate', {
        get: () => rate,
        enumerable: true,
      });
      const typed = player as unknown as MockAudioPlayer;
      createdPlayers.push(typed);
      return typed;
    });

    const setAudioModeAsyncMock = vi.fn(async (_mode?: unknown) => undefined);

    return { platformState, createdPlayers, createAudioPlayerMock, setAudioModeAsyncMock };
  });

vi.mock('react-native', () => ({
  Platform: {
    get OS() {
      return platformState.OS;
    },
  },
}));

vi.mock('@react-native-async-storage/async-storage', () => ({
  default: {
    getItem: vi.fn(async () => null),
    setItem: vi.fn(async () => undefined),
  },
}));

vi.mock('expo-audio', () => ({
  createAudioPlayer: (source: unknown) => createAudioPlayerMock(source),
  setAudioModeAsync: (mode: unknown) => setAudioModeAsyncMock(mode),
}));

vi.mock('expo-haptics', () => ({
  impactAsync: vi.fn(async () => undefined),
  notificationAsync: vi.fn(async () => undefined),
  selectionAsync: vi.fn(async () => undefined),
  ImpactFeedbackStyle: { Light: 'light', Medium: 'medium', Heavy: 'heavy' },
  NotificationFeedbackType: { Success: 'success', Warning: 'warning', Error: 'error' },
}));

describe('arcadeSfx native playback', () => {
  beforeEach(async () => {
    platformState.OS = 'android';
    createdPlayers.length = 0;
    createAudioPlayerMock.mockClear();
    setAudioModeAsyncMock.mockClear();
    releaseArcadeSfx();
    await setSfxMuted(false);
  });

  it('uses setPlaybackRate (not readonly playbackRate) and awaits seekTo before play', async () => {
    const callOrder: string[] = [];
    let resolveSeek!: () => void;

    createAudioPlayerMock.mockImplementationOnce((source: unknown) => {
      let rate = 1;
      const player = {
        source,
        play: vi.fn(() => {
          callOrder.push('play');
        }),
        pause: vi.fn(),
        seekTo: vi.fn(
          () =>
            new Promise<void>((resolve) => {
              callOrder.push('seekTo');
              resolveSeek = resolve;
            }),
        ),
        setPlaybackRate: vi.fn((nextRate: number) => {
          callOrder.push(`setPlaybackRate:${nextRate}`);
          rate = nextRate;
        }),
        remove: vi.fn(),
        volume: 1,
        shouldCorrectPitch: true,
      };
      Object.defineProperty(player, 'playbackRate', {
        get: () => rate,
        enumerable: true,
      });
      const typed = player as unknown as MockAudioPlayer;
      createdPlayers.push(typed);
      return typed;
    });

    playArcadeSfx('slam', { pitchRatio: 1.08 });

    const player = createdPlayers[0];
    expect(player).toBeDefined();
    expect(player.shouldCorrectPitch).toBe(false);
    expect(player.setPlaybackRate).toHaveBeenCalledWith(1.08);
    expect(player.playbackRate).toBe(1.08);
    expect(player.volume).toBe(0.9);
    expect(player.seekTo).toHaveBeenCalledWith(0, 0, 0);
    expect(player.play).not.toHaveBeenCalled();

    resolveSeek();
    await Promise.resolve();
    await Promise.resolve();

    expect(player.play).toHaveBeenCalledTimes(1);
    expect(callOrder).toEqual(['setPlaybackRate:1.08', 'seekTo', 'play']);
  });

  it('clamps pitchRatio and sets lower volume for jitter', async () => {
    playArcadeSfx('jitter', { pitchRatio: 3.0 });
    await Promise.resolve();

    const player = createdPlayers[0];
    expect(player.setPlaybackRate).toHaveBeenCalledWith(1.65);
    expect(player.volume).toBe(0.5);
    expect(player.play).toHaveBeenCalledTimes(1);
  });

  it('skips play if muted while seekTo is still pending', async () => {
    let resolveSeek!: () => void;
    createAudioPlayerMock.mockImplementationOnce((source: unknown) => {
      let rate = 1;
      const player = {
        source,
        play: vi.fn(),
        pause: vi.fn(),
        seekTo: vi.fn(
          () =>
            new Promise<void>((resolve) => {
              resolveSeek = resolve;
            }),
        ),
        setPlaybackRate: vi.fn((nextRate: number) => {
          rate = nextRate;
        }),
        remove: vi.fn(),
        volume: 1,
        shouldCorrectPitch: true,
      };
      Object.defineProperty(player, 'playbackRate', {
        get: () => rate,
        enumerable: true,
      });
      const typed = player as unknown as MockAudioPlayer;
      createdPlayers.push(typed);
      return typed;
    });

    playArcadeSfx('tick');
    await setSfxMuted(true);
    resolveSeek();
    await Promise.resolve();
    await Promise.resolve();

    expect(createdPlayers[0].play).not.toHaveBeenCalled();
  });

  it('reuses pre-warmed players on warmupArcadeSfx', async () => {
    warmupArcadeSfx();
    expect(createAudioPlayerMock).toHaveBeenCalledTimes(10);

    playArcadeSfx('win', { pitchRatio: 1.2 });
    await Promise.resolve();

    expect(createAudioPlayerMock).toHaveBeenCalledTimes(10);
    const winPlayer = createdPlayers.find((p) => p.play.mock.calls.length > 0);
    expect(winPlayer).toBeDefined();
    expect(winPlayer?.setPlaybackRate).toHaveBeenCalledWith(1.2);
  });

  it('waits for suspended Web AudioContext to resume before scheduling oscillators', async () => {
    platformState.OS = 'web';
    const events: string[] = [];
    let resolveResume!: () => void;

    const fakeCtx = {
      state: 'suspended',
      currentTime: 1,
      destination: { connect: vi.fn() },
      resume: vi.fn(
        () =>
          new Promise<void>((resolve) => {
            events.push('resume');
            resolveResume = () => {
              fakeCtx.state = 'running';
              resolve();
            };
          }),
      ),
      createOscillator: vi.fn(() => ({
        type: 'sine' as const,
        frequency: {
          setValueAtTime: vi.fn(),
          exponentialRampToValueAtTime: vi.fn(),
          linearRampToValueAtTime: vi.fn(),
        },
        connect: vi.fn(),
        start: vi.fn(() => {
          events.push('osc.start');
        }),
        stop: vi.fn(),
      })),
      createGain: vi.fn(() => ({
        gain: {
          setValueAtTime: vi.fn(),
          exponentialRampToValueAtTime: vi.fn(),
          linearRampToValueAtTime: vi.fn(),
        },
        connect: vi.fn(),
      })),
    };

    const g = globalThis as unknown as { AudioContext?: unknown };
    const prevAudioContext = g.AudioContext;
    g.AudioContext = function FakeAudioContext() {
      return fakeCtx;
    };

    try {
      playArcadeSfx('tick');
      expect(events).toEqual(['resume']);

      resolveResume();
      await Promise.resolve();
      await Promise.resolve();

      expect(events).toEqual(['resume', 'osc.start']);
    } finally {
      g.AudioContext = prevAudioContext;
    }
  });
});

describe('button tap', () => {
  beforeEach(async () => {
    platformState.OS = 'android';
    createdPlayers.length = 0;
    createAudioPlayerMock.mockClear();
    releaseArcadeSfx();
    await setSfxMuted(false);
  });

  it('plays the wooden tap for a main button, and a higher, quieter one for a small button', async () => {
    playButtonTap('main');
    await Promise.resolve();
    const player = createdPlayers.find((p) => p.source === tapWav);
    expect(player).toBeDefined();
    expect(player!.setPlaybackRate).toHaveBeenLastCalledWith(1);
    expect(player!.play).toHaveBeenCalledTimes(1);
    const mainVolume = player!.volume;

    playButtonTap('small');
    await Promise.resolve();
    expect(createdPlayers.filter((p) => p.source === tapWav)).toHaveLength(1);
    expect(player!.setPlaybackRate).toHaveBeenLastCalledWith(1.22);
    expect(player!.volume).toBeLessThan(mainVolume);
    expect(player!.play).toHaveBeenCalledTimes(2);
  });

  it('is silent while sound is muted', async () => {
    await setSfxMuted(true);
    playButtonTap('main');
    await Promise.resolve();
    expect(createdPlayers).toHaveLength(0);
  });
});

describe('coins', () => {
  beforeEach(async () => {
    platformState.OS = 'android';
    createdPlayers.length = 0;
    createAudioPlayerMock.mockClear();
    releaseArcadeSfx();
    await setSfxMuted(false);
  });

  it('rings the till when tickets are paid for', async () => {
    playCoinsPaid();
    await Promise.resolve();
    const player = createdPlayers.find((p) => p.source === coinsWav);
    expect(player).toBeDefined();
    expect(player!.setPlaybackRate).toHaveBeenLastCalledWith(1);
    expect(player!.play).toHaveBeenCalledTimes(1);
  });

  it('rings the same till a little higher when money is returned', async () => {
    playCoinsPaid();
    await Promise.resolve();
    playCoinsReturned();
    await Promise.resolve();
    expect(createdPlayers.filter((p) => p.source === coinsWav)).toHaveLength(1);
    const player = createdPlayers.find((p) => p.source === coinsWav)!;
    expect(player.playbackRate).toBeGreaterThan(1);
    expect(player.play).toHaveBeenCalledTimes(2);
  });

  it('is silent while sound is muted', async () => {
    await setSfxMuted(true);
    playCoinsPaid();
    playCoinsReturned();
    await Promise.resolve();
    expect(createdPlayers).toHaveLength(0);
  });

  it('is loaded before the first purchase', () => {
    warmupArcadeSfx();
    expect(createdPlayers.filter((p) => p.source === coinsWav)).toHaveLength(1);
  });
});

describe('mute state for listeners', () => {
  it('tells listeners when sound is muted or unmuted, and stops after unsubscribing', async () => {
    await setSfxMuted(false);
    const seen: string[] = [];
    const unsubscribe = subscribeSfxMuted(() => seen.push(getSfxMutedSnapshot()));

    await setSfxMuted(true);
    await setSfxMuted(false);
    expect(seen).toEqual(['muted', 'on']);

    unsubscribe();
    await setSfxMuted(true);
    expect(seen).toEqual(['muted', 'on']);
    await setSfxMuted(false);
  });

  it('reports the saved choice once it has been read from storage', async () => {
    const seen: string[] = [];
    const unsubscribe = subscribeSfxMuted(() => seen.push(getSfxMutedSnapshot()));
    await loadSfxMuted();
    unsubscribe();
    expect(getSfxMutedSnapshot()).toBe('on');
  });
});

