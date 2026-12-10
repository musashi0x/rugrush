import { beforeEach, describe, expect, it, vi } from 'vitest';
import { resolveSeekerPerk } from '../../src/services/seekerClaims';
import * as solanaService from '../../src/services/solana';
import type { SeekerPerk } from '../../src/services/solana';
import { createTestEnv, createTestWallet } from '../helpers/testEnv';

const MINT_A = 'SgtMintAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA';
const MINT_B = 'SgtMintBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBB';

function holds(...sgtMints: string[]): SeekerPerk {
  return { granted: true, source: 'sgt', sgtMints, checked: true };
}

async function claims(env: ReturnType<typeof createTestEnv>['env']) {
  const res = await env.DB.prepare('SELECT mint, wallet_address FROM sgt_claims ORDER BY mint').all<{
    mint: string;
    wallet_address: string;
  }>();
  return res.results;
}

describe('resolveSeekerPerk', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it('grants the perk to the first wallet that presents an SGT mint and remembers it', async () => {
    const { env } = createTestEnv();
    const first = createTestWallet().publicKeyBase58;
    vi.spyOn(solanaService, 'getSeekerPerk').mockResolvedValue(holds(MINT_A));

    expect(await resolveSeekerPerk(env, first)).toBe(true);
    expect(await claims(env)).toEqual([{ mint: MINT_A, wallet_address: first }]);
  });

  it('denies a second wallet presenting the same mint', async () => {
    const { env } = createTestEnv();
    const first = createTestWallet().publicKeyBase58;
    const second = createTestWallet().publicKeyBase58;
    vi.spyOn(solanaService, 'getSeekerPerk').mockResolvedValue(holds(MINT_A));

    await resolveSeekerPerk(env, first);

    expect(await resolveSeekerPerk(env, second)).toBe(false);
    expect(await claims(env)).toEqual([{ mint: MINT_A, wallet_address: first }]);
  });

  it('still grants the first wallet on its next sign-in', async () => {
    const { env } = createTestEnv();
    const first = createTestWallet().publicKeyBase58;
    vi.spyOn(solanaService, 'getSeekerPerk').mockResolvedValue(holds(MINT_A));

    await resolveSeekerPerk(env, first);

    expect(await resolveSeekerPerk(env, first)).toBe(true);
  });

  it('grants when any one of several mints is unclaimed or already its own', async () => {
    const { env } = createTestEnv();
    const first = createTestWallet().publicKeyBase58;
    const second = createTestWallet().publicKeyBase58;
    const spy = vi.spyOn(solanaService, 'getSeekerPerk');

    spy.mockResolvedValueOnce(holds(MINT_A));
    await resolveSeekerPerk(env, first);

    // The second wallet holds the mint the first one claimed, plus a fresh one
    spy.mockResolvedValueOnce(holds(MINT_A, MINT_B));
    expect(await resolveSeekerPerk(env, second)).toBe(true);
    expect(await claims(env)).toEqual([
      { mint: MINT_A, wallet_address: first },
      { mint: MINT_B, wallet_address: second },
    ]);
  });

  it('returns null when the chain could not be checked', async () => {
    const { env } = createTestEnv();
    vi.spyOn(solanaService, 'getSeekerPerk').mockResolvedValue({
      granted: false,
      source: null,
      sgtMints: [],
      checked: false,
    });

    expect(await resolveSeekerPerk(env, createTestWallet().publicKeyBase58)).toBeNull();
    expect(await claims(env)).toEqual([]);
  });

  it.each(['allowlist', 'debug'] as const)(
    'grants without recording a claim when the perk comes from %s',
    async (source) => {
      const { env } = createTestEnv();
      vi.spyOn(solanaService, 'getSeekerPerk').mockResolvedValue({
        granted: true,
        source,
        sgtMints: [],
        checked: true,
      });

      expect(await resolveSeekerPerk(env, createTestWallet().publicKeyBase58)).toBe(true);
      expect(await claims(env)).toEqual([]);
    }
  );

  it('denies a wallet that holds no Seeker token', async () => {
    const { env } = createTestEnv();
    vi.spyOn(solanaService, 'getSeekerPerk').mockResolvedValue({
      granted: false,
      source: null,
      sgtMints: [],
      checked: true,
    });

    expect(await resolveSeekerPerk(env, createTestWallet().publicKeyBase58)).toBe(false);
  });
});
