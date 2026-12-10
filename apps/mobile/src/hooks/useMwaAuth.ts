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
import bs58 from 'bs58';
import * as Notifications from 'expo-notifications';
import { AndroidImportance } from 'expo-notifications';
import * as SecureStore from 'expo-secure-store';
import { Linking, Platform } from 'react-native';
import { apiClient } from '../services/apiClient';
import { FAUCET_URL, describeError, withTimeout } from '../services/errors';
import { getSolBalanceLamports } from '../services/solanaRpc';
import { registerPushToken } from '../services/pushRegistration';
import {
  getWalletTransport,
  pickWalletTransport,
  signInWithWallet,
  type WalletKind,
  type WalletSession,
} from '../services/wallet/transport';
import type { UserProfile } from '../types/api';

const MWA_AUTH_TOKEN_KEY = 'rugrush_mwa_auth_token';
const MWA_ADDRESS_B64_KEY = 'rugrush_mwa_address_b64';
const WALLET_KIND_KEY = 'rugrush_wallet_kind';
const USER_PROFILE_KEY = 'rugrush_user_profile';
const DEBUG_SGT_KEY = 'rugrush_debug_sgt';
const PRACTICE_BLITZ_KEY = 'rugrush_practice_blitz';

export const IS_DEV_BUILD =
  typeof __DEV__ !== 'undefined' ? __DEV__ : process.env.NODE_ENV !== 'production';

/** How long the wallet app may take to approve before the sign-in attempt is abandoned. */
export const WALLET_APPROVAL_TIMEOUT_MS = 90_000;
/** Sign-out never waits longer than this for the wallet to forget the authorization. */
const WALLET_REVOKE_TIMEOUT_MS = 10_000;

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
  /** The connected wallet as the wallet transports need it; null when signed out. */
  walletSession: WalletSession | null;
  /** How a new sign-in on this device reaches the wallet: Seeker Connect on a Seeker. */
  preferredWalletKind: WalletKind;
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
  /** Signs in through the device's preferred wallet; `via: 'mwa'` asks for another wallet on a Seeker. */
  connectAndSignIn: (via?: WalletKind) => Promise<UserProfile | null>;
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
  /** Stores the session a wallet visit returned (the wallet may have issued a new token). */
  rememberWalletSession: (session: WalletSession) => Promise<void>;
  updateCaptainName: (captainName: string | null) => Promise<UserProfile | null>;
  signOut: () => Promise<void>;
  isDeletingAccount: boolean;
  /**
   * Deletes everything the server stores about this wallet, then signs out.
   * Resolves false (with `error` set) when nothing was deleted.
   */
  deleteAccount: () => Promise<boolean>;
  clearError: () => void;
}

