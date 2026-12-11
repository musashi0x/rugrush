import type { Connection } from '@solana/web3.js';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  describeRetryReason,
  isRetryableBetError,
  registerWagerWithRetry,
} from '../src/hooks/useBlitzBet';
import { ApiError, RequestAbortedError, createApiClient } from '../src/services/apiClient';
import {
  clearPendingWager,
  loadPendingWager,
  loadStoredRound,
  savePendingWager,
  saveStoredRound,
  type PendingWager,
} from '../src/services/blitzSession';
import {
  TimeoutError,
  describeError,
  isUserCancellation,
  withTimeout,
} from '../src/services/errors';
import {
  getServerClockOffsetMs,
  msUntilServerTime,
  resetServerClock,
  serverNow,
  syncServerClock,
} from '../src/services/serverClock';
import { waitForSignature } from '../src/services/solanaRpc';
import type { BlitzBetResponse, BlitzToken } from '../src/types/api';
import { formatMovePct, formatSol, pctChange, truncateMiddle } from '../src/utils/format';

const secureStoreMocks = vi.hoisted(() => ({
  store: new Map<string, string>(),
}));

vi.mock('expo-secure-store', () => ({
  getItemAsync: vi.fn(async (key: string) => secureStoreMocks.store.get(key) ?? null),
  setItemAsync: vi.fn(async (key: string, value: string) => {
    secureStoreMocks.store.set(key, value);
  }),
  deleteItemAsync: vi.fn(async (key: string) => {
    secureStoreMocks.store.delete(key);
  }),
}));

// Seeker Connect is a native module; these tests never reach a wallet.
vi.mock('@solana-mobile/seeker-connect-react-native', () => ({
  SeekerConnect: {},
  SeekerConnectError: class SeekerConnectError extends Error {},
}));

// The wallet adapter pulls in native modules; none of the logic under test touches it.
vi.mock('@solana-mobile/mobile-wallet-adapter-protocol-web3js', () => ({
  transact: vi.fn(),
}));

const TOKEN = { token_address: 'Mint111', symbol: 'RUG' } as BlitzToken;

