import * as SecureStore from 'expo-secure-store';
import { ENV } from '../config/env';
import { syncServerClock } from './serverClock';
import type {
  ArcadeGuessRequest,
  ArcadeGuessResponse,
  ArcadeRoundResponse,
  ArcadeStartResponse,
  ArcadeTimeoutResponse,
  AuthNonceResponse,
  AuthVerifyRequest,
  AuthVerifyResponse,
  BlitzBetRequest,
  BlitzBetResponse,
  BlitzFeedResponse,
  BlitzPriceResponse,
  BlitzTicketBetRequest,
  BlitzTicketPurchaseResponse,
  BlitzTicketRefund,
  BlitzTicketsResponse,
  BlitzVaultResponse,
  BlitzSettleRequest,
  BlitzSettleResponse,
  DebugSgtResponse,
  DeleteAccountResponse,
  LeaderboardResponse,
  LeaderboardSubmitRequest,
  LeaderboardSubmitResponse,
  ProfileUpdateResponse,
  PushTokenResponse,
} from '../types/api';

export const JWT_STORAGE_KEY = 'rugrush_jwt_token';
/** No request may hang the UI forever: after this long it fails as a network error. */
export const DEFAULT_REQUEST_TIMEOUT_MS = 15_000;

export class RequestAbortedError extends Error {
  constructor(message = 'Request cancelled') {
    super(message);
    this.name = 'RequestAbortedError';
    Object.setPrototypeOf(this, RequestAbortedError.prototype);
  }
}

export class ApiError extends Error {
  public readonly status: number;
  public readonly details?: unknown;
  public readonly code?: string;

  constructor(status: number, message: string, details?: unknown, code?: string) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.details = details;
    this.code =
      code ??
      (typeof details === 'object' &&
      details !== null &&
      'code' in details &&
      typeof (details as { code?: unknown }).code === 'string'
        ? (details as { code: string }).code
        : undefined);
    Object.setPrototypeOf(this, ApiError.prototype);
  }
}

export interface TokenStorage {
  getToken(): Promise<string | null>;
  setToken(token: string): Promise<void>;
  clearToken(): Promise<void>;
}

const defaultTokenStorage: TokenStorage = {
  async getToken() {
    try {
      return await SecureStore.getItemAsync(JWT_STORAGE_KEY);
    } catch {
      return null;
    }
  },
  async setToken(token: string) {
    await SecureStore.setItemAsync(JWT_STORAGE_KEY, token);
  },
  async clearToken() {
    try {
      await SecureStore.deleteItemAsync(JWT_STORAGE_KEY);
    } catch {
      // Ignore deletion errors if store has no entry
    }
  },
};

export interface ApiClientOptions {
  baseUrl?: string;
  storage?: TokenStorage;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
}

type UnauthorizedListener = () => void;

export class RugRushApiClient {
  private readonly baseUrl: string;
  private readonly storage: TokenStorage;
  private readonly customFetch?: typeof fetch;
  private readonly timeoutMs: number;
  private readonly unauthorizedListeners = new Set<UnauthorizedListener>();

  constructor(options: ApiClientOptions = {}) {
    this.baseUrl = (options.baseUrl ?? ENV.apiUrl).replace(/\/+$/, '');
    this.storage = options.storage ?? defaultTokenStorage;
    this.customFetch = options.fetchImpl;
    this.timeoutMs = options.timeoutMs ?? DEFAULT_REQUEST_TIMEOUT_MS;
  }

  public onUnauthorized(listener: UnauthorizedListener): () => void {
    this.unauthorizedListeners.add(listener);
    return () => {
      this.unauthorizedListeners.delete(listener);
    };
  }

  public async getToken(): Promise<string | null> {
    return this.storage.getToken();
  }

  public async setToken(token: string): Promise<void> {
    await this.storage.setToken(token);
  }

  public async clearToken(): Promise<void> {
    await this.storage.clearToken();
  }

  private notifyUnauthorized(): void {
    for (const listener of this.unauthorizedListeners) {
      try {
        listener();
      } catch {
        // Isolate listener failures
      }
    }
  }

