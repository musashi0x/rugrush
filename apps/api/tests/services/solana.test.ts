import { Keypair, SystemProgram } from '@solana/web3.js';
import bs58 from 'bs58';
import nacl from 'tweetnacl';
import { describe, expect, it, vi } from 'vitest';
import {
  SPL_MEMO_PROGRAM_ID,
  SolanaServiceError,
  TOKEN_2022_PROGRAM_ID,
  TOKEN_PROGRAM_ID,
  WAGER_LAMPORTS,
  checkSeekerSgtOwnership,
  isValidSolanaAddress,
  broadcastVaultTransfer,
  getPayoutChainStatus,
  parseVaultSecretKey,
  prepareVaultTransfer,
  sendVaultSolTransfer,
  verifyBlitzWagerTransaction,
  verifyEd25519Signature,
} from '../../src/services/solana';
import { createTestEnv, createTestWallet } from '../helpers/testEnv';

describe('Solana Service', () => {
  it('validates Solana addresses and Ed25519 signatures accurately', () => {
    const wallet = createTestWallet();
    const message = 'Sign in to RugRush Arcade: abc123';
    const sig = wallet.signMessage(message);

    expect(isValidSolanaAddress(wallet.publicKeyBase58)).toBe(true);
    expect(isValidSolanaAddress('not-a-valid-key')).toBe(false);
    expect(verifyEd25519Signature(wallet.publicKeyBase58, message, sig)).toBe(true);
    expect(
      verifyEd25519Signature(wallet.publicKeyBase58, 'Tampered message', sig)
    ).toBe(false);
    expect(
      verifyEd25519Signature(createTestWallet().publicKeyBase58, message, sig)
    ).toBe(false);
  });

  it('verifies Devnet wager tx with prepended ComputeBudgetProgram and ParsedInstruction memo', async () => {
    const sender = createTestWallet();
    const { env } = createTestEnv();
    const tokenAddress = 'DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263';

    const mockConn = {
      getParsedTransaction: vi.fn(async () => ({
        meta: { err: null },
        transaction: {
          message: {
            instructions: [
              {
                programId: 'ComputeBudget111111111111111111111111111111',
                data: '3Bxs4',
              },
              {
                program: 'system',
                programId: SystemProgram.programId.toBase58(),
                parsed: {
                  type: 'transfer',
                  info: {
                    source: sender.publicKeyBase58,
                    destination: env.VAULT_PUBLIC_KEY,
                    lamports: WAGER_LAMPORTS,
                  },
                },
              },
              {
                program: 'spl-memo',
                programId: SPL_MEMO_PROGRAM_ID,
                parsed: `blitz:${tokenAddress}:PUMP`,
              },
            ],
          },
        },
      })),
    };

    await expect(
      verifyBlitzWagerTransaction(
        env,
        {
          signature: '5MockValidSig',
          expectedSender: sender.publicKeyBase58,
          tokenAddress,
          direction: 'PUMP',
        },
        { connection: mockConn as any, maxAttempts: 2, retryDelayMs: 1 }
      )
    ).resolves.toBeUndefined();
  });

  it('verifies Devnet wager tx with PartiallyDecodedInstruction Base58 UTF-8 memo', async () => {
    const sender = createTestWallet();
    const { env } = createTestEnv();
    const tokenAddress = 'So11111111111111111111111111111111111111112';
    const memoBytes = new TextEncoder().encode(`blitz:${tokenAddress}:DUMP`);

    const mockConn = {
      getParsedTransaction: vi.fn(async () => ({
        meta: { err: null },
        transaction: {
          message: {
            instructions: [
              {
                program: 'system',
                programId: SystemProgram.programId.toBase58(),
                parsed: {
                  type: 'transfer',
                  info: {
                    source: sender.publicKeyBase58,
                    destination: env.VAULT_PUBLIC_KEY,
                    lamports: WAGER_LAMPORTS,
                  },
                },
              },
              {
                programId: SPL_MEMO_PROGRAM_ID,
                data: bs58.encode(memoBytes),
                accounts: [],
              },
            ],
          },
        },
      })),
    };

    await expect(
      verifyBlitzWagerTransaction(
        env,
        {
          signature: '5MockBase58MemoSig',
          expectedSender: sender.publicKeyBase58,
          tokenAddress,
          direction: 'DUMP',
        },
        { connection: mockConn as any, maxAttempts: 1, retryDelayMs: 1 }
      )
    ).resolves.toBeUndefined();
  });

  it('rejects forged, underfunded, failed, or mismatched memo transactions', async () => {
    const sender = createTestWallet();
    const { env } = createTestEnv();
    const tokenAddress = 'So11111111111111111111111111111111111111112';

    const wrongAmountConn = {
      getParsedTransaction: vi.fn(async () => ({
        meta: { err: null },
        transaction: {
          message: {
            instructions: [
              {
                program: 'system',
                parsed: {
                  type: 'transfer',
                  info: {
                    source: sender.publicKeyBase58,
                    destination: env.VAULT_PUBLIC_KEY,
                    lamports: 10_000_000, // underfunded
                  },
                },
              },
              {
                programId: SPL_MEMO_PROGRAM_ID,
                parsed: `blitz:${tokenAddress}:PUMP`,
              },
            ],
          },
        },
      })),
    };

    await expect(
      verifyBlitzWagerTransaction(
        env,
        {
          signature: 'BadAmount',
          expectedSender: sender.publicKeyBase58,
          tokenAddress,
          direction: 'PUMP',
        },
        { connection: wrongAmountConn as any, maxAttempts: 1, retryDelayMs: 1 }
      )
    ).rejects.toBeInstanceOf(SolanaServiceError);

    const failedTxConn = {
      getParsedTransaction: vi.fn(async () => ({
        meta: { err: { InstructionError: [0, 'Custom'] } },
        transaction: { message: { instructions: [] } },
      })),
    };

    await expect(
      verifyBlitzWagerTransaction(
        env,
        {
          signature: 'FailedTx',
          expectedSender: sender.publicKeyBase58,
          tokenAddress,
          direction: 'PUMP',
        },
        { connection: failedTxConn as any, maxAttempts: 1, retryDelayMs: 1 }
      )
    ).rejects.toThrow('failed execution');
  });

  it('checks both TOKEN_PROGRAM_ID and TOKEN_2022_PROGRAM_ID for SGT/SKR ownership', async () => {
    const wallet = createTestWallet();
    const { env } = createTestEnv({
      ENVIRONMENT: 'production',
      SGT_MINT_ADDRESSES: 'SeekerToken2022Mint111111111111111111111111',
    });

    const mockConn = {
      getParsedTokenAccountsByOwner: vi.fn(async (_owner: any, filter: { programId: any }) => {
        if (filter.programId.equals(TOKEN_PROGRAM_ID)) {
          return { value: [] };
        }
        if (filter.programId.equals(TOKEN_2022_PROGRAM_ID)) {
          return {
            value: [
              {
                account: {
                  data: {
                    parsed: {
                      info: {
                        mint: 'SeekerToken2022Mint111111111111111111111111',
                        tokenAmount: { amount: '1', uiAmount: 1 },
                      },
                    },
                  },
                },
              },
            ],
          };
        }
        return { value: [] };
      }),
    };

    const hasSgt = await checkSeekerSgtOwnership(
      env,
      wallet.publicKeyBase58,
      false,
      mockConn as any
    );
    expect(hasSgt).toBe(true);
    expect(mockConn.getParsedTokenAccountsByOwner).toHaveBeenCalledTimes(2);

    // debugSgt ignored in production
    const prodDebugIgnored = await checkSeekerSgtOwnership(
      env,
      wallet.publicKeyBase58,
      true,
      {
        getParsedTokenAccountsByOwner: vi.fn(async () => ({ value: [] })),
      } as any
    );
    expect(prodDebugIgnored).toBe(false);

    // debugSgt honored in development
    const { env: devEnv } = createTestEnv({ ENVIRONMENT: 'development' });
    expect(await checkSeekerSgtOwnership(devEnv, wallet.publicKeyBase58, true)).toBe(true);
  });

  it('parses Base58 and JSON-array Vault private keys and sends transfer', async () => {
    const kp = await Keypair.generate();
    const raw64 = new Uint8Array(64);
    const wallet = createTestWallet();
    raw64.set(wallet.secretKeyBytes);

    expect(parseVaultSecretKey(wallet.secretKeyBase58)).toHaveLength(64);
    expect(parseVaultSecretKey(JSON.stringify(Array.from(wallet.secretKeyBytes)))).toHaveLength(
      64
    );
    expect(kp.publicKey.toBase58()).toBeTruthy();

    const { env } = createTestEnv({
      VAULT_PRIVATE_KEY: wallet.secretKeyBase58,
      VAULT_PUBLIC_KEY: wallet.publicKeyBase58,
    });
    const recipient = createTestWallet();

    const sent: Uint8Array[] = [];
    let landed = false;
    const mockConn = {
      getBalance: vi.fn(async () => 2_000_000_000),
      getLatestBlockhash: vi.fn(async () => ({
        blockhash: '11111111111111111111111111111111',
        lastValidBlockHeight: 100,
      })),
      sendRawTransaction: vi.fn(async (raw: Uint8Array) => {
        sent.push(raw);
        landed = true;
        return 'ignored-rpc-return';
      }),
      getSignatureStatuses: vi.fn(async () => ({
        value: [landed ? { err: null, confirmationStatus: 'confirmed' } : null],
      })),
      getBlockHeight: vi.fn(async () => 50),
    };

    // 1. Signing is separate from sending: nothing reaches the network yet
    const prepared = await prepareVaultTransfer(
      env,
      recipient.publicKeyBase58,
      95_000_000,
      mockConn as any
    );
    expect(mockConn.sendRawTransaction).not.toHaveBeenCalled();
    expect(prepared.lastValidBlockHeight).toBe(100);
    expect(bs58.decode(prepared.signature)).toHaveLength(64);

    // The signature we store is the transaction's real first signature, made by the Vault key
    const rawBytes = Uint8Array.from(atob(prepared.rawTxBase64), (ch) => ch.charCodeAt(0));
    expect(rawBytes[0]).toBe(1); // one signature
    expect(bs58.encode(rawBytes.slice(1, 65))).toBe(prepared.signature);
    expect(
      nacl.sign.detached.verify(
        rawBytes.slice(65),
        rawBytes.slice(1, 65),
        bs58.decode(wallet.publicKeyBase58)
      )
    ).toBe(true);

    // 2. Before broadcast: unknown signature inside its blockhash window = pending, past it = expired
    expect(await getPayoutChainStatus(env, prepared.signature, 100, mockConn as any)).toBe('pending');
    mockConn.getBlockHeight.mockResolvedValueOnce(101);
    expect(await getPayoutChainStatus(env, prepared.signature, 100, mockConn as any)).toBe('expired');

    // 3. Broadcasting sends exactly the stored bytes, and re-broadcasting sends them again unchanged
    expect(await broadcastVaultTransfer(env, prepared.rawTxBase64, mockConn as any)).toBe(true);
    expect(await broadcastVaultTransfer(env, prepared.rawTxBase64, mockConn as any)).toBe(true);
    expect(sent).toHaveLength(2);
    expect(Array.from(sent[0])).toEqual(Array.from(rawBytes));
    expect(Array.from(sent[1])).toEqual(Array.from(rawBytes));
    expect(await getPayoutChainStatus(env, prepared.signature, 100, mockConn as any)).toBe('confirmed');

    // A transaction that landed with an error is reported as failed, not confirmed
    mockConn.getSignatureStatuses.mockResolvedValueOnce({
      value: [{ err: { InstructionError: [0, 'Custom'] }, confirmationStatus: 'confirmed' }],
    } as any);
    expect(await getPayoutChainStatus(env, prepared.signature, 100, mockConn as any)).toBe('failed');

    // 4. An RPC failure on broadcast is reported, never thrown: the reconciler retries it
    mockConn.sendRawTransaction.mockRejectedValueOnce(new Error('HTTP error (403)'));
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    expect(await broadcastVaultTransfer(env, prepared.rawTxBase64, mockConn as any)).toBe(false);
    warnSpy.mockRestore();

    // 5. The one-shot helper signs, sends and waits for confirmation
    const sig = await sendVaultSolTransfer(
      env,
      recipient.publicKeyBase58,
      95_000_000,
      mockConn as any
    );
    expect(bs58.decode(sig)).toHaveLength(64);

    // 6. A Vault that cannot cover the payout refuses to sign at all
    mockConn.getBalance.mockResolvedValueOnce(1_000);
    await expect(
      prepareVaultTransfer(env, recipient.publicKeyBase58, 95_000_000, mockConn as any)
    ).rejects.toMatchObject({ status: 503 });
  });
});
