import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  createElement,
  type ReactNode,
} from 'react';
import {
  transact,
  type Web3MobileWallet,
} from '@solana-mobile/mobile-wallet-adapter-protocol-web3js';
import type { AuthorizationResult } from '@solana-mobile/mobile-wallet-adapter-protocol';
import { PublicKey } from '@solana/web3.js';
import bs58 from 'bs58';
import { Buffer } from 'buffer';
import * as Notifications from 'expo-notifications';
import * as SecureStore from 'expo-secure-store';
import { Linking } from 'react-native';
import { APP_IDENTITY, SOLANA_CONSTANTS } from '../config/env';
import { apiClient } from '../services/apiClient';
import { FAUCET_URL, describeError, withTimeout } from '../services/errors';
import { getSolBalanceLamports } from '../services/solanaRpc';
import type { UserProfile } from '../types/api';

const MWA_AUTH_TOKEN_KEY = 'rugrush_mwa_auth_token';
const MWA_ADDRESS_B64_KEY = 'rugrush_mwa_address_b64';
const USER_PROFILE_KEY = 'rugrush_user_profile';
const DEBUG_SGT_KEY = 'rugrush_debug_sgt';
const PRACTICE_BLITZ_KEY = 'rugrush_practice_blitz';

export const IS_DEV_BUILD =
  typeof __DEV__ !== 'undefined' ? __DEV__ : process.env.NODE_ENV !== 'production';

/** How long the wallet app may take to approve before the sign-in attempt is abandoned. */
export const WALLET_APPROVAL_TIMEOUT_MS = 90_000;

/**
 * Where a sign-in attempt currently is, so the UI can say what it is waiting for:
 *  - nonce:  asking the RugRush server for a sign-in challenge
 *  - wallet: waiting for the player to approve in their wallet app
 *  - verify: the server is checking the signature
 */