  public async request<T>(
    path: string,
    init: Omit<RequestInit, 'body'> & {
      body?: unknown;
      skipAuth?: boolean;
      timeoutMs?: number;
    } = {},
  ): Promise<T> {
    const normalizedPath = path.startsWith('/') ? path : `/${path}`;
    const url = `${this.baseUrl}${normalizedPath}`;

    const headers = new Headers(init.headers);
    headers.set('Accept', 'application/json');

    let serializedBody: string | undefined;
    if (init.body !== undefined) {
      headers.set('Content-Type', 'application/json');
      serializedBody = JSON.stringify(init.body);
    }

    if (!init.skipAuth) {
      const token = await this.storage.getToken();
      if (token) {
        headers.set('Authorization', `Bearer ${token}`);
      }
    }

    const {
      body: _body,
      skipAuth: _skipAuth,
      timeoutMs: timeoutOverride,
      signal: externalSignal,
      ...fetchInit
    } = init;
    if (externalSignal?.aborted) {
      throw new RequestAbortedError();
    }
    const timeoutMs = timeoutOverride ?? this.timeoutMs;
    const controller = new AbortController();
    let timedOut = false;
    let callerAborted = false;
    const onExternalAbort = () => {
      callerAborted = true;
      controller.abort();
    };
    externalSignal?.addEventListener('abort', onExternalAbort, { once: true });
    const timer = setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, timeoutMs);

    let response: Response;
    let rawText: string;
    const fetchFn = this.customFetch ?? globalThis.fetch;
    const startedAt = Date.now();
    try {
      response = await fetchFn(url, {
        ...fetchInit,
        headers,
        body: serializedBody,
        signal: controller.signal,
      });
      rawText = await response.text();
    } catch (error) {
      if (callerAborted || externalSignal?.aborted) {
        throw new RequestAbortedError();
      }
      if (timedOut) {
        throw new ApiError(0, `Network error: request timed out after ${timeoutMs}ms`, error);
      }
      const message =
        error instanceof Error ? error.message : 'Network request failed';
      throw new ApiError(0, `Network error: ${message}`, error);
    } finally {
      clearTimeout(timer);
      externalSignal?.removeEventListener('abort', onExternalAbort);
    }
    const receivedAt = Date.now();

    let parsed: unknown = null;
    if (rawText) {
      try {
        parsed = JSON.parse(rawText);
      } catch {
        parsed = rawText;
      }
    }

    // Success and error payloads alike may carry the server clock (e.g. 409 "not expired yet")
    if (typeof parsed === 'object' && parsed !== null && 'server_time' in parsed) {
      const serverTime = Number((parsed as { server_time?: unknown }).server_time);
      syncServerClock(serverTime, startedAt, receivedAt);
    }

    if (response.status === 401) {
      await this.storage.clearToken();
      this.notifyUnauthorized();
    }

    if (!response.ok) {
      const errorMessage =
        typeof parsed === 'object' &&
        parsed !== null &&
        'error' in parsed &&
        typeof (parsed as { error?: unknown }).error === 'string'
          ? (parsed as { error: string }).error
          : `Request failed with status ${response.status}`;
      throw new ApiError(response.status, errorMessage, parsed);
    }

