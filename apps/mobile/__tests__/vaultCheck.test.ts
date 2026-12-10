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

describe('assertVaultReady for a ticket purchase', () => {
  const TICKET = 2_500_000;

  it('lets the purchase through when the server sells tickets at the price this build pays', async () => {
    await expect(
      assertVaultReady(status({ ticket_lamports: TICKET }), VAULT, { ticketLamports: TICKET }),
    ).resolves.toBeUndefined();
  });

  it('stops the purchase when the server does not sell tickets yet', async () => {
    const attempt = assertVaultReady(status(), VAULT, { ticketLamports: TICKET });
    await expect(attempt).rejects.toBeInstanceOf(VaultUnavailableError);
    await expect(attempt).rejects.toThrow(/not ready for tickets/i);
    await expect(attempt).rejects.toThrow(/nothing was sent/i);
  });

  it('stops the purchase when the server charges a different price', async () => {
    await expect(
      assertVaultReady(status({ ticket_lamports: 5_000_000 }), VAULT, { ticketLamports: TICKET }),
    ).rejects.toThrow(/not ready for tickets/i);
  });

  it('still checks the vault first', async () => {
    await expect(
      assertVaultReady(status({ ticket_lamports: TICKET, payouts_ready: false }), VAULT, {
        ticketLamports: TICKET,
      }),
    ).rejects.toThrow(/paused/i);
  });
});

describe('apiClient ticket calls', () => {
  function client(body: unknown, status = 200) {
    const fetchMock = vi.fn(
      async (_url: string, _init?: RequestInit) =>
        new Response(JSON.stringify(body), {
          status,
          headers: { 'Content-Type': 'application/json' },
        }),
    );
    const api = createApiClient({ baseUrl: 'https://api.test', fetchImpl: fetchMock as never });
    return { api, fetchMock };
  }
  const sent = (fetchMock: ReturnType<typeof vi.fn>) => {
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    return { url, method: init.method, body: init.body ? JSON.parse(String(init.body)) : undefined };
  };

  it('places a bet with a ticket: a client id and no transaction signature', async () => {
    const { api, fetchMock } = client({ bet_id: 'b1', tickets_left: 4 }, 201);
    const res = await api.placeBlitzTicketBet({
      token_address: 'Tok',
      token_symbol: 'BONK',
      direction: 'PUMP',
      client_bet_id: '8c1f3c1e-0000-4000-8000-000000000001',
      duration_seconds: 15,
      recover_only: true,
    });
    expect(res.tickets_left).toBe(4);
    const call = sent(fetchMock);
    expect(call.url).toBe('https://api.test/api/blitz/bet');
    expect(call.method).toBe('POST');
    expect(call.body).toEqual({
      token_address: 'Tok',
      token_symbol: 'BONK',
      direction: 'PUMP',
      client_bet_id: '8c1f3c1e-0000-4000-8000-000000000001',
      duration_seconds: 15,
      recover_only: true,
    });
    expect(call.body).not.toHaveProperty('bet_tx_sig');
  });

  it('reads the balance, credits a purchase and cashes out', async () => {
    const balance = client({ tickets: 3, pending_refund: null });
    expect(await balance.api.getBlitzTickets()).toEqual({ tickets: 3, pending_refund: null });
    expect(sent(balance.fetchMock)).toMatchObject({
      url: 'https://api.test/api/blitz/tickets',
      method: 'GET',
    });

    const bought = client({ tickets: 23, credited: 20 });
    expect(await bought.api.purchaseBlitzTickets('Sig1')).toEqual({ tickets: 23, credited: 20 });
    expect(sent(bought.fetchMock)).toEqual({
      url: 'https://api.test/api/blitz/tickets/purchase',
      method: 'POST',
      body: { tx_sig: 'Sig1' },
    });

    const refund = client({
      refund_id: 'r1',
      tickets: 23,
      lamports: 57_500_000,
      payout_tx_sig: 'P1',
      payout_state: 'SENT',
    });
    expect((await refund.api.refundBlitzTickets()).lamports).toBe(57_500_000);
    expect(sent(refund.fetchMock)).toMatchObject({
      url: 'https://api.test/api/blitz/tickets/refund',
      method: 'POST',
    });
  });
});