async function registerPushTokenBestEffort(): Promise<void> {
  await registerPushToken({
    platform: Platform.OS,
    androidHighImportance: AndroidImportance.HIGH,
    setNotificationChannelAsync: (id, channel) =>
      Notifications.setNotificationChannelAsync(id, channel),
    getPermissionsAsync: () => Notifications.getPermissionsAsync(),
    requestPermissionsAsync: () => Notifications.requestPermissionsAsync(),
    getExpoPushTokenAsync: () => Notifications.getExpoPushTokenAsync(),
    register: (token) => apiClient.registerPushToken(token),
    warn: console.warn,
  });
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
  const [walletKind, setWalletKind] = useState<WalletKind>('mwa');
  const [preferredWalletKind, setPreferredWalletKind] = useState<WalletKind>('mwa');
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
  const walletSession = useMemo<WalletSession | null>(
    () =>
      walletAddress
        ? {
            kind: walletKind,
            walletAddress,
            authToken: mwaAuthToken,
            accountAddressB64: mwaAddressB64,
          }
        : null,
    [mwaAddressB64, mwaAuthToken, walletAddress, walletKind],
  );

  const resetSessionState = useCallback(async () => {
    setUser(null);
    setToken(null);
    setMwaAuthToken(null);
    setMwaAddressB64(null);
    setWalletKind('mwa');
    setSolBalanceLamports(null);
    await Promise.all([
      apiClient.clearToken(),
      safeDeleteStore(MWA_AUTH_TOKEN_KEY),
      safeDeleteStore(MWA_ADDRESS_B64_KEY),
      safeDeleteStore(WALLET_KIND_KEY),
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
          storedWalletKind,
          storedPracticeBlitz,
        ] = await Promise.all([
          apiClient.getToken(),
          safeGetStore(MWA_AUTH_TOKEN_KEY),
          safeGetStore(MWA_ADDRESS_B64_KEY),
          safeGetStore(USER_PROFILE_KEY),
          safeGetStore(DEBUG_SGT_KEY),
          safeGetStore(WALLET_KIND_KEY),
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
          setWalletKind(storedWalletKind === 'seeker' ? 'seeker' : 'mwa');
          // Players who signed in before push was set up (or on another build) still get a token
          void registerPushTokenBestEffort();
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

    // Which button the connect screen shows; resolves to MWA whenever Seeker Connect is absent
    void pickWalletTransport().then((transport) => {
      if (active) setPreferredWalletKind(transport.kind);
    });

    const unsubscribe = apiClient.onUnauthorized(() => {
      if (!active) return;
      setUser(null);
      setToken(null);
      setMwaAuthToken(null);
      setMwaAddressB64(null);
      setWalletKind('mwa');
      void Promise.all([
        safeDeleteStore(MWA_AUTH_TOKEN_KEY),
        safeDeleteStore(MWA_ADDRESS_B64_KEY),
        safeDeleteStore(WALLET_KIND_KEY),
        safeDeleteStore(USER_PROFILE_KEY),
      ]);
      setError('Session expired. Please reconnect your Solana wallet.');
    });

    return () => {
      active = false;
      unsubscribe();
    };
  }, []);

  const rememberWalletSession = useCallback(async (session: WalletSession) => {
    setWalletKind(session.kind);
    setMwaAuthToken(session.authToken);
    setMwaAddressB64(session.accountAddressB64);
    await Promise.all([
      safeSetStore(WALLET_KIND_KEY, session.kind),
      session.authToken
        ? safeSetStore(MWA_AUTH_TOKEN_KEY, session.authToken)
        : safeDeleteStore(MWA_AUTH_TOKEN_KEY),
      session.accountAddressB64
        ? safeSetStore(MWA_ADDRESS_B64_KEY, session.accountAddressB64)
        : safeDeleteStore(MWA_ADDRESS_B64_KEY),
    ]);
  }, []);

  const connectAndSignIn = useCallback(async (via?: WalletKind): Promise<UserProfile | null> => {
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

      // 2. One wallet visit and no network inside it. The Sign-In With Solana payload rides
      //    along with the authorization, so a wallet that supports it asks the player once.
      //    On a Seeker this goes through Seeker Connect, elsewhere through MWA.
      setConnectPhase('wallet');
      const signedIn = await withTimeout(
        signInWithWallet(nonceResponse.sign_in_payload, null, via),
        WALLET_APPROVAL_TIMEOUT_MS,
        'The wallet did not answer in time. Open your wallet app, then try connecting again.',
      );
      if (!isCurrent()) return null;

      // 3. Exchange the signature for a session
      setConnectPhase('verify');
      const verifyRes = await apiClient.verifyAuth({
        wallet_address: signedIn.walletAddress,
        nonce: nonceResponse.nonce,
        signed_message: signedIn.signedMessageB64,
        signature: signedIn.signatureB64,
        debug_sgt: debugSgtEnabled || undefined,
      });
      if (!isCurrent()) return null;

      await Promise.all([
        apiClient.setToken(verifyRes.token),
        rememberWalletSession(signedIn),
        safeSetStore(USER_PROFILE_KEY, JSON.stringify(verifyRes.user)),
      ]);

      setToken(verifyRes.token);
      setUser(verifyRes.user);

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
  }, [debugSgtEnabled, rememberWalletSession]);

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
      if (!walletSession) {
        throw new Error('Connect your wallet before submitting to the leaderboard.');
      }
      if (!sessionId) {
        throw new Error('No guest rounds to submit.');
      }

      const message = `RugRush Leaderboard Submit: ${walletSession.walletAddress}:${sessionId}`;
      const messageBytes = new TextEncoder().encode(message);

      const signed = await withTimeout(
        getWalletTransport(walletSession.kind).signMessage(messageBytes, walletSession),
        WALLET_APPROVAL_TIMEOUT_MS,
        'The wallet did not answer in time. Nothing was submitted — try again.',
      );

      await rememberWalletSession(signed.session);
      return { message, signature: bs58.encode(signed.signature) };
    },
    [rememberWalletSession, walletSession],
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
    const sessionToEnd = walletSession;
    await resetSessionState();
    // Best effort: the player is already signed out here whatever the wallet answers.
    void withTimeout(
      getWalletTransport(sessionToEnd?.kind ?? 'mwa').signOut(sessionToEnd),
      WALLET_REVOKE_TIMEOUT_MS,
      'The wallet did not answer in time.',
    ).catch(() => undefined);
  }, [resetSessionState, walletSession]);

  const [isDeletingAccount, setIsDeletingAccount] = useState(false);
  const deleteAccount = useCallback(async (): Promise<boolean> => {
    setError(null);
    setIsDeletingAccount(true);
    try {
      await apiClient.deleteAccount();
    } catch (err) {
      setError(describeError(err, 'Could not delete your data. Nothing was removed. Try again.'));
      return false;
    } finally {
      setIsDeletingAccount(false);
    }
    await signOut();
    return true;
  }, [signOut]);

  const clearError = useCallback(() => setError(null), []);

  const hasSeekerSgt = Boolean(user?.has_seeker_sgt === 1 || debugSgtEnabled);

  const isConnecting = connectPhase !== 'idle';

  return useMemo(
    () => ({
      user,
      token,
      walletAddress,
      walletSession,
      preferredWalletKind,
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
      rememberWalletSession,
      updateCaptainName,
      signOut,
      isDeletingAccount,
      deleteAccount,
      clearError,
    }),
    [
      cancelConnect,
      clearError,
      connectAndSignIn,
      connectPhase,
      debugSgtEnabled,
      deleteAccount,
      error,
      hasSeekerSgt,
      isConnecting,
      isDeletingAccount,
      isRefreshingBalance,
      isRestoring,
      isTogglingSgt,
      isUpdatingProfile,
      openFaucet,
      preferredWalletKind,
      practiceBlitzEnabled,
      refreshBalance,
      refreshProfile,
      rememberWalletSession,
      signLeaderboardSubmission,
      signOut,
      solBalanceLamports,
      toggleDebugSgt,
      togglePracticeBlitz,
      token,
      updateCaptainName,
      user,
      walletAddress,
      walletSession,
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