    return parsed as T;
  }

  // Auth endpoints
  /**
   * `walletAddress` is optional: sign-in requests the nonce BEFORE opening the wallet, when the
   * address is not known yet, so no network call has to happen while the app is backgrounded.
   */
  public getNonce(walletAddress?: string): Promise<AuthNonceResponse> {
    return this.request<AuthNonceResponse>('/api/auth/nonce', {
      method: 'POST',
      body: walletAddress ? { wallet_address: walletAddress } : {},
      skipAuth: true,
    });
  }

  public verifyAuth(payload: AuthVerifyRequest): Promise<AuthVerifyResponse> {
    return this.request<AuthVerifyResponse>('/api/auth/verify', {
      method: 'POST',
      body: payload,
      skipAuth: true,
    });
  }

  public registerPushToken(expoPushToken: string): Promise<PushTokenResponse> {
    return this.request<PushTokenResponse>('/api/auth/push-token', {
      method: 'POST',
      body: { expo_push_token: expoPushToken },
    });
  }

  /** Deletes everything the server stores about the signed-in wallet. */
  public deleteAccount(): Promise<DeleteAccountResponse> {
    return this.request<DeleteAccountResponse>('/api/auth/account', { method: 'DELETE' });
  }

  public setDebugSgt(enabled: boolean): Promise<DebugSgtResponse> {
    return this.request<DebugSgtResponse>('/api/auth/debug-sgt', {
      method: 'POST',
      body: { enabled },
    });
  }

  public updateProfile(captainName: string | null): Promise<ProfileUpdateResponse> {
    return this.request<ProfileUpdateResponse>('/api/auth/profile', {
      method: 'POST',
      body: { captain_name: captainName },
    });
  }

  // Blitz endpoints
  public getBlitzFeed(): Promise<BlitzFeedResponse> {
    return this.request<BlitzFeedResponse>('/api/blitz/feed', {
      method: 'GET',
    });
  }

  public getBlitzVault(): Promise<BlitzVaultResponse> {
    return this.request<BlitzVaultResponse>('/api/blitz/vault', {
      method: 'GET',
    });
  }

  public getBlitzPrice(address: string): Promise<BlitzPriceResponse> {
    return this.request<BlitzPriceResponse>(
      `/api/blitz/price/${encodeURIComponent(address)}`,
      {
        method: 'GET',
      },
    );
  }

  public placeBlitzBet(
    payload: BlitzBetRequest,
    options?: { signal?: AbortSignal; timeoutMs?: number },
  ): Promise<BlitzBetResponse> {
    return this.request<BlitzBetResponse>('/api/blitz/bet', {
      method: 'POST',
      body: payload,
      signal: options?.signal,
      timeoutMs: options?.timeoutMs,
    });
  }

  /** Bets one ticket: no transaction, so the round starts as soon as the server answers. */
  public placeBlitzTicketBet(
    payload: BlitzTicketBetRequest,
    options?: { signal?: AbortSignal; timeoutMs?: number },
  ): Promise<BlitzBetResponse> {
    return this.request<BlitzBetResponse>('/api/blitz/bet', {
      method: 'POST',
      body: payload,
      signal: options?.signal,
      timeoutMs: options?.timeoutMs,
    });
  }

  public getBlitzTickets(): Promise<BlitzTicketsResponse> {
    return this.request<BlitzTicketsResponse>('/api/blitz/tickets', {
      method: 'GET',
    });
  }

  /** Credits the tickets a confirmed transfer paid for. Safe to repeat for the same signature. */
  public purchaseBlitzTickets(
    txSig: string,
    options?: { signal?: AbortSignal; timeoutMs?: number },
  ): Promise<BlitzTicketPurchaseResponse> {
    return this.request<BlitzTicketPurchaseResponse>('/api/blitz/tickets/purchase', {
      method: 'POST',
      body: { tx_sig: txSig },
      signal: options?.signal,
      timeoutMs: options?.timeoutMs,
    });
  }

  /** Cashes out every unspent ticket to the signed-in wallet. */
  public refundBlitzTickets(): Promise<BlitzTicketRefund> {
    return this.request<BlitzTicketRefund>('/api/blitz/tickets/refund', {
      method: 'POST',
      body: {},
    });
  }

  public settleBlitzBet(
    betId: string,
    payload: BlitzSettleRequest = {},
  ): Promise<BlitzSettleResponse> {
    return this.request<BlitzSettleResponse>(
      `/api/blitz/settle/${encodeURIComponent(betId)}`,
      {
        method: 'POST',
        body: payload,
      },
    );
  }

  // Arcade endpoints
  public getArcadeRound(
    sessionId?: string | null,
    options?: { prefetch?: boolean },
  ): Promise<ArcadeRoundResponse> {
    const params: string[] = [];
    if (sessionId) params.push(`session_id=${encodeURIComponent(sessionId)}`);
    if (options?.prefetch) params.push('prefetch=1');
    const query = params.length > 0 ? `?${params.join('&')}` : '';
    return this.request<ArcadeRoundResponse>(`/api/arcade/round${query}`, {
      method: 'GET',
    });
  }

  public startArcadeRound(roundId: string): Promise<ArcadeStartResponse> {
    return this.request<ArcadeStartResponse>('/api/arcade/start', {
      method: 'POST',
      body: { round_id: roundId },
    });
  }

  public timeoutArcadeRound(roundId: string): Promise<ArcadeTimeoutResponse> {
    return this.request<ArcadeTimeoutResponse>('/api/arcade/timeout', {
      method: 'POST',
      body: { round_id: roundId },
    });
  }

  public submitArcadeGuess(
    payload: ArcadeGuessRequest,
  ): Promise<ArcadeGuessResponse> {
    return this.request<ArcadeGuessResponse>('/api/arcade/guess', {
      method: 'POST',
      body: payload,
    });
  }

  // Leaderboard endpoints
  public getLeaderboard(): Promise<LeaderboardResponse> {
    return this.request<LeaderboardResponse>('/api/leaderboard', {
      method: 'GET',
    });
  }

  public submitLeaderboard(
    payload: LeaderboardSubmitRequest,
  ): Promise<LeaderboardSubmitResponse> {
    return this.request<LeaderboardSubmitResponse>('/api/leaderboard/submit', {
      method: 'POST',
      body: payload,
    });
  }
}

export function createApiClient(options?: ApiClientOptions): RugRushApiClient {
  return new RugRushApiClient(options);
}

export const apiClient = new RugRushApiClient();
