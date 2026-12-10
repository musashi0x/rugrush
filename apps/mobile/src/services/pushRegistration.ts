/**
 * Asks for permission to notify and hands the device's Expo push token to the server, which uses
 * it to tell the player how a Blitz round ended. Best effort: it never throws, so a build without
 * Firebase config or an Expo project id still signs in.
 */

/** The channel every RugRush notification goes through on Android (Expo's push default). */
export const ANDROID_CHANNEL_ID = 'default';

export interface PushRegistrationDeps {
  /** `Platform.OS` */
  platform: string;
  /** `Notifications.AndroidImportance.HIGH`: results pop up rather than arrive silently */
  androidHighImportance: number;
  setNotificationChannelAsync: (
    id: string,
    channel: {
      name: string;
      importance: number;
      vibrationPattern: number[];
      lightColor: string;
    },
  ) => Promise<unknown>;
  getPermissionsAsync: () => Promise<{ status: string }>;
  requestPermissionsAsync: () => Promise<{ status: string }>;
  getExpoPushTokenAsync: () => Promise<{ data: string }>;
  /** Saves the token on the server for the signed-in wallet */
  register: (token: string) => Promise<unknown>;
  warn?: (...args: unknown[]) => void;
}

export async function registerPushToken(deps: PushRegistrationDeps): Promise<string | null> {
  try {
    // Android 13+ only shows the permission prompt once the app has a channel to post to
    if (deps.platform === 'android') {
      await deps.setNotificationChannelAsync(ANDROID_CHANNEL_ID, {
        name: 'Blitz results & alerts',
        // No `sound`: on Android it names a bundled file; left out, the phone's own sound plays
        importance: deps.androidHighImportance,
        vibrationPattern: [0, 180, 120, 180],
        lightColor: '#FFB800',
      });
    }

    let { status } = await deps.getPermissionsAsync();
    if (status !== 'granted') {
      ({ status } = await deps.requestPermissionsAsync());
    }
    if (status !== 'granted') return null;

    const { data } = await deps.getExpoPushTokenAsync();
    if (!data) return null;
    await deps.register(data);
    return data;
  } catch (err) {
    deps.warn?.('[RugRush] Push token registration skipped:', err);
    return null;
  }
}
