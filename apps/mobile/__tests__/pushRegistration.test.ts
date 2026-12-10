import { describe, expect, it, vi } from 'vitest';
import {
  ANDROID_CHANNEL_ID,
  registerPushToken,
  type PushRegistrationDeps,
} from '../src/services/pushRegistration';

function deps(overrides: Partial<PushRegistrationDeps> = {}) {
  const calls: string[] = [];
  const base: PushRegistrationDeps = {
    platform: 'android',
    androidHighImportance: 4,
    setNotificationChannelAsync: vi.fn(async (id: string) => {
      calls.push(`channel:${id}`);
      return null;
    }),
    getPermissionsAsync: vi.fn(async () => {
      calls.push('getPermissions');
      return { status: 'undetermined' };
    }),
    requestPermissionsAsync: vi.fn(async () => {
      calls.push('requestPermissions');
      return { status: 'granted' };
    }),
    getExpoPushTokenAsync: vi.fn(async () => {
      calls.push('getToken');
      return { data: 'ExponentPushToken[abc]' };
    }),
    register: vi.fn(async (token: string) => {
      calls.push(`register:${token}`);
    }),
    warn: vi.fn(),
  };
  return { d: { ...base, ...overrides }, calls };
}

describe('registerPushToken', () => {
  it('creates the Android channel before asking for permission (Android 13+ shows no prompt otherwise)', async () => {
    const { d, calls } = deps();
    await registerPushToken(d);
    expect(calls.indexOf(`channel:${ANDROID_CHANNEL_ID}`)).toBeGreaterThanOrEqual(0);
    expect(calls.indexOf(`channel:${ANDROID_CHANNEL_ID}`)).toBeLessThan(
      calls.indexOf('requestPermissions'),
    );
    expect(d.setNotificationChannelAsync).toHaveBeenCalledWith(
      ANDROID_CHANNEL_ID,
      expect.objectContaining({ importance: 4 }),
    );
  });

  it("plays the phone's own notification sound (a `sound` there names a bundled file)", async () => {
    const { d } = deps();
    await registerPushToken(d);
    const channel = vi.mocked(d.setNotificationChannelAsync).mock.calls[0][1];
    expect(channel).not.toHaveProperty('sound');
  });

  it('sends the Expo push token to the server once permission is granted', async () => {
    const { d, calls } = deps();
    await expect(registerPushToken(d)).resolves.toBe('ExponentPushToken[abc]');
    expect(calls.at(-1)).toBe('register:ExponentPushToken[abc]');
  });

  it('does not ask again when permission was already granted', async () => {
    const { d } = deps({ getPermissionsAsync: vi.fn(async () => ({ status: 'granted' })) });
    await registerPushToken(d);
    expect(d.requestPermissionsAsync).not.toHaveBeenCalled();
    expect(d.register).toHaveBeenCalledWith('ExponentPushToken[abc]');
  });

  it('stops without a token when the player says no', async () => {
    const { d } = deps({ requestPermissionsAsync: vi.fn(async () => ({ status: 'denied' })) });
    await expect(registerPushToken(d)).resolves.toBeNull();
    expect(d.getExpoPushTokenAsync).not.toHaveBeenCalled();
    expect(d.register).not.toHaveBeenCalled();
  });

  it('creates no channel on iOS', async () => {
    const { d } = deps({ platform: 'ios' });
    await registerPushToken(d);
    expect(d.setNotificationChannelAsync).not.toHaveBeenCalled();
  });

  it('never throws (a missing Firebase config or project id must not block sign-in)', async () => {
    const { d } = deps({
      getExpoPushTokenAsync: vi.fn(async () => {
        throw new Error('No "projectId" found');
      }),
    });
    await expect(registerPushToken(d)).resolves.toBeNull();
    expect(d.register).not.toHaveBeenCalled();
    expect(d.warn).toHaveBeenCalled();
  });
});
