import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  NoTicketsError,
  RoundInProgressError,
  TICKET_BET_FRESH_MS,
  describeBetError,
  isRetryableBetError,
  placeTicketBetWithRetry,
} from '../src/hooks/useBlitzBet';
import { ApiError } from '../src/services/apiClient';
import {
  type PendingTicketBet,
  clearPendingTicketBet,
  loadPendingTicketBet,
  newClientBetId,
  savePendingTicketBet,
} from '../src/services/blitzSession';
import type { BlitzBetResponse, BlitzTicketBetRequest, BlitzToken } from '../src/types/api';

const store = new Map<string, string>();
vi.mock('expo-secure-store', () => ({
  getItemAsync: vi.fn(async (key: string) => store.get(key) ?? null),
  setItemAsync: vi.fn(async (key: string, value: string) => {
    store.set(key, value);
  }),
  deleteItemAsync: vi.fn(async (key: string) => {
    store.delete(key);
  }),
}));

vi.mock('@solana-mobile/seeker-connect-react-native', () => ({
  SeekerConnect: {},
  SeekerConnectError: class SeekerConnectError extends Error {},
}));

vi.mock('@solana-mobile/mobile-wallet-adapter-protocol-web3js', () => ({
  transact: vi.fn(),
}));

const WALLET = 'Ewp11ko4SQN6YnULwiCoHWq4qZJK8fnnu5S2UYSFzsPD';
const TOKEN = {
  token_address: 'DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263',
  symbol: 'BONK',
  liquidity_usd: 100_000,
} as BlitzToken;
const NOW = 1_700_000_000_000;

const pending = (over: Partial<PendingTicketBet> = {}): PendingTicketBet => ({
  clientBetId: '8c1f3c1e-0000-4000-8000-000000000001',
  walletAddress: WALLET,
  direction: 'PUMP',
  token: TOKEN,
  durationSeconds: 15,
  createdAt: NOW,
  ...over,
});

const placed = (over: Partial<BlitzBetResponse> = {}): BlitzBetResponse => ({
  bet_id: 'bet-1',
  entry_price: 0.5,
  expires_at: NOW + 15_000,
  seeker_multiplier: 1,
  server_time: NOW,
  tickets_left: 4,
  ...over,
});

const noWait = async () => {};

