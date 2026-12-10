import { beforeEach, describe, expect, it, vi } from 'vitest';
import { isSeekerDevice } from '../src/utils/device';
import { playerLabel, truncateAddress } from '../src/utils/format';

const platform = vi.hoisted(() => ({
  OS: 'android' as string,
  constants: { Model: 'Seeker' } as Record<string, unknown>,
}));

vi.mock('react-native', () => ({ Platform: platform }));

const ADDRESS = 'So11111111111111111111111111111111111111112';

describe('isSeekerDevice', () => {
  beforeEach(() => {
    platform.OS = 'android';
    platform.constants = { Model: 'Seeker' };
  });

  it('is true on a Solana Seeker', () => {
    expect(isSeekerDevice()).toBe(true);
  });

  it('is false on another Android phone', () => {
    platform.constants = { Model: 'Pixel 9' };
    expect(isSeekerDevice()).toBe(false);
  });

  it('is false on iOS, whatever the model says', () => {
    platform.OS = 'ios';
    expect(isSeekerDevice()).toBe(false);
  });

  it('is false when the platform reports no model', () => {
    platform.constants = {};
    expect(isSeekerDevice()).toBe(false);
  });
});

describe('truncateAddress', () => {
  it('keeps the head and tail of a long address', () => {
    expect(truncateAddress(ADDRESS)).toBe('So1111...1112');
    expect(truncateAddress(ADDRESS, 5, 4)).toBe('So111...1112');
    expect(truncateAddress(ADDRESS, 6, 6)).toBe('So1111...111112');
  });

  it('returns a short value unchanged', () => {
    expect(truncateAddress('abc')).toBe('abc');
  });
});

describe('playerLabel', () => {
  it('shows the .skr name when the player has one', () => {
    expect(playerLabel({ wallet_address: ADDRESS, skr_name: 'captain.skr' })).toBe('captain.skr');
  });

  it('shows the short address when the name is null', () => {
    expect(playerLabel({ wallet_address: ADDRESS, skr_name: null })).toBe('So111...1112');
  });

  it('shows the short address when an older server sends no name field', () => {
    expect(playerLabel({ wallet_address: ADDRESS })).toBe('So111...1112');
  });
});
