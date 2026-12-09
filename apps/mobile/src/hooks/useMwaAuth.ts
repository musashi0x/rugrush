import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  createElement,
  type ReactNode,
} from 'react';
import {
  transact,
  type Web3MobileWallet,
} from '@solana-mobile/mobile-wallet-adapter-protocol-web3js';
import type { AuthorizationResult } from '@solana-mobile/mobile-wallet-adapter-protocol';
import { Connection, PublicKey } from '@solana/web3.js';
import bs58 from 'bs58';
import { Buffer } from 'buffer';
import * as Notifications from 'expo-notifications';
import * as SecureStore from 'expo-secure-store';
import { APP_IDENTITY, ENV, SOLANA_CONSTANTS } from '../config/env';
import { ApiError, apiClient } from '../services/apiClient';
import type { UserProfile } from '../types/api';

const MWA_AUTH_TOKEN_KEY = 'rugrush_mwa_auth_token';
const MWA_ADDRESS_B64_KEY = 'rugrush_mwa_address_b64';
const USER_PROFILE_KEY = 'rugrush_user_profile';
const DEBUG_SGT_KEY = 'rugrush_debug_sgt';

export interface AirdropStatus {
  loading: boolean;
  signature: string | null;
  message: string | null;
  error: string | null;
}

export interface SignedLeaderboardPayload {
  message: string;
  signature: string;
}

export interface UseMwaAuthReturn {
  user: UserProfile | null;
  token: string | null;
  walletAddress: string | null;
  mwaAuthToken: string | null;
  isConnected: boolean;
  isRestoring: boolean;
  isConnecting: boolean;
  isTogglingSgt: boolean;
  hasSeekerSgt: boolean;
  debugSgtEnabled: boolean;
  error: string | null;
  airdrop: AirdropStatus;
  connectAndSignIn: () => Promise<UserProfile | null>;
  toggleDebugSgt: (enabled: boolean) => Promise<void>;
  requestDevnetAirdrop: () => Promise<string | null>;
  signLeaderboardSubmission: (
    roundIds: string[],
  ) => Promise<SignedLeaderboardPayload>;
  refreshProfile: (profile: UserProfile) => Promise<void>;
  signOut: () => Promise<void>;
  clearError: () => void;
}

function mwaAddressToBase58(address: string): string {
  try {
    const raw = Buffer.from(address, 'base64');
    if (raw.length === 32 && raw.toString('base64') === address) {
      return new PublicKey(raw).toBase58();
    }
  } catch {
    // Fall through to Base58 validation
  }
  return new PublicKey(address).toBase58();
}

function extractEd25519Signature(
  signedPayload: Uint8Array,
  messageLength: number,
): Uint8Array {
  if (signedPayload.length === 64) {
    return signedPayload;
  }
  if (signedPayload.length >= messageLength + 64) {
    return signedPayload.slice(signedPayload.length - 64);
  }
  return signedPayload.slice(-64);
}

async function authorizeWallet(
  wallet: Web3MobileWallet,
  cachedAuthToken: string | null,
): Promise<AuthorizationResult> {
  if (cachedAuthToken) {
    try {
      return await wallet.authorize({
        chain: SOLANA_CONSTANTS.MWA_CHAIN,
        identity: APP_IDENTITY,
        auth_token: cachedAuthToken,
      });
    } catch {
      // Cached MWA auth token may be expired or revoked; fall back to fresh authorization
    }
  }

  return wallet.authorize({
    chain: SOLANA_CONSTANTS.MWA_CHAIN,
    identity: APP_IDENTITY,
  });
}

async function registerPushTokenBestEffort(): Promise<void> {
  try {
    const existing = await Notifications.getPermissionsAsync();
    let finalStatus = existing.status;
    if (finalStatus !== 'granted') {
      const requested = await Notifications.requestPermissionsAsync();
      finalStatus = requested.status;
    }
    if (finalStatus !== 'granted') {
      return;
    }

    const tokenResponse = await Notifications.getExpoPushTokenAsync();
    if (tokenResponse?.data) {
      await apiClient.registerPushToken(tokenResponse.data);
    }
  } catch (err) {
    // Missing Firebase / google-services.json on emulator APKs must never block MWA login
    console.warn('[RugRush] Push token registration skipped:', err);
  }
}

