import { describe, expect, it, vi } from 'vitest';
import { describeBetError } from '../src/hooks/useBlitzBet';
import { createApiClient } from '../src/services/apiClient';
import { VaultUnavailableError, assertVaultReady } from '../src/services/vaultCheck';
import type { BlitzVaultResponse } from '../src/types/api';

vi.mock('expo-secure-store', () => ({
  getItemAsync: vi.fn(async () => null),
  setItemAsync: vi.fn(async () => {}),
  deleteItemAsync: vi.fn(async () => {}),
}));

vi.mock('@solana-mobile/seeker-connect-react-native', () => ({
  SeekerConnect: {},
  SeekerConnectError: class SeekerConnectError extends Error {},
}));

vi.mock('@solana-mobile/mobile-wallet-adapter-protocol-web3js', () => ({
  transact: vi.fn(),
}));

const VAULT = 'Ewp11ko4SQN6YnULwiCoHWq4qZJK8fnnu5S2UYSFzsPD';
const OTHER_VAULT = 'EiGarMCXxsWa5SVxcskF2ULdw3LP7WDThWLxvUyeK3iV';

const status = (over: Partial<BlitzVaultResponse> = {}): (() => Promise<BlitzVaultResponse>) =>
  vi.fn(async () => ({ vault_public_key: VAULT, payouts_ready: true, issue: null, ...over }));

describe('assertVaultReady', () => {
  it('lets the wager through when the server can pay from the vault this build sends to', async () => {
    await expect(assertVaultReady(status(), VAULT)).resolves.toBeUndefined();
  });

  it('stops the wager when the server cannot sign payouts', async () => {
    const err = await assertVaultReady(
      status({ payouts_ready: false, issue: 'key_mismatch' }),
      VAULT,
    ).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(VaultUnavailableError);
    expect((err as Error).message).toMatch(/payouts are paused/i);
    expect((err as Error).message).toMatch(/Nothing was sent/);
  });

  it('stops the wager when this build sends to a different vault than the server pays from', async () => {
    const err = await assertVaultReady(status({ vault_public_key: OTHER_VAULT }), VAULT).catch(
      (e: unknown) => e,
    );
    expect(err).toBeInstanceOf(VaultUnavailableError);
    expect((err as Error).message).toMatch(/different prize vault/i);
    expect((err as Error).message).toMatch(/Nothing was sent/);
  });

  it('stops the wager when the server has no vault address', async () => {
    await expect(
      assertVaultReady(
        status({ vault_public_key: null, payouts_ready: false, issue: 'missing_public_key' }),
        VAULT,
      ),
    ).rejects.toBeInstanceOf(VaultUnavailableError);
  });

  it('stops the wager when the vault cannot be checked', async () => {
    const err = await assertVaultReady(
      vi.fn(async () => {
        throw new Error('Network request failed');
      }),
      VAULT,
    ).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(VaultUnavailableError);
    expect((err as Error).message).toMatch(/Nothing was sent/);
  });

  it('shows the player its own message', () => {
    const err = new VaultUnavailableError('Prize payouts are paused. Nothing was sent.');
    expect(describeBetError(err)).toBe('Prize payouts are paused. Nothing was sent.');
  });
});

describe('apiClient.getBlitzVault', () => {
  it('asks GET /api/blitz/vault', async () => {
    const fetchSpy = vi.fn(
      async () =>
        new Response(
          JSON.stringify({ vault_public_key: VAULT, payouts_ready: true, issue: null }),
          {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          },
        ),
    );
    const client = createApiClient({
      baseUrl: 'https://api.rugrush.test',
      fetchImpl: fetchSpy as unknown as typeof fetch,
    });

    await expect(client.getBlitzVault()).resolves.toEqual({
      vault_public_key: VAULT,
      payouts_ready: true,
      issue: null,
    });
    const [url, init] = fetchSpy.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('https://api.rugrush.test/api/blitz/vault');
    expect(init.method).toBe('GET');
  });
});
