import * as SecureStore from 'expo-secure-store';
import { ENV } from '../config/env';
import type {
  ArcadeGuessRequest,
  ArcadeGuessResponse,
  ArcadeRoundResponse,
  AuthNonceResponse,
  AuthVerifyRequest,
  AuthVerifyResponse,
  BlitzBetRequest,
  BlitzBetResponse,
  BlitzFeedResponse,
  BlitzPriceResponse,
  BlitzSettleRequest,
  BlitzSettleResponse,
  DebugSgtResponse,
  LeaderboardResponse,
  LeaderboardSubmitRequest,
  LeaderboardSubmitResponse,
  PushTokenResponse,
} from '../types/api';

export const JWT_STORAGE_KEY = 'rugrush_jwt_token';

export class ApiError extends Error {
  public readonly status: number;
  public readonly details?: unknown;

  constructor(status: number, message: string, details?: unknown) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.details = details;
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
}

type UnauthorizedListener = () => void;

export class RugRushApiClient {
  private readonly baseUrl: string;
  private readonly storage: TokenStorage;
  private readonly customFetch?: typeof fetch;
  private readonly unauthorizedListeners = new Set<UnauthorizedListener>();

  constructor(options: ApiClientOptions = {}) {
    this.baseUrl = (options.baseUrl ?? ENV.apiUrl).replace(/\/+$/, '');
    this.storage = options.storage ?? defaultTokenStorage;
    this.customFetch = options.fetchImpl;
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
    init: Omit<RequestInit, 'body'> & { body?: unknown; skipAuth?: boolean } = {},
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

    let response: Response;
    const fetchFn = this.customFetch ?? globalThis.fetch;
    try {
      response = await fetchFn(url, {
        ...init,
        headers,
        body: serializedBody,
      });
    } catch (error) {
      const message =
        error instanceof Error ? error.message : 'Network request failed';
      throw new ApiError(0, `Network error: ${message}`, error);
    }

    const rawText = await response.text();
    let parsed: unknown = null;
    if (rawText) {
      try {
        parsed = JSON.parse(rawText);
      } catch {
        parsed = rawText;
      }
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
  public getNonce(walletAddress: string): Promise<AuthNonceResponse> {
    return this.request<AuthNonceResponse>('/api/auth/nonce', {
      method: 'POST',
      body: { wallet_address: walletAddress },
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

  public setDebugSgt(enabled: boolean): Promise<DebugSgtResponse> {
    return this.request<DebugSgtResponse>('/api/auth/debug-sgt', {
      method: 'POST',
      body: { enabled },
    });
  }

  // Blitz endpoints
  public getBlitzFeed(): Promise<BlitzFeedResponse> {
    return this.request<BlitzFeedResponse>('/api/blitz/feed', {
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

  public placeBlitzBet(payload: BlitzBetRequest): Promise<BlitzBetResponse> {
    return this.request<BlitzBetResponse>('/api/blitz/bet', {
      method: 'POST',
      body: payload,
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
  public getArcadeRound(): Promise<ArcadeRoundResponse> {
    return this.request<ArcadeRoundResponse>('/api/arcade/round', {
      method: 'GET',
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
