import * as SecureStore from 'expo-secure-store';

/**
 * A guest's Arcade session: the id the server groups their practice rounds under, so the streak
 * carries from one chart to the next. Persisted so it survives a restart of the app.
 */
export interface ArcadeGuestSession {
  sessionId: string;
}

const ARCADE_SESSION_KEY = 'rugrush_arcade_guest_session';

export async function loadArcadeSession(): Promise<ArcadeGuestSession | null> {
  try {
    const raw = await SecureStore.getItemAsync(ARCADE_SESSION_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<ArcadeGuestSession>;
    if (typeof parsed.sessionId !== 'string' || !parsed.sessionId) return null;
    return { sessionId: parsed.sessionId };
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