describe('placeTicketBetWithRetry', () => {
  it('sends the swipe once, with its id and no transaction', async () => {
    const post = vi.fn(async (_payload: BlitzTicketBetRequest) => placed());
    const bet = await placeTicketBetWithRetry(pending(), { post, now: () => NOW + 500 });
    expect(bet).toMatchObject({ bet_id: 'bet-1', tickets_left: 4 });
    expect(post).toHaveBeenCalledTimes(1);
    const payload = post.mock.calls[0][0];
    expect(payload).toEqual({
      token_address: TOKEN.token_address,
      token_symbol: 'BONK',
      direction: 'PUMP',
      client_bet_id: '8c1f3c1e-0000-4000-8000-000000000001',
      duration_seconds: 15,
      debug_sgt: undefined,
      recover_only: undefined,
    });
    expect(payload).not.toHaveProperty('bet_tx_sig');
  });

  it('repeats the same id when the server stumbles, so one swipe is one bet', async () => {
    const post = vi
      .fn<(payload: { client_bet_id: string }) => Promise<BlitzBetResponse>>()
      .mockRejectedValueOnce(new ApiError(503, 'unavailable'))
      .mockRejectedValueOnce(new ApiError(0, 'Network error: request timed out'))
      .mockResolvedValueOnce(placed());
    const bet = await placeTicketBetWithRetry(pending(), { post, wait: noWait, now: () => NOW });
    expect(bet?.bet_id).toBe('bet-1');
    expect(post.mock.calls.map((c) => c[0].client_bet_id)).toEqual([
      '8c1f3c1e-0000-4000-8000-000000000001',
      '8c1f3c1e-0000-4000-8000-000000000001',
      '8c1f3c1e-0000-4000-8000-000000000001',
    ]);
  });

  it('gives up after the last retry and leaves the decision to recovery', async () => {
    const post = vi.fn(async () => {
      throw new ApiError(503, 'unavailable');
    });
    await expect(
      placeTicketBetWithRetry(pending(), { post, wait: noWait, now: () => NOW }),
    ).rejects.toMatchObject({ status: 503 });
    expect(post).toHaveBeenCalledTimes(3);
  });

  it('says there are no tickets, without retrying', async () => {
    const post = vi.fn(async () => {
      throw new ApiError(402, 'You have no Blitz tickets left', { code: 'no_tickets' });
    });
    const attempt = placeTicketBetWithRetry(pending(), { post, wait: noWait, now: () => NOW });
    await expect(attempt).rejects.toBeInstanceOf(NoTicketsError);
    expect(post).toHaveBeenCalledTimes(1);
  });

  it('refuses to show another swipe\'s round as this one: no ticket spent, says when it ends', async () => {
    const live = placed({ bet_id: 'bet-live', status: 'ACTIVE', replayed: true, tickets_left: 7 });
    const post = vi.fn(async () => {
      throw new ApiError(409, 'A Blitz round is already running', {
        code: 'round_in_progress',
        bet: live,
      });
    });
    const attempt = placeTicketBetWithRetry(pending(), { post, wait: noWait, now: () => NOW });
    await expect(attempt).rejects.toBeInstanceOf(RoundInProgressError);
    await expect(attempt).rejects.toMatchObject({
      expiresAt: live.expires_at,
      ticketsLeft: 7,
    });
    expect(post).toHaveBeenCalledTimes(1);
    expect(isRetryableBetError(new RoundInProgressError(null, null))).toBe(false);
    expect(describeBetError(new RoundInProgressError(null, null))).toMatch(/already running/i);
    expect(describeBetError(new RoundInProgressError(null, null))).toMatch(/no ticket was spent/i);
  });

  it('only looks an old swipe up: it must never open a round at a new price', async () => {
    const post = vi.fn(async (_payload: BlitzTicketBetRequest) => placed());
    await placeTicketBetWithRetry(pending(), {
      post,
      now: () => NOW + TICKET_BET_FRESH_MS + 1,
    });
    expect(post.mock.calls[0][0]).toMatchObject({ recover_only: true });

    post.mockClear();
    await placeTicketBetWithRetry(pending(), { post, now: () => NOW, recoverOnly: true });
    expect(post.mock.calls[0][0]).toMatchObject({ recover_only: true });
  });

  it('reports nothing to resume when the old swipe never reached the server', async () => {
    const post = vi.fn(async () => {
      throw new ApiError(404, 'No bet was placed for this swipe', { code: 'bet_not_found' });
    });
    expect(
      await placeTicketBetWithRetry(pending(), { post, now: () => NOW, recoverOnly: true }),
    ).toBeNull();
  });
});

describe('saved ticket bet', () => {
  beforeEach(() => store.clear());

  it('survives a restart for the wallet that made it, and nobody else', async () => {
    await savePendingTicketBet(pending());
    expect(await loadPendingTicketBet(WALLET)).toEqual(pending());
    expect(await loadPendingTicketBet('SomeOtherWallet')).toBeNull();
    await clearPendingTicketBet();
    expect(await loadPendingTicketBet(WALLET)).toBeNull();
  });

  it('ignores anything that is not a saved bet', async () => {
    store.set('rugrush_blitz_pending_ticket_bet', '{"clientBetId":5}');
    expect(await loadPendingTicketBet(WALLET)).toBeNull();
    store.set('rugrush_blitz_pending_ticket_bet', 'not json');
    expect(await loadPendingTicketBet(WALLET)).toBeNull();
  });

  it('names each swipe with a fresh UUID', () => {
    const a = newClientBetId();
    const b = newClientBetId();
    expect(a).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    expect(a).not.toBe(b);
  });
});

describe('describeBetError', () => {
  it('tells the player to get tickets', () => {
    expect(describeBetError(new NoTicketsError())).toMatch(/ticket/i);
  });
});
