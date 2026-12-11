import { describe, expect, it, vi } from 'vitest';
import {
  openSolscanUrl,
  solscanAccountUrl,
  solscanClusterFromRpc,
  solscanTxUrl,
} from '../src/services/solscan';

vi.mock('react-native', () => ({
  Linking: { openURL: vi.fn(async () => true) },
}));

const VALID_SIG =
  '5j7s6NiJS3JAkvgkoc18WVAsiSaci2pxB2A6ueCJP4tprA2TFg9wSyTLeYouxPBJEMzJinENTkpA52YStRW5Dia7';
const VALID_ADDRESS = 'So11111111111111111111111111111111111111112';

describe('solscan', () => {
  it('detects the Solscan cluster from the RPC URL', () => {
    expect(solscanClusterFromRpc('https://api.devnet.solana.com')).toBe('devnet');
    expect(solscanClusterFromRpc('https://api.testnet.solana.com')).toBe('testnet');
    expect(solscanClusterFromRpc('https://api.mainnet-beta.solana.com')).toBeNull();
    expect(solscanClusterFromRpc('https://custom.rpc.local')).toBe('devnet');
  });

  it('builds validated Solscan transaction URLs', () => {
    expect(solscanTxUrl(VALID_SIG, 'devnet')).toBe(
      `https://solscan.io/tx/${VALID_SIG}?cluster=devnet`,
    );
    expect(solscanTxUrl(VALID_SIG, null)).toBe(`https://solscan.io/tx/${VALID_SIG}`);
    expect(solscanTxUrl(`  ${VALID_SIG}  `, 'testnet')).toBe(
      `https://solscan.io/tx/${VALID_SIG}?cluster=testnet`,
    );

    // Rejects invalid, too-short, or non-base58 values
    expect(solscanTxUrl(null)).toBeNull();
    expect(solscanTxUrl('')).toBeNull();
    expect(solscanTxUrl('not-a-sig')).toBeNull();
    expect(solscanTxUrl(`${VALID_SIG}/../evil`)).toBeNull();
    expect(solscanTxUrl('0OIl'.repeat(22))).toBeNull();
  });

  it('builds validated Solscan account URLs', () => {
    expect(solscanAccountUrl(VALID_ADDRESS, 'devnet')).toBe(
      `https://solscan.io/account/${VALID_ADDRESS}?cluster=devnet`,
    );
    expect(solscanAccountUrl(VALID_ADDRESS, null)).toBe(
      `https://solscan.io/account/${VALID_ADDRESS}`,
    );

    expect(solscanAccountUrl(null)).toBeNull();
    expect(solscanAccountUrl('short')).toBeNull();
    expect(solscanAccountUrl(`${VALID_ADDRESS}?foo=bar`)).toBeNull();
  });

  it('opens Solscan URLs safely and ignores empty or failed opens', async () => {
    const openUrl = vi.fn(async () => true);
    const url = solscanTxUrl(VALID_SIG, 'devnet');

    await openSolscanUrl(url, openUrl);
    expect(openUrl).toHaveBeenCalledWith(url);

    openUrl.mockClear();
    await openSolscanUrl(null, openUrl);
    expect(openUrl).not.toHaveBeenCalled();

    await expect(
      openSolscanUrl(url, () => Promise.reject(new Error('no browser'))),
    ).resolves.toBeUndefined();
  });
});