function wager(overrides: Partial<PendingWager> = {}): PendingWager {
  return {
    txSignature: 'sig-abc',
    walletAddress: 'WalletA',
    direction: 'PUMP',
    token: TOKEN,
    lastValidBlockHeight: 1000,
    createdAt: 1,
    ...overrides,
  };
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

beforeEach(() => {
  secureStoreMocks.store.clear();
  resetServerClock();
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('server clock', () => {
  it('estimates the offset from the midpoint of the round trip', () => {
    // Request left at 1000, came back at 1200, server stamped 6100 => device is 5s behind
    syncServerClock(6100, 1000, 1200);
    expect(getServerClockOffsetMs()).toBe(5000);
  });

  it('counts down against server time, not the device clock', () => {
    vi.useFakeTimers();
    vi.setSystemTime(100_000);
    syncServerClock(107_000, 100_000, 100_000); // device runs 7s slow
    expect(serverNow()).toBe(107_000);
    expect(msUntilServerTime(167_000)).toBe(60_000);
    expect(msUntilServerTime(50_000)).toBe(0);
  });

  it('keeps the precise sample when a much slower response arrives later', () => {
    syncServerClock(5_010, 0, 20); // 20ms round trip => offset 5000
    syncServerClock(9_000, 0, 4_000); // 4s round trip: too noisy, ignored
    expect(getServerClockOffsetMs()).toBe(5000);
  });

  it('ignores missing or invalid timestamps', () => {
    syncServerClock(Number.NaN, 0, 10);
    syncServerClock(0, 0, 10);
    expect(getServerClockOffsetMs()).toBe(0);
  });
});

describe('formatting', () => {
  it('never shows a real move as 0.00%', () => {
    expect(formatMovePct(0)).toBe('0.00%');
    expect(formatMovePct(1.234)).toBe('+1.23%');
    expect(formatMovePct(-0.12)).toBe('-0.12%');
    expect(formatMovePct(0.0034)).toBe('+0.0034%');
    expect(formatMovePct(-0.00001)).toBe('-<0.0001%');
  });

  it('computes percentage change and guards a zero base', () => {
    expect(pctChange(100, 101)).toBeCloseTo(1);
    expect(pctChange(0, 5)).toBe(0);
  });

  it('formats lamports as SOL with at least two decimals', () => {
    expect(formatSol(995_000_000)).toBe('0.995');
    expect(formatSol(1_500_000_000)).toBe('1.50');
    expect(formatSol(0)).toBe('0.00');
    expect(formatSol(Number.NaN)).toBe('0');
  });

  it('truncates long addresses in the middle', () => {
    expect(truncateMiddle('EiaSjnAeNELww88C91BE2nbQTZ4Av1P72g8oaznsPGth', 6, 6)).toBe(
      'EiaSjn...nsPGth',
    );
    expect(truncateMiddle('short')).toBe('short');
  });
});

describe('describeError', () => {
  it('never shows raw server text to the player', () => {
    const raw = new ApiError(400, 'Transaction missing valid SPL Memo instruction');
    expect(describeError(raw, 'Could not place the bet.')).toBe('Could not place the bet.');
  });

  it('maps common API failures to actionable sentences', () => {
    expect(describeError(new ApiError(0, 'Network error: request timed out'), 'x')).toMatch(
      /took too long/i,
    );
    expect(describeError(new ApiError(0, 'Network error: fetch failed'), 'x')).toMatch(
      /can't reach/i,
    );
    expect(describeError(new ApiError(401, 'Unauthorized'), 'x')).toMatch(/reconnect/i);
    expect(describeError(new ApiError(429, 'Rate limited'), 'x')).toMatch(/too many requests/i);
    expect(describeError(new ApiError(502, 'upstream exploded'), 'x')).toMatch(/hit a snag/i);
    expect(
      describeError(new ApiError(400, 'Transaction not found or not confirmed'), 'x'),
    ).toMatch(/hasn't been confirmed/i);
  });

  it('explains why data cannot be deleted while a round is open', () => {
    expect(describeError(new ApiError(409, 'A round is still being settled'), 'x')).toBe(
      'A round is still being settled. Wait for it to finish, then try again.',
    );
  });

  it('recognises a wallet cancellation and low balance', () => {
    const cancelled = Object.assign(new Error('User declined'), { code: 'ERROR_NOT_SIGNED' });
    expect(isUserCancellation(cancelled)).toBe(true);
    expect(describeError(cancelled, 'x')).toMatch(/cancelled in the wallet/i);
    expect(describeError(new Error('Attempt to debit an account but found no record'), 'x')).toMatch(
      /faucet\.solana\.com/,
    );
  });
});

describe('withTimeout', () => {
  it('rejects with a TimeoutError when the operation hangs', async () => {
    vi.useFakeTimers();
    const hung = withTimeout(new Promise<never>(() => undefined), 5_000, 'Wallet did not answer');
    const assertion = expect(hung).rejects.toBeInstanceOf(TimeoutError);
    await vi.advanceTimersByTimeAsync(5_000);
    await assertion;
  });

  it('passes the value through when the operation finishes in time', async () => {
    await expect(withTimeout(Promise.resolve('ok'), 1_000, 'late')).resolves.toBe('ok');
  });
});

describe('wager registration retry', () => {
  it('retries only errors that can heal on their own', () => {
    expect(isRetryableBetError(new ApiError(0, 'Network error'))).toBe(true);
    expect(isRetryableBetError(new ApiError(503, 'unavailable'))).toBe(true);
    expect(isRetryableBetError(new ApiError(429, 'slow down'))).toBe(true);
    expect(isRetryableBetError(new ApiError(400, 'Transaction not found or not confirmed'))).toBe(
      true,
    );
    expect(isRetryableBetError(new ApiError(400, 'Wager amount mismatch'))).toBe(false);
    expect(isRetryableBetError(new ApiError(409, 'Signature already used'))).toBe(false);
    expect(isRetryableBetError(new ApiError(400, 'Any message', { code: 'tx_not_indexed' }))).toBe(
      true,
    );
    expect(isRetryableBetError(new ApiError(502, 'Price down', { code: 'price_unavailable' }))).toBe(
      true,
    );
    expect(isRetryableBetError(new RequestAbortedError())).toBe(false);
    expect(isRetryableBetError(new Error('socket hang up'))).toBe(true);
  });

  it('describes retry reasons clearly by structured server error code', () => {
    expect(
      describeRetryReason(new ApiError(400, 'Not found', { code: 'tx_not_indexed' })),
    ).toMatch(/index/i);
    expect(
      describeRetryReason(new ApiError(503, 'RPC down', { code: 'rpc_unavailable' })),
    ).toMatch(/rpc/i);
    expect(
      describeRetryReason(new ApiError(502, 'CG down', { code: 'price_unavailable' })),
    ).toMatch(/price/i);
  });

  it('aborts wager registration cleanly without retrying when paused', async () => {
    const controller = new AbortController();
    const attempts: { attempt: number; reason: string | null }[] = [];
    const post = vi
      .fn()
      .mockRejectedValueOnce(new ApiError(400, 'Not found', { code: 'tx_not_indexed' }));
    const wait = vi.fn(async (_ms: number, signal?: AbortSignal) => {
      controller.abort();
      expect(signal?.aborted).toBe(true);
    });

    await expect(
      registerWagerWithRetry(wager(), {
        backoffMs: [100, 200],
        signal: controller.signal,
        onAttempt: ({ attempt, reason }) => attempts.push({ attempt, reason }),
        post: post as never,
        wait,
      }),
    ).rejects.toBeInstanceOf(RequestAbortedError);
    expect(post).toHaveBeenCalledTimes(1);
    expect(attempts.some((a) => a.reason?.toLowerCase().includes('index'))).toBe(true);
  });

  it('re-sends the same signature until the server accepts it', async () => {
    const bet = { bet_id: 'bet-1' } as BlitzBetResponse;
    const post = vi
      .fn<(payload: { bet_tx_sig: string }) => Promise<BlitzBetResponse>>()
      .mockRejectedValueOnce(new ApiError(0, 'Network error'))
      .mockRejectedValueOnce(new ApiError(400, 'Transaction not found or not confirmed'))
      .mockResolvedValueOnce(bet);
    const wait = vi.fn(async (_ms: number) => undefined);

    const result = await registerWagerWithRetry(wager(), {
      backoffMs: [10, 20, 30],
      post: post as never,
      wait,
    });

    expect(result).toBe(bet);
    expect(post).toHaveBeenCalledTimes(3);
    expect(post.mock.calls.every(([payload]) => payload.bet_tx_sig === 'sig-abc')).toBe(true);
    expect(wait.mock.calls.map(([ms]) => ms)).toEqual([10, 20]);
  });

  it('stops immediately on a permanent rejection', async () => {
    const rejection = new ApiError(400, 'Wager amount mismatch');
    const post = vi.fn().mockRejectedValue(rejection);
    const wait = vi.fn(async () => undefined);

    await expect(
      registerWagerWithRetry(wager(), { backoffMs: [10, 20], post: post as never, wait }),
    ).rejects.toBe(rejection);
    expect(post).toHaveBeenCalledTimes(1);
    expect(wait).not.toHaveBeenCalled();
  });

  it('gives up with the last error once the backoff is exhausted', async () => {
    const post = vi.fn().mockRejectedValue(new ApiError(503, 'down'));
    await expect(
      registerWagerWithRetry(wager(), {
        backoffMs: [1, 1],
        post: post as never,
        wait: async () => undefined,
      }),
    ).rejects.toMatchObject({ status: 503 });
    expect(post).toHaveBeenCalledTimes(3);
  });
});

describe('persisted Blitz state', () => {
  it('keeps a paid-but-unregistered wager across restarts, per wallet', async () => {
    await savePendingWager(wager());
    expect(await loadPendingWager('WalletA')).toMatchObject({ txSignature: 'sig-abc' });
    // Another wallet on the same phone must not inherit it
    expect(await loadPendingWager('WalletB')).toBeNull();
    await clearPendingWager();
    expect(await loadPendingWager('WalletA')).toBeNull();
  });

  it('restores the active round only for the wallet that placed it', async () => {
    await saveStoredRound({
      betId: 'bet-1',
      walletAddress: 'WalletA',
      entryPrice: 0.00022,
      expiresAt: 123_456,
      seekerMultiplier: 1,
      direction: 'DUMP',
      token: TOKEN,
    });
    expect(await loadStoredRound('WalletA')).toMatchObject({ betId: 'bet-1', expiresAt: 123_456 });
    expect(await loadStoredRound('WalletB')).toBeNull();
  });

  it('treats corrupted storage as empty instead of crashing', async () => {
    secureStoreMocks.store.set('rugrush_blitz_pending_wager', '{not json');
    expect(await loadPendingWager('WalletA')).toBeNull();
  });
});

describe('waitForSignature', () => {
  function connection(
    statuses: ({ err: unknown; confirmationStatus?: string } | null)[],
    blockHeight = 0,
  ) {
    let call = 0;
    const getSignatureStatuses = vi.fn(async () => {
      const value = statuses[Math.min(call, statuses.length - 1)];
      call += 1;
      return { value: [value] };
    });
    const getBlockHeight = vi.fn(async () => blockHeight);
    return {
      conn: { getSignatureStatuses, getBlockHeight } as unknown as Connection,
      getSignatureStatuses,
    };
  }

  it('resolves once the cluster confirms the signature', async () => {
    const { conn, getSignatureStatuses } = connection([
      null,
      { err: null, confirmationStatus: 'processed' },
      { err: null, confirmationStatus: 'confirmed' },
    ]);
    await expect(
      waitForSignature('sig', 1000, { connection: conn, intervalMs: 1, timeoutMs: 2_000 }),
    ).resolves.toBe('confirmed');
    expect(getSignatureStatuses).toHaveBeenCalledTimes(3);
  });

  it('reports an on-chain failure', async () => {
    const { conn } = connection([{ err: { InstructionError: [0, 'Custom'] } }]);
    await expect(
      waitForSignature('sig', 1000, { connection: conn, intervalMs: 1, timeoutMs: 2_000 }),
    ).resolves.toBe('failed');
  });

  it('declares the transaction expired once the blockhash is too old', async () => {
    const { conn } = connection([null], 5_000);
    await expect(
      waitForSignature('sig', 1000, { connection: conn, intervalMs: 1, timeoutMs: 2_000 }),
    ).resolves.toBe('expired');
  });

  it('times out instead of hanging when the cluster never answers', async () => {
    const { conn } = connection([null], 10);
    await expect(
      waitForSignature('sig', 1000, { connection: conn, intervalMs: 1, timeoutMs: 30 }),
    ).resolves.toBe('timeout');
  });

  it('stops polling immediately when aborted by the caller', async () => {
    const controller = new AbortController();
    const { conn, getSignatureStatuses } = connection([null], 10);
    const pending = waitForSignature('sig', 1000, {
      connection: conn,
      intervalMs: 500,
      timeoutMs: 10_000,
      signal: controller.signal,
    });
    controller.abort();
    await expect(pending).resolves.toBe('aborted');
    expect(getSignatureStatuses.mock.calls.length).toBeLessThanOrEqual(1);
  });
});

describe('apiClient request handling', () => {
  it('aborts a request that exceeds the timeout', async () => {
    const fetchImpl = vi.fn(
      (_input: RequestInfo | URL, init?: RequestInit) =>
        new Promise<Response>((_, reject) => {
          init?.signal?.addEventListener('abort', () => {
            reject(Object.assign(new Error('Aborted'), { name: 'AbortError' }));
          });
        }),
    );
    const client = createApiClient({
      baseUrl: 'http://api.test',
      fetchImpl: fetchImpl as typeof fetch,
      timeoutMs: 20,
    });

    await expect(client.getLeaderboard()).rejects.toMatchObject({
      status: 0,
      message: expect.stringMatching(/timed out/i),
    });
  });

  it('requests an unbound nonce when no wallet is known yet', async () => {
    const fetchImpl = vi.fn(async () => jsonResponse({ nonce: 'n1', message: 'm' }));
    const client = createApiClient({
      baseUrl: 'http://api.test',
      fetchImpl: fetchImpl as unknown as typeof fetch,
    });

    await client.getNonce();
    await client.getNonce('WalletA');

    const bodies = fetchImpl.mock.calls.map(
      (call) => (call as unknown as [string, RequestInit])[1].body,
    );
    expect(bodies).toEqual(['{}', JSON.stringify({ wallet_address: 'WalletA' })]);
  });

  it('sends the guest session id with the arcade round request', async () => {
    const fetchImpl = vi.fn(async () => jsonResponse({ round_id: 'r1', session_id: 's 1' }));
    const client = createApiClient({
      baseUrl: 'http://api.test',
      fetchImpl: fetchImpl as unknown as typeof fetch,
    });

    await client.getArcadeRound('s 1');
    await client.getArcadeRound();

    const urls = fetchImpl.mock.calls.map((call) => String((call as unknown as [string])[0]));
    expect(urls).toEqual([
      'http://api.test/api/arcade/round?session_id=s%201',
      'http://api.test/api/arcade/round',
    ]);
  });

  it('asks for a scored chart, one that rides on a ticket, only for a signed-in run', async () => {
    const fetchImpl = vi.fn(async () => jsonResponse({ round_id: 'r1', session_id: null }));
    const client = createApiClient({
      baseUrl: 'http://api.test',
      fetchImpl: fetchImpl as unknown as typeof fetch,
    });

    await client.getArcadeRound(null, { ticket: true });
    await client.getArcadeRound(null, { ticket: true, prefetch: true });
    await client.getArcadeRound('s1', { ticket: false });

    const urls = fetchImpl.mock.calls.map((call) => String((call as unknown as [string])[0]));
    expect(urls).toEqual([
      'http://api.test/api/arcade/round?ticket=1',
      'http://api.test/api/arcade/round?prefetch=1&ticket=1',
      'http://api.test/api/arcade/round?session_id=s1',
    ]);
  });

  it('syncs the server clock from any response carrying server_time', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(50_000);
    const fetchImpl = vi.fn(async () => jsonResponse({ leaderboard: [], server_time: 58_000 }));
    const client = createApiClient({
      baseUrl: 'http://api.test',
      fetchImpl: fetchImpl as unknown as typeof fetch,
    });

    await client.getLeaderboard();
    expect(getServerClockOffsetMs()).toBe(8_000);
  });

  it('surfaces structured error codes on ApiError and RequestAbortedError on external abort', async () => {
    const fetchCode = vi.fn(async () =>
      jsonResponse({ error: 'Not indexed', code: 'tx_not_indexed' }, 400),
    );
    const client = createApiClient({
      baseUrl: 'http://api.test',
      fetchImpl: fetchCode as unknown as typeof fetch,
    });
    await expect(
      client.placeBlitzBet({
        token_address: 'Mint111',
        token_symbol: 'PINO',
        direction: 'PUMP',
        bet_tx_sig: 'sig-1',
      }),
    ).rejects.toMatchObject({ status: 400, code: 'tx_not_indexed' });

    const controller = new AbortController();
    controller.abort();
    await expect(
      client.placeBlitzBet(
        {
          token_address: 'Mint111',
          token_symbol: 'PINO',
          direction: 'PUMP',
          bet_tx_sig: 'sig-1',
        },
        { signal: controller.signal },
      ),
    ).rejects.toBeInstanceOf(RequestAbortedError);
  });

  it('maps arcade_in_progress to a clear player message', () => {
    const err = new ApiError(
      409,
      'Finish your Arcade chart before starting a Blitz round',
      { code: 'arcade_in_progress' },
    );
    expect(describeError(err, 'fallback')).toBe(
      'Finish your Arcade chart before spending a ticket here.',
    );
  });
});
