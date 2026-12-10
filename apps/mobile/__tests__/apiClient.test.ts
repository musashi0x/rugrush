import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  ApiError,
  JWT_STORAGE_KEY,
  apiClient,
  createApiClient,
} from '../src/services/apiClient';

const secureStoreMocks = vi.hoisted(() => ({
  store: new Map<string, string>(),
  getItemAsync: vi.fn(async (key: string) => {
    return secureStoreMocks.store.get(key) ?? null;
  }),
  setItemAsync: vi.fn(async (key: string, value: string) => {
    secureStoreMocks.store.set(key, value);
  }),
  deleteItemAsync: vi.fn(async (key: string) => {
    secureStoreMocks.store.delete(key);
  }),
}));

vi.mock('expo-secure-store', () => ({
  getItemAsync: secureStoreMocks.getItemAsync,
  setItemAsync: secureStoreMocks.setItemAsync,
  deleteItemAsync: secureStoreMocks.deleteItemAsync,
}));

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

describe('RugRush apiClient', () => {
  const originalFetch = globalThis.fetch;

  beforeEach(() => {
    secureStoreMocks.store.clear();
    secureStoreMocks.getItemAsync.mockClear();
    secureStoreMocks.setItemAsync.mockClear();
    secureStoreMocks.deleteItemAsync.mockClear();
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
    vi.restoreAllMocks();
  });

  it('injects Bearer JWT from expo-secure-store on protected requests', async () => {
    await apiClient.setToken('jwt-seeker-123');
    expect(secureStoreMocks.setItemAsync).toHaveBeenCalledWith(
      JWT_STORAGE_KEY,
      'jwt-seeker-123',
    );

    const fetchSpy = vi.fn<
      (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>
    >(async () =>
      jsonResponse({
        user: {
          wallet_address: 'Wallet1111111111111111111111111111111111111',
          has_seeker_sgt: 1,
          current_streak: 2,
          best_streak: 4,
          total_points: 300,
        },
      }),
    );
    globalThis.fetch = fetchSpy as unknown as typeof fetch;

    const result = await apiClient.setDebugSgt(true);
    expect(result.user.has_seeker_sgt).toBe(1);
    expect(fetchSpy).toHaveBeenCalledTimes(1);

    const [calledUrl, calledInit] = fetchSpy.mock.calls[0];
    expect(String(calledUrl)).toContain('/api/auth/debug-sgt');
    expect(calledInit?.method).toBe('POST');
    const headers = new Headers(calledInit?.headers);
    expect(headers.get('Authorization')).toBe('Bearer jwt-seeker-123');
    expect(headers.get('Content-Type')).toBe('application/json');
  });

  it('omits Authorization header on skipAuth endpoints even when JWT is stored', async () => {
    await apiClient.setToken('jwt-should-not-leak');

    const fetchSpy = vi.fn<
      (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>
    >(async () =>
      jsonResponse({
        nonce: 'nonce-abc',
        issued_at: 1700000000,
        statement: 'Sign in to RugRush Arcade.',
      }),
    );
    globalThis.fetch = fetchSpy as unknown as typeof fetch;

    const nonceRes = await apiClient.getNonce('SomeWalletPubkey');
    expect(nonceRes.nonce).toBe('nonce-abc');

    const [, calledInit] = fetchSpy.mock.calls[0];
    const headers = new Headers(calledInit?.headers);
    expect(headers.get('Authorization')).toBeNull();
  });

  it('clears JWT and triggers onUnauthorized callbacks on HTTP 401', async () => {
    secureStoreMocks.store.set(JWT_STORAGE_KEY, 'expired-jwt');
    const onUnauthorized = vi.fn();
    const unsubscribe = apiClient.onUnauthorized(onUnauthorized);

    const fetchSpy = vi.fn(async () =>
      jsonResponse({ error: 'Token expired' }, 401),
    );
    globalThis.fetch = fetchSpy as unknown as typeof fetch;

    await expect(
      apiClient.placeBlitzBet({
        token_address: 'TokenMint111',
        token_symbol: 'BONK',
        direction: 'PUMP',
        bet_tx_sig: 'Sig111',
      }),
    ).rejects.toMatchObject({
      name: 'ApiError',
      status: 401,
      message: 'Token expired',
    });

    expect(secureStoreMocks.deleteItemAsync).toHaveBeenCalledWith(
      JWT_STORAGE_KEY,
    );
    expect(secureStoreMocks.store.has(JWT_STORAGE_KEY)).toBe(false);
    expect(onUnauthorized).toHaveBeenCalledTimes(1);

    unsubscribe();
  });

  it('deleteAccount sends an authenticated DELETE to /api/auth/account', async () => {
    const fetchSpy = vi.fn<
      (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>
    >(async () => jsonResponse({ deleted: true }));
    const client = createApiClient({
      baseUrl: 'https://api.rugrush.test',
      fetchImpl: fetchSpy as unknown as typeof fetch,
    });
    await client.setToken('jwt-to-delete');

    await expect(client.deleteAccount()).resolves.toEqual({ deleted: true });

    const [url, init] = fetchSpy.mock.calls[0];
    expect(String(url)).toBe('https://api.rugrush.test/api/auth/account');
    expect(init?.method).toBe('DELETE');
    expect(new Headers(init?.headers).get('Authorization')).toBe('Bearer jwt-to-delete');
  });

  it('throws typed ApiError with parsed server details on 4xx/5xx responses', async () => {
    const client = createApiClient({
      baseUrl: 'https://api.rugrush.test',
      fetchImpl: vi.fn(async () =>
        jsonResponse(
          { error: 'Round has not expired', expires_at: 1700000060000 },
          409,
        ),
      ) as unknown as typeof fetch,
    });

    try {
      await client.settleBlitzBet('bet-123');
      expect.unreachable('Expected settleBlitzBet to throw ApiError');
    } catch (error) {
      expect(error).toBeInstanceOf(ApiError);
      const apiErr = error as ApiError;
      expect(apiErr.status).toBe(409);
      expect(apiErr.message).toBe('Round has not expired');
      expect(apiErr.details).toEqual({
        error: 'Round has not expired',
        expires_at: 1700000060000,
      });
    }
  });

  it('handles non-JSON error responses and network failures cleanly as ApiError', async () => {
    const nonJsonClient = createApiClient({
      baseUrl: 'https://api.rugrush.test',
      fetchImpl: vi.fn(
        async () => new Response('Bad Gateway', { status: 502 }),
      ) as unknown as typeof fetch,
    });

    await expect(nonJsonClient.getBlitzFeed()).rejects.toMatchObject({
      name: 'ApiError',
      status: 502,
      message: 'Request failed with status 502',
      details: 'Bad Gateway',
    });

    const networkFailClient = createApiClient({
      baseUrl: 'https://api.rugrush.test',
      fetchImpl: vi.fn(async () => {
        throw new Error('ECONNREFUSED');
      }) as unknown as typeof fetch,
    });

    await expect(networkFailClient.getLeaderboard()).rejects.toMatchObject({
      name: 'ApiError',
      status: 0,
      message: 'Network error: ECONNREFUSED',
    });
  });
});