export type ConnectPhase = 'idle' | 'nonce' | 'wallet' | 'verify';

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
  connectPhase: ConnectPhase;
  isTogglingSgt: boolean;
  isUpdatingProfile: boolean;
  hasSeekerSgt: boolean;
  debugSgtEnabled: boolean;
  /** Dev-only: allows playing full 60s Blitz rounds locally with 0 SOL and no wallet signing. */
  practiceBlitzEnabled: boolean;
  error: string | null;
  /** Devnet SOL balance of the connected wallet in lamports; null until first loaded. */
  solBalanceLamports: number | null;
  isRefreshingBalance: boolean;
  connectAndSignIn: () => Promise<UserProfile | null>;
  /** Stops waiting on a sign-in attempt that is stuck in the wallet. */
  cancelConnect: () => void;
  toggleDebugSgt: (enabled: boolean) => Promise<void>;
  togglePracticeBlitz: (enabled: boolean) => Promise<void>;
  refreshBalance: () => Promise<number | null>;
  /** Opens the official Solana faucet in the browser (the RPC airdrop method is closed). */
  openFaucet: () => Promise<void>;
  signLeaderboardSubmission: (
    sessionId: string,
  ) => Promise<SignedLeaderboardPayload>;
  refreshProfile: (profile: UserProfile) => Promise<void>;
  updateCaptainName: (captainName: string | null) => Promise<UserProfile | null>;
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
  const [practiceBlitzEnabled, setPracticeBlitzEnabled] = useState<boolean>(false);
  const [isRestoring, setIsRestoring] = useState<boolean>(true);
  const [connectPhase, setConnectPhase] = useState<ConnectPhase>('idle');
  const [isTogglingSgt, setIsTogglingSgt] = useState<boolean>(false);
  const [isUpdatingProfile, setIsUpdatingProfile] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);
  const [solBalanceLamports, setSolBalanceLamports] = useState<number | null>(null);
  const [isRefreshingBalance, setIsRefreshingBalance] = useState<boolean>(false);
  // Each sign-in attempt gets a number; a cancelled or superseded attempt's result is ignored.
  const connectAttemptRef = useRef(0);
  const walletAddress = user?.wallet_address ?? null;

  const resetSessionState = useCallback(async () => {
    setUser(null);
    setToken(null);
    setMwaAuthToken(null);
    setMwaAddressB64(null);
    setSolBalanceLamports(null);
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
        const [
          storedJwt,
          storedMwaToken,
          storedAddrB64,
          storedProfile,
          storedDebugSgt,
          storedPracticeBlitz,
        ] = await Promise.all([
          apiClient.getToken(),
          safeGetStore(MWA_AUTH_TOKEN_KEY),
          safeGetStore(MWA_ADDRESS_B64_KEY),
          safeGetStore(USER_PROFILE_KEY),
          safeGetStore(DEBUG_SGT_KEY),
          safeGetStore(PRACTICE_BLITZ_KEY),
        ]);

        if (!active) return;

        if (storedDebugSgt === '1') {
          setDebugSgtEnabled(true);
        }
        if (IS_DEV_BUILD && storedPracticeBlitz === '1') {
          setPracticeBlitzEnabled(true);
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
    const attempt = connectAttemptRef.current + 1;
    connectAttemptRef.current = attempt;
    const isCurrent = () => connectAttemptRef.current === attempt;

    setError(null);
    setConnectPhase('nonce');

    try {
      // 1. Fetch the challenge BEFORE opening the wallet. While the wallet app is in front this
      //    app is backgrounded and Android may stall its network calls, which used to leave the
      //    sign-in hanging forever on "awaiting wallet signature".
      const nonceResponse = await apiClient.getNonce();
      if (!isCurrent()) return null;

      const signInText = `Sign in to RugRush Arcade: ${nonceResponse.nonce}`;
      const messageBytes = new TextEncoder().encode(signInText);

      // 2. One wallet session that only authorizes and signs: no network inside it.
      setConnectPhase('wallet');
      const mwaResult = await withTimeout(
        transact(async (wallet) => {
          const authResult = await authorizeWallet(wallet, mwaAuthToken);
          const primaryAccount = authResult.accounts[0];
          if (!primaryAccount) {
            throw new Error('No wallet account returned by Mobile Wallet Adapter.');
          }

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

          return {
            walletAddress: mwaAddressToBase58(primaryAccount.address),
            accountAddressB64: primaryAccount.address,
            nextMwaAuthToken: authResult.auth_token,
            signatureBase58: bs58.encode(sigBytes),
          };
        }),
        WALLET_APPROVAL_TIMEOUT_MS,
        'The wallet did not answer in time. Open your wallet app, then try connecting again.',
      );
      if (!isCurrent()) return null;

      // 3. Exchange the signature for a session
      setConnectPhase('verify');
      const verifyRes = await apiClient.verifyAuth({
        wallet_address: mwaResult.walletAddress,
        signature: mwaResult.signatureBase58,
        nonce: nonceResponse.nonce,
        debug_sgt: debugSgtEnabled || undefined,
      });
      if (!isCurrent()) return null;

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
      if (isCurrent()) {
        setError(describeError(err, 'Could not sign in with your wallet. Try again.'));
      }
      return null;
    } finally {
      if (isCurrent()) {
        setConnectPhase('idle');
      }
    }
  }, [debugSgtEnabled, mwaAuthToken]);

  const cancelConnect = useCallback(() => {
    // The wallet session itself cannot be aborted from here; we stop waiting for it and ignore
    // whatever it eventually returns.
    connectAttemptRef.current += 1;
    setConnectPhase('idle');
    setError(null);
  }, []);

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
        setError(describeError(err, 'Could not update the Seeker debug override.'));
      } finally {
        setIsTogglingSgt(false);
      }
    },
    [debugSgtEnabled, token],
  );

  const togglePracticeBlitz = useCallback(async (enabled: boolean) => {
    const next = IS_DEV_BUILD ? enabled : false;
    setPracticeBlitzEnabled(next);
    await safeSetStore(PRACTICE_BLITZ_KEY, next ? '1' : '0');
  }, []);

  const refreshBalance = useCallback(async (): Promise<number | null> => {
    if (!walletAddress) {
      setSolBalanceLamports(null);
      return null;
    }
    setIsRefreshingBalance(true);
    try {
      const lamports = await getSolBalanceLamports(walletAddress);
      setSolBalanceLamports(lamports);
      return lamports;
    } catch (err) {
      // Keep the last known balance; a failed refresh must never block play
      console.warn('[RugRush] balance refresh failed:', err);
      return null;
    } finally {
      setIsRefreshingBalance(false);
    }
  }, [walletAddress]);

  // Load the balance whenever a wallet becomes connected (state is only set after the await)
  useEffect(() => {
    if (!walletAddress) return;
    let active = true;
    getSolBalanceLamports(walletAddress)
      .then((lamports) => {
        if (active) setSolBalanceLamports(lamports);
      })
      .catch(() => {
        // Shown as "—" until a later refresh succeeds
      });
    return () => {
      active = false;
    };
  }, [walletAddress]);

  const openFaucet = useCallback(async () => {
    try {
      await Linking.openURL(FAUCET_URL);
    } catch {
      setError(`Could not open the browser. Visit ${FAUCET_URL} to get Devnet SOL.`);
    }
  }, []);

  const signLeaderboardSubmission = useCallback(
    async (sessionId: string): Promise<SignedLeaderboardPayload> => {
      if (!walletAddress) {
        throw new Error('Connect your wallet before submitting to the leaderboard.');
      }
      if (!sessionId) {
        throw new Error('No guest rounds to submit.');
      }

      const message = `RugRush Leaderboard Submit: ${walletAddress}:${sessionId}`;
      const messageBytes = new TextEncoder().encode(message);

      const signatureBase58 = await withTimeout(
        transact(async (wallet) => {
          const authResult = await authorizeWallet(wallet, mwaAuthToken);
          const primaryAccount = authResult.accounts[0];
          const signerAddress = primaryAccount?.address ?? mwaAddressB64;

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
        }),
        WALLET_APPROVAL_TIMEOUT_MS,
        'The wallet did not answer in time. Nothing was submitted — try again.',
      );

      return { message, signature: signatureBase58 };
    },
    [mwaAddressB64, mwaAuthToken, walletAddress],
  );

  const refreshProfile = useCallback(async (profile: UserProfile) => {
    setUser(profile);
    await safeSetStore(USER_PROFILE_KEY, JSON.stringify(profile));
  }, []);

  const updateCaptainName = useCallback(
    async (captainName: string | null): Promise<UserProfile | null> => {
      if (!token) return null;
      setIsUpdatingProfile(true);
      setError(null);
      try {
        const res = await apiClient.updateProfile(captainName);
        setUser(res.user);
        await safeSetStore(USER_PROFILE_KEY, JSON.stringify(res.user));
        return res.user;
      } catch (err) {
        setError(describeError(err, 'Could not save your Captain name. Try again.'));
        return null;
      } finally {
        setIsUpdatingProfile(false);
      }
    },
    [token],
  );

  const signOut = useCallback(async () => {
    setError(null);
    connectAttemptRef.current += 1;
    setConnectPhase('idle');
    await resetSessionState();
  }, [resetSessionState]);

  const clearError = useCallback(() => setError(null), []);

  const hasSeekerSgt = Boolean(user?.has_seeker_sgt === 1 || debugSgtEnabled);

  const isConnecting = connectPhase !== 'idle';

  return useMemo(
    () => ({
      user,
      token,
      walletAddress,
      mwaAuthToken,
      isConnected: Boolean(user && token),
      isRestoring,
      isConnecting,
      connectPhase,
      isTogglingSgt,
      isUpdatingProfile,
      hasSeekerSgt,
      debugSgtEnabled,
      practiceBlitzEnabled: IS_DEV_BUILD && practiceBlitzEnabled,
      error,
      solBalanceLamports,
      isRefreshingBalance,
      connectAndSignIn,
      cancelConnect,
      toggleDebugSgt,
      togglePracticeBlitz,
      refreshBalance,
      openFaucet,
      signLeaderboardSubmission,
      refreshProfile,
      updateCaptainName,
      signOut,
      clearError,
    }),
    [
      cancelConnect,
      clearError,
      connectAndSignIn,
      connectPhase,
      debugSgtEnabled,
      error,
      hasSeekerSgt,
      isConnecting,
      isRefreshingBalance,
      isRestoring,
      isTogglingSgt,
      isUpdatingProfile,
      mwaAuthToken,
      openFaucet,
      practiceBlitzEnabled,
      refreshBalance,
      refreshProfile,
      signLeaderboardSubmission,
      signOut,
      solBalanceLamports,
      toggleDebugSgt,
      togglePracticeBlitz,
      token,
      updateCaptainName,
      user,
      walletAddress,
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
