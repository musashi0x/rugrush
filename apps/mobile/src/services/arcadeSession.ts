import * as SecureStore from 'expo-secure-store';

/**
 * A guest's Arcade session: the id the server groups their rounds under, and the rounds played
 * in it that have not been credited to a wallet yet. Persisted so a guest who connects a wallet
 * later (even after restarting the app) can still claim them.
 */
export interface ArcadeGuestSession {
  sessionId: string;
  roundIds: string[];
}

const ARCADE_SESSION_KEY = 'rugrush_arcade_guest_session';

export async function loadArcadeSession(): Promise<ArcadeGuestSession | null> {
  try {
    const raw = await SecureStore.getItemAsync(ARCADE_SESSION_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<ArcadeGuestSession>;
    if (typeof parsed.sessionId !== 'string' || !parsed.sessionId) return null;
    return {
      sessionId: parsed.sessionId,
      roundIds: Array.isArray(parsed.roundIds)
        ? parsed.roundIds.filter((id): id is string => typeof id === 'string')
        : [],
    };
  } catch {
    return null;
  }
}

export async function saveArcadeSession(session: ArcadeGuestSession): Promise<void> {
  try {
    await SecureStore.setItemAsync(ARCADE_SESSION_KEY, JSON.stringify(session));
  } catch (err) {
    console.warn('[RugRush] could not persist Arcade session:', err);
  }
}

export async function clearArcadeSession(): Promise<void> {
  try {
    await SecureStore.deleteItemAsync(ARCADE_SESSION_KEY);
  } catch {
    // Nothing stored
  }
}
