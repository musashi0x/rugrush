import * as SecureStore from 'expo-secure-store';

// Bump the suffix to show a rewritten onboarding to players who saw the old one
const ONBOARDING_SEEN_KEY = 'rugrush_onboarding_seen_v1';

/**
 * Whether this device has been through the onboarding. A store that cannot be read counts as
 * seen: a player must never be held at the door by a walkthrough they cannot dismiss for good.
 */
export async function loadOnboardingSeen(): Promise<boolean> {
  try {
    return (await SecureStore.getItemAsync(ONBOARDING_SEEN_KEY)) !== null;
  } catch {
    return true;
  }
}

export async function markOnboardingSeen(): Promise<void> {
  try {
    await SecureStore.setItemAsync(ONBOARDING_SEEN_KEY, '1');
  } catch (err) {
    console.warn('[RugRush] could not remember the onboarding:', err);
  }
}