async function safeGetStore(key: string): Promise<string | null> {
  try {
    return await SecureStore.getItemAsync(key);
  } catch {
    return null;
  }
}

async function safeSetStore(key: string, value: string): Promise<void> {
  try {
    await SecureStore.setItemAsync(key, value);
  } catch {
    // Ignore storage write errors in restricted environments
  }
}

async function safeDeleteStore(key: string): Promise<void> {
  try {
    await SecureStore.deleteItemAsync(key);
  } catch {
    // Ignore deletion errors
  }
}

export function useMwaAuth(): UseMwaAuthReturn {
  const [user, setUser] = useState<UserProfile | null>(null);
  const [token, setToken] = useState<string | null>(null);
  const [mwaAuthToken, setMwaAuthToken] = useState<string | null>(null);
  const [mwaAddressB64, setMwaAddressB64] = useState<string | null>(null);
  const [debugSgtEnabled, setDebugSgtEnabled] = useState<boolean>(false);
  const [isRestoring, setIsRestoring] = useState<boolean>(true);
  const [isConnecting, setIsConnecting] = useState<boolean>(false);
  const [isTogglingSgt, setIsTogglingSgt] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);
  const [airdrop, setAirdrop] = useState<AirdropStatus>({
    loading: false,
    signature: null,
    message: null,
    error: null,
  });

  const resetSessionState = useCallback(async () => {
    setUser(null);
    setToken(null);
    setMwaAuthToken(null);
    setMwaAddressB64(null);
    await Promise.all([
      apiClient.clearToken(),
      safeDeleteStore(MWA_AUTH_TOKEN_KEY),
      safeDeleteStore(MWA_ADDRESS_B64_KEY),
      safeDeleteStore(USER_PROFILE_KEY),
    ]);
  }, []);

  useEffect(() => {
    let active = true;

    async function restore() {
      try {
        const [storedJwt, storedMwaToken, storedAddrB64, storedProfile, storedDebugSgt] =
          await Promise.all([
            apiClient.getToken(),
            safeGetStore(MWA_AUTH_TOKEN_KEY),
            safeGetStore(MWA_ADDRESS_B64_KEY),
            safeGetStore(USER_PROFILE_KEY),
            safeGetStore(DEBUG_SGT_KEY),
          ]);

        if (!active) return;

        if (storedDebugSgt === '1') {
          setDebugSgtEnabled(true);
        }

        if (storedJwt && storedProfile) {
          const parsedProfile = JSON.parse(storedProfile) as UserProfile;
          setToken(storedJwt);
          setUser(parsedProfile);
          setMwaAuthToken(storedMwaToken);
          setMwaAddressB64(storedAddrB64);
        }
      } catch {
        // Ignore corrupted persisted state
      } finally {
        if (active) {
          setIsRestoring(false);
        }
      }
    }

    void restore();

    const unsubscribe = apiClient.onUnauthorized(() => {
      if (!active) return;
      setUser(null);
      setToken(null);
      setMwaAuthToken(null);
      setMwaAddressB64(null);
      void Promise.all([
        safeDeleteStore(MWA_AUTH_TOKEN_KEY),
        safeDeleteStore(MWA_ADDRESS_B64_KEY),
        safeDeleteStore(USER_PROFILE_KEY),
      ]);
      setError('Session expired. Please reconnect your Solana wallet.');
    });

    return () => {
      active = false;
      unsubscribe();
    };
  }, []);

  const connectAndSignIn = useCallback(async (): Promise<UserProfile | null> => {
    setIsConnecting(true);
    setError(null);

    try {
      const mwaResult = await transact(async (wallet) => {
        const authResult = await authorizeWallet(wallet, mwaAuthToken);
        const primaryAccount = authResult.accounts[0];
        if (!primaryAccount) {
          throw new Error('No wallet account returned by Mobile Wallet Adapter.');
        }

        const walletAddress = mwaAddressToBase58(primaryAccount.address);
        const nonceResponse = await apiClient.getNonce(walletAddress);
        const signInText = `Sign in to RugRush Arcade: ${nonceResponse.nonce}`;
        const messageBytes = new TextEncoder().encode(signInText);

        const signedPayloads = await wallet.signMessages({
          addresses: [primaryAccount.address],
          payloads: [messageBytes],
        });

        const signedPayload = signedPayloads[0];
        if (!signedPayload) {
          throw new Error('Wallet did not return a signed message payload.');
        }

        const sigBytes = extractEd25519Signature(
          signedPayload,
          messageBytes.length,
        );
        const signatureBase58 = bs58.encode(sigBytes);

        return {
          walletAddress,
          accountAddressB64: primaryAccount.address,
          nextMwaAuthToken: authResult.auth_token,
          nonce: nonceResponse.nonce,
          signatureBase58,
        };
      });

      const verifyRes = await apiClient.verifyAuth({
        wallet_address: mwaResult.walletAddress,
        signature: mwaResult.signatureBase58,
        nonce: mwaResult.nonce,
        debug_sgt: debugSgtEnabled || undefined,
      });

      await Promise.all([
        apiClient.setToken(verifyRes.token),
        safeSetStore(MWA_AUTH_TOKEN_KEY, mwaResult.nextMwaAuthToken),
        safeSetStore(MWA_ADDRESS_B64_KEY, mwaResult.accountAddressB64),
        safeSetStore(USER_PROFILE_KEY, JSON.stringify(verifyRes.user)),
      ]);

      setToken(verifyRes.token);
      setUser(verifyRes.user);
      setMwaAuthToken(mwaResult.nextMwaAuthToken);
      setMwaAddressB64(mwaResult.accountAddressB64);

      void registerPushTokenBestEffort();
      return verifyRes.user;
    } catch (err) {
      const message =
        err instanceof ApiError
          ? err.message
          : err instanceof Error
            ? err.message
            : 'Failed to authenticate via Mobile Wallet Adapter.';
      setError(message);
      return null;
    } finally {
      setIsConnecting(false);
    }
  }, [debugSgtEnabled, mwaAuthToken]);

  const toggleDebugSgt = useCallback(
    async (enabled: boolean) => {
      setIsTogglingSgt(true);
      setError(null);
      const previous = debugSgtEnabled;
      setDebugSgtEnabled(enabled);
      await safeSetStore(DEBUG_SGT_KEY, enabled ? '1' : '0');

      if (!token) {
        setIsTogglingSgt(false);
        return;
      }

      try {
        const res = await apiClient.setDebugSgt(enabled);
        setUser(res.user);
        await safeSetStore(USER_PROFILE_KEY, JSON.stringify(res.user));
      } catch (err) {
        setDebugSgtEnabled(previous);
        await safeSetStore(DEBUG_SGT_KEY, previous ? '1' : '0');
        const message =
          err instanceof ApiError
            ? err.message
            : err instanceof Error
              ? err.message
              : 'Unable to update Seeker SGT debug flag.';
        setError(message);
      } finally {
        setIsTogglingSgt(false);
      }
    },
    [debugSgtEnabled, token],
  );

  const requestDevnetAirdrop = useCallback(async (): Promise<string | null> => {
    if (!user?.wallet_address) {
      setAirdrop({
        loading: false,
        signature: null,
        message: null,
        error: 'Connect your wallet first to request a Devnet SOL airdrop.',
      });
      return null;
    }

    setAirdrop({
      loading: true,
      signature: null,
      message: null,
      error: null,
    });

    try {
      const connection = new Connection(ENV.solanaRpcUrl, 'confirmed');
      const pubkey = new PublicKey(user.wallet_address);
      const signature = await connection.requestAirdrop(
        pubkey,
        SOLANA_CONSTANTS.AIRDROP_LAMPORTS,
      );
      const latestBlockhash = await connection.getLatestBlockhash('confirmed');
      await connection.confirmTransaction(
        {
          signature,
          blockhash: latestBlockhash.blockhash,
          lastValidBlockHeight: latestBlockhash.lastValidBlockHeight,
        },
        'confirmed',
      );

      setAirdrop({
        loading: false,
        signature,
        message: '1.0 SOL Devnet airdrop confirmed!',
        error: null,
      });
      return signature;
    } catch (err) {
      const rawMsg =
        err instanceof Error ? err.message : 'Devnet airdrop failed.';
      const isRateLimited =
        rawMsg.includes('429') ||
        rawMsg.toLowerCase().includes('rate') ||
        rawMsg.toLowerCase().includes('airdrop limit');
      setAirdrop({
        loading: false,
        signature: null,
        message: null,
        error: isRateLimited
          ? 'Devnet faucet rate limit reached (429). Wait a moment or fund via faucet.solana.com.'
          : rawMsg,
      });
      return null;
    }
  }, [user?.wallet_address]);

  const signLeaderboardSubmission = useCallback(
    async (roundIds: string[]): Promise<SignedLeaderboardPayload> => {
      if (!user?.wallet_address) {
        throw new Error('Connect your wallet before submitting to the leaderboard.');
      }
      if (roundIds.length === 0) {
        throw new Error('No uncredited rounds to submit.');
      }

      const message = `RugRush Leaderboard Submit: ${user.wallet_address}:${roundIds.join(',')}`;
      const messageBytes = new TextEncoder().encode(message);

      const signatureBase58 = await transact(async (wallet) => {
        const authResult = await authorizeWallet(wallet, mwaAuthToken);
        const primaryAccount = authResult.accounts[0];
        const signerAddress =
          primaryAccount?.address ?? mwaAddressB64;

        if (!signerAddress) {
          throw new Error('No authorized wallet address available to sign.');
        }

        const signedPayloads = await wallet.signMessages({
          addresses: [signerAddress],
          payloads: [messageBytes],
        });

        const signedPayload = signedPayloads[0];
        if (!signedPayload) {
          throw new Error('Wallet failed to sign leaderboard payload.');
        }

        const sigBytes = extractEd25519Signature(
          signedPayload,
          messageBytes.length,
        );
        return bs58.encode(sigBytes);
      });

      return { message, signature: signatureBase58 };
    },
    [mwaAddressB64, mwaAuthToken, user?.wallet_address],
  );

  const refreshProfile = useCallback(async (profile: UserProfile) => {
    setUser(profile);
    await safeSetStore(USER_PROFILE_KEY, JSON.stringify(profile));
  }, []);

  const signOut = useCallback(async () => {
    setError(null);
    setAirdrop({ loading: false, signature: null, message: null, error: null });
    await resetSessionState();
  }, [resetSessionState]);

  const clearError = useCallback(() => setError(null), []);

  const hasSeekerSgt = Boolean(user?.has_seeker_sgt === 1 || debugSgtEnabled);

  return useMemo(
    () => ({
      user,
      token,
      walletAddress: user?.wallet_address ?? null,
      mwaAuthToken,
      isConnected: Boolean(user && token),
      isRestoring,
      isConnecting,
      isTogglingSgt,
      hasSeekerSgt,
      debugSgtEnabled,
      error,
      airdrop,
      connectAndSignIn,
      toggleDebugSgt,
      requestDevnetAirdrop,
      signLeaderboardSubmission,
      refreshProfile,
      signOut,
      clearError,
    }),
    [
      airdrop,
      clearError,
      connectAndSignIn,
      debugSgtEnabled,
      error,
      hasSeekerSgt,
      isConnecting,
      isRestoring,
      isTogglingSgt,
      mwaAuthToken,
      refreshProfile,
      requestDevnetAirdrop,
      signLeaderboardSubmission,
      signOut,
      toggleDebugSgt,
      token,
      user,
    ],
  );
}

const MwaAuthContext = createContext<UseMwaAuthReturn | null>(null);

export function MwaAuthProvider({
  children,
  value,
}: {
  children: ReactNode;
  value?: UseMwaAuthReturn;
}) {
  const internalAuth = useMwaAuth();
  return createElement(
    MwaAuthContext.Provider,
    { value: value ?? internalAuth },
    children,
  );
}

export function useMwaAuthContext(): UseMwaAuthReturn {
  const ctx = useContext(MwaAuthContext);
  if (!ctx) {
    throw new Error('useMwaAuthContext must be used inside MwaAuthProvider');
  }
  return ctx;
}

export function useOptionalMwaAuthContext(): UseMwaAuthReturn | null {
  return useContext(MwaAuthContext);
}
