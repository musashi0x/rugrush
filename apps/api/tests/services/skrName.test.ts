import { beforeEach, describe, expect, it, vi } from 'vitest';
import { lookupSkrName, normalizeSkrName } from '../../src/services/skrName';
import { createTestEnv, createTestWallet } from '../helpers/testEnv';

const skr = vi.hoisted(() => ({ getPrimarySkrDomain: vi.fn() }));
vi.mock('@solana-mobile/skr-domain', () => skr);

const MAINNET = 'https://mainnet.example-rpc.test';

describe('normalizeSkrName', () => {
  it.each([
    ['Alice.skr', 'alice.skr'],
    ['a-1.skr', 'a-1.skr'],
    ['  captain.skr ', 'captain.skr'],
  ])('normalizes %s', (raw, expected) => {
    expect(normalizeSkrName(raw)).toBe(expected);
  });

  it.each([
    'alice',
    'alice.sol',
    'a b.skr',
    '<img>.skr',
    'a.b.skr',
    `${'x'.repeat(41)}.skr`,
    '.skr',
    '',
    null,
    undefined,
    42,
    { name: 'alice.skr' },
  ])('drops %s', (raw) => {
    expect(normalizeSkrName(raw)).toBeNull();
  });
});

describe('lookupSkrName', () => {
  beforeEach(() => {
    skr.getPrimarySkrDomain.mockReset();
  });

  it('returns undefined without calling the RPC when SGT_RPC_URL is unset', async () => {
    const { env } = createTestEnv();

    expect(await lookupSkrName(env, createTestWallet().publicKeyBase58)).toBeUndefined();
    expect(skr.getPrimarySkrDomain).not.toHaveBeenCalled();
  });

  it('returns the primary .skr name of the wallet', async () => {
    const { env } = createTestEnv({ SGT_RPC_URL: MAINNET });
    const wallet = createTestWallet().publicKeyBase58;
    skr.getPrimarySkrDomain.mockResolvedValue('Captain.skr');

    expect(await lookupSkrName(env, wallet)).toBe('captain.skr');
    expect(skr.getPrimarySkrDomain.mock.calls[0][1]).toBe(wallet);
  });

  it('returns undefined when the lookup throws', async () => {
    const { env, kv } = createTestEnv({ SGT_RPC_URL: MAINNET });
    const wallet = createTestWallet().publicKeyBase58;
    skr.getPrimarySkrDomain.mockRejectedValue(new Error('503'));

    expect(await lookupSkrName(env, wallet)).toBeUndefined();
    expect(await kv.get(`skr:${wallet}`)).toBeNull();
  });

  it('returns undefined when the lookup takes longer than its budget', async () => {
    const { env } = createTestEnv({ SGT_RPC_URL: MAINNET });
    skr.getPrimarySkrDomain.mockImplementation(
      () => new Promise((resolve) => setTimeout(() => resolve('late.skr'), 200))
    );

    expect(
      await lookupSkrName(env, createTestWallet().publicKeyBase58, { timeoutMs: 20 })
    ).toBeUndefined();
  });

  it('returns null and caches "" when the wallet has no name', async () => {
    const { env, kv } = createTestEnv({ SGT_RPC_URL: MAINNET });
    const wallet = createTestWallet().publicKeyBase58;
    skr.getPrimarySkrDomain.mockResolvedValue(null);

    expect(await lookupSkrName(env, wallet)).toBeNull();
    expect(await kv.get(`skr:${wallet}`)).toBe('');

    expect(await lookupSkrName(env, wallet)).toBeNull();
    expect(skr.getPrimarySkrDomain).toHaveBeenCalledTimes(1);
  });

  it('returns the cached name on the second call', async () => {
    const { env } = createTestEnv({ SGT_RPC_URL: MAINNET });
    const wallet = createTestWallet().publicKeyBase58;
    skr.getPrimarySkrDomain.mockResolvedValue('captain.skr');

    await lookupSkrName(env, wallet);

    expect(await lookupSkrName(env, wallet)).toBe('captain.skr');
    expect(skr.getPrimarySkrDomain).toHaveBeenCalledTimes(1);
  });

  it('treats a name that is not a plain .skr label as no name', async () => {
    const { env } = createTestEnv({ SGT_RPC_URL: MAINNET });
    skr.getPrimarySkrDomain.mockResolvedValue('<script>.skr');

    expect(await lookupSkrName(env, createTestWallet().publicKeyBase58)).toBeNull();
  });
});
