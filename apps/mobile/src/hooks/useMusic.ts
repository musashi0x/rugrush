import { useEffect, useState, useSyncExternalStore } from 'react';
import { AppState } from 'react-native';

import { getSfxMutedSnapshot, loadSfxMuted, subscribeSfxMuted } from '../services/arcadeSfx';
import { updateMusic } from '../services/music';

/**
 * Background music for the whole app, owned by the app shell: the lobby tune everywhere, handed
 * over to the round tune while a Blitz call is live (see `useRoundMusic`). Silent while sound is
 * muted, and while the app is behind the wallet or the home screen.
 */
export function useAppMusic(): void {
  const sound = useSyncExternalStore(subscribeSfxMuted, getSfxMutedSnapshot, getSfxMutedSnapshot);
  const [appActive, setAppActive] = useState(() => AppState.currentState === 'active');

  useEffect(() => {
    if (getSfxMutedSnapshot() === 'unknown') void loadSfxMuted();
    const subscription = AppState.addEventListener('change', (state) => {
      setAppActive(state === 'active');
    });
    return () => subscription.remove();
  }, []);

  useEffect(() => {
    updateMusic({ onStage: true, appActive, sound });
  }, [appActive, sound]);

  useEffect(() => () => updateMusic({ onStage: false }), []);
}

/** Tells the music that a Blitz call is live; leaving the screen ends that. */
export function useRoundMusic(inRound: boolean): void {
  useEffect(() => {
    updateMusic({ inRound });
    return () => updateMusic({ inRound: false });
  }, [inRound]);
}

/** Tells the music that the sign-in screen is up; it has its own tune. */
export function useLoginMusic(): void {
  useEffect(() => {
    updateMusic({ onLogin: true });
    return () => updateMusic({ onLogin: false });
  }, []);
}
