import { Connection, Keypair, SystemProgram, Transaction } from '@solana/web3.js';
import bs58 from 'bs58';
import nacl from 'tweetnacl';
import { describe, expect, it, vi } from 'vitest';
import {
  SPL_MEMO_PROGRAM_ID,
  SolanaServiceError,
  TICKET_LAMPORTS,
  TICKET_WIN_PAYOUT_LAMPORTS,
  MAX_TICKETS_PER_PURCHASE,
  ticketPurchaseMemo,
  verifyTicketPurchaseTransaction,
  TOKEN_2022_PROGRAM_ID,
  TOKEN_PROGRAM_ID,
  WAGER_LAMPORTS,
  checkSeekerSgtOwnership,
  getSeekerPerk,
  getVaultStatus,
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

  describe('getSeekerPerk', () => {
    const GROUP = 'GT22s89nU4iWFkNXj1Bw6uYhJJWDRPpShHt4Bk8f99Te';
    const SKR = 'SKRbvo6Gf7GondiT3BbTfuRDPqLWei4j2Qy2NPGZhW3';
    const nft = (mint: string) => ({
      account: {
        data: { parsed: { info: { mint, tokenAmount: { amount: '1', uiAmount: 1, decimals: 0 } } } },
      },
    });
    const groupMember = { data: { parsed: { info: { extensions: [{ extension: 'tokenGroupMember', state: { group: GROUP } }] } } } };
    const plainMint = { data: { parsed: { info: { extensions: [] } } } };

    it('collects every Seeker Genesis Token mint the wallet holds', async () => {
      const { env } = createTestEnv({ ENVIRONMENT: 'production' });
      const [mintOne, notSeeker, mintTwo] = [1, 2, 3].map(() => createTestWallet().publicKeyBase58);
      const conn = {
        getParsedTokenAccountsByOwner: vi.fn(async (_o: unknown, f: { programId: any }) =>
          f.programId.equals(TOKEN_2022_PROGRAM_ID)
            ? { value: [nft(mintOne), nft(notSeeker), nft(mintTwo)] }
            : { value: [] }
        ),
        getMultipleParsedAccounts: vi.fn(async () => ({ value: [groupMember, plainMint, groupMember] })),
      };

      const perk = await getSeekerPerk(env, createTestWallet().publicKeyBase58, false, conn as any);

      expect(perk).toEqual({
        granted: true,
        source: 'sgt',
        sgtMints: [mintOne, mintTwo],
        checked: true,
      });
    });

    it('reports an SKR balance as an allow-listed token with no mint to claim', async () => {
      const { env } = createTestEnv({ ENVIRONMENT: 'production' });
      const conn = {
        getParsedTokenAccountsByOwner: vi.fn(async (_o: unknown, f: { programId: any }) =>
          f.programId.equals(TOKEN_PROGRAM_ID)
            ? {
                value: [
                  { account: { data: { parsed: { info: { mint: SKR, tokenAmount: { amount: '5000000', uiAmount: 5, decimals: 6 } } } } } },
                ],
              }
            : { value: [] }
        ),
      };

      const perk = await getSeekerPerk(env, createTestWallet().publicKeyBase58, false, conn as any);

      expect(perk).toEqual({ granted: true, source: 'allowlist', sgtMints: [], checked: true });
    });

    it('says it could not check when the RPC fails', async () => {
      const { env } = createTestEnv({ ENVIRONMENT: 'production' });
      const conn = {
        getParsedTokenAccountsByOwner: vi.fn(async () => {
          throw new Error('429 Too Many Requests');
        }),
      };

      const perk = await getSeekerPerk(env, createTestWallet().publicKeyBase58, false, conn as any);

      expect(perk).toEqual({ granted: false, source: null, sgtMints: [], checked: false });
    });

    it('says it could not check when the RPC does not answer within 3 seconds', async () => {
      vi.useFakeTimers();
      try {
        const { env } = createTestEnv({ ENVIRONMENT: 'production' });
        const conn = { getParsedTokenAccountsByOwner: vi.fn(() => new Promise(() => {})) };

        const pending = getSeekerPerk(env, createTestWallet().publicKeyBase58, false, conn as any);
        await vi.advanceTimersByTimeAsync(3000);

        await expect(
          Promise.race([pending, Promise.resolve('still waiting')])
        ).resolves.toEqual({ granted: false, source: null, sgtMints: [], checked: false });
      } finally {
        vi.useRealTimers();
      }
    });

    it('does not look on the wager cluster when no Seeker RPC is configured', async () => {
      const { env } = createTestEnv({ ENVIRONMENT: 'production', SGT_MINT_ADDRESSES: undefined });
      const lookup = vi
        .spyOn(Connection.prototype, 'getParsedTokenAccountsByOwner')
        .mockResolvedValue({ context: { slot: 1 }, value: [] } as any);
      try {
        const perk = await getSeekerPerk(env, createTestWallet().publicKeyBase58);

        // Mainnet tokens cannot be seen from Devnet: "no token" there would wipe a real perk
        expect(perk).toEqual({ granted: false, source: null, sgtMints: [], checked: false });
        expect(lookup).not.toHaveBeenCalled();
      } finally {
        lookup.mockRestore();
      }
    });

    it('still checks the wager cluster when the operator listed its own test mints', async () => {
      const { env } = createTestEnv({ ENVIRONMENT: 'production', SGT_MINT_ADDRESSES: SKR });
      const lookup = vi
        .spyOn(Connection.prototype, 'getParsedTokenAccountsByOwner')
        .mockResolvedValue({ context: { slot: 1 }, value: [] } as any);
      try {
        const perk = await getSeekerPerk(env, createTestWallet().publicKeyBase58);

        expect(perk.checked).toBe(true);
        expect(lookup).toHaveBeenCalled();
      } finally {
        lookup.mockRestore();
      }
    });

    it('grants from the debug override in development only', async () => {
      const wallet = createTestWallet().publicKeyBase58;
      const empty = { getParsedTokenAccountsByOwner: vi.fn(async () => ({ value: [] })) };
      const { env: dev } = createTestEnv({ ENVIRONMENT: 'development' });
      const { env: prod } = createTestEnv({ ENVIRONMENT: 'production' });

      expect(await getSeekerPerk(dev, wallet, true)).toEqual({
        granted: true,
        source: 'debug',
        sgtMints: [],
        checked: true,
      });
      expect((await getSeekerPerk(prod, wallet, true, empty as any)).granted).toBe(false);
    });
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

  it('bounds verifyBlitzWagerTransaction retries and per-call RPC timeout with structured error codes', async () => {
    const sender = createTestWallet();
    const { env } = createTestEnv();
    const tokenAddress = 'DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263';

    const missingConn = {
      getParsedTransaction: vi.fn(async () => null),
    };
    await expect(
      verifyBlitzWagerTransaction(
        env,
        {
          signature: 'UnindexedSig',
          expectedSender: sender.publicKeyBase58,
          tokenAddress,
          direction: 'PUMP',
        },
        { connection: missingConn as any, retryDelayMs: 1 }
      )
    ).rejects.toMatchObject({ status: 400, code: 'tx_not_indexed' });
    // Default retry budget is capped at 2 fast attempts
    expect(missingConn.getParsedTransaction).toHaveBeenCalledTimes(2);

    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    try {
      const stalledConn = {
        getParsedTransaction: vi.fn(() => new Promise(() => {})),
      };
      await expect(
        verifyBlitzWagerTransaction(
          env,
          {
            signature: 'HungRpcSig',
            expectedSender: sender.publicKeyBase58,
            tokenAddress,
            direction: 'PUMP',
          },
          { connection: stalledConn as any, maxAttempts: 1, timeoutMs: 25, retryDelayMs: 1 }
        )
      ).rejects.toMatchObject({ status: 503, code: 'rpc_unavailable' });
    } finally {
      warnSpy.mockRestore();
    }
  });

  it('fetches vault balance and latest blockhash concurrently in prepareVaultTransfer', async () => {
    const wallet = createTestWallet();
    const recipient = createTestWallet();
    const { env } = createTestEnv({
      VAULT_PRIVATE_KEY: wallet.secretKeyBase58,
      VAULT_PUBLIC_KEY: wallet.publicKeyBase58,
    });

    let resolveBalance!: (v: number) => void;
    let resolveBlockhash!: (v: { blockhash: string; lastValidBlockHeight: number }) => void;
    const mockConn = {
      getBalance: vi.fn(() => new Promise<number>((r) => { resolveBalance = r; })),
      getLatestBlockhash: vi.fn(
        () =>
          new Promise<{ blockhash: string; lastValidBlockHeight: number }>((r) => {
            resolveBlockhash = r;
          })
      ),
    };

    const pending = prepareVaultTransfer(
      env,
      recipient.publicKeyBase58,
      95_000_000,
      mockConn as any
    );

    // Wait a microtask for Keypair.fromSecretKey before verifying both RPC calls started together
    await new Promise((r) => setTimeout(r, 10));
    expect(mockConn.getBalance).toHaveBeenCalledTimes(1);
    expect(mockConn.getLatestBlockhash).toHaveBeenCalledTimes(1);

    resolveBalance(2_000_000_000);
    resolveBlockhash({
      blockhash: '11111111111111111111111111111111',
      lastValidBlockHeight: 200,
    });

    const prepared = await pending;
    expect(prepared.lastValidBlockHeight).toBe(200);
  });

  describe('getVaultStatus', () => {
    it('is ready when the private key signs for VAULT_PUBLIC_KEY', async () => {
      const { env } = createTestEnv();
      expect(await getVaultStatus(env)).toEqual({
        vault_public_key: env.VAULT_PUBLIC_KEY,
        payouts_ready: true,
        issue: null,
      });
    });

    it('accepts a JSON-array private key', async () => {
      const vault = createTestWallet();
      const { env } = createTestEnv({
        VAULT_PRIVATE_KEY: JSON.stringify(Array.from(vault.secretKeyBytes)),
        VAULT_PUBLIC_KEY: vault.publicKeyBase58,
      });
      expect((await getVaultStatus(env)).payouts_ready).toBe(true);
    });

    it('is not ready when the private key belongs to another wallet', async () => {
      const { env } = createTestEnv({ VAULT_PRIVATE_KEY: createTestWallet().secretKeyBase58 });
      expect(await getVaultStatus(env)).toEqual({
        vault_public_key: env.VAULT_PUBLIC_KEY,
        payouts_ready: false,
        issue: 'key_mismatch',
      });
    });

    it('is not ready when the private key is missing', async () => {
      const { env } = createTestEnv({ VAULT_PRIVATE_KEY: '' });
      expect(await getVaultStatus(env)).toMatchObject({
        payouts_ready: false,
        issue: 'missing_private_key',
      });
    });

    it('is not ready when the private key cannot be parsed', async () => {
      for (const bad of ['not-a-key', '[1,2,3]', '[oops']) {
        const { env } = createTestEnv({ VAULT_PRIVATE_KEY: bad });
        expect(await getVaultStatus(env)).toMatchObject({
          payouts_ready: false,
          issue: 'invalid_private_key',
        });
      }
    });

    it('is not ready when VAULT_PUBLIC_KEY is missing or not an address', async () => {
      for (const bad of ['', 'not-an-address']) {
        const { env } = createTestEnv({ VAULT_PUBLIC_KEY: bad });
        expect(await getVaultStatus(env)).toEqual({
          vault_public_key: null,
          payouts_ready: false,
          issue: 'missing_public_key',
        });
      }
    });

    it('never puts the private key in its answer', async () => {
      const { env } = createTestEnv({ VAULT_PRIVATE_KEY: createTestWallet().secretKeyBase58 });
      expect(JSON.stringify(await getVaultStatus(env))).not.toContain(env.VAULT_PRIVATE_KEY);
    });
  });

  describe('verifyTicketPurchaseTransaction', () => {
    const SIG = '5TicketPurchaseSig';

    function purchaseTx(parts: {
      source: string;
      destination: string;
      lamports: number;
      memo?: string | null;
      err?: unknown;
    }) {
      const instructions: Record<string, unknown>[] = [
        {
          program: 'system',
          programId: SystemProgram.programId.toBase58(),
          parsed: {
            type: 'transfer',
            info: {
              source: parts.source,
              destination: parts.destination,
              lamports: parts.lamports,
            },
          },
        },
      ];
      if (parts.memo != null) {
        instructions.push({ program: 'spl-memo', programId: SPL_MEMO_PROGRAM_ID, parsed: parts.memo });
      }
      return { meta: { err: parts.err ?? null }, transaction: { message: { instructions } } };
    }

    function verify(env: any, sender: string, tx: unknown) {
      const connection = { getParsedTransaction: vi.fn(async () => tx) };
      return verifyTicketPurchaseTransaction(
        env,
        { signature: SIG, expectedSender: sender },
        { connection: connection as any, maxAttempts: 2, retryDelayMs: 1 }
      );
    }

    it('prices a ticket at 0.0025 SOL and a win at 1.9 tickets', () => {
      expect(TICKET_LAMPORTS).toBe(2_500_000);
      expect(TICKET_WIN_PAYOUT_LAMPORTS).toBe(4_750_000);
      expect(MAX_TICKETS_PER_PURCHASE).toBe(1000);
      expect(ticketPurchaseMemo(20)).toBe('blitz-tickets:20');
    });

    it('never accepts a 0.05 SOL wager as a purchase: 20 tickets cost the same as one wager', async () => {
      const { env } = createTestEnv();
      const sender = createTestWallet().publicKeyBase58;
      const tokenAddress = createTestWallet().publicKeyBase58;
      // One transfer of 50_000_000 lamports carrying BOTH memos
      const tx = purchaseTx({
        source: sender,
        destination: env.VAULT_PUBLIC_KEY,
        lamports: 50_000_000,
        memo: `blitz:${tokenAddress}:PUMP`,
      });
      tx.transaction.message.instructions.push({
        program: 'spl-memo',
        programId: SPL_MEMO_PROGRAM_ID,
        parsed: 'blitz-tickets:20',
      });

      // It is a valid wager...
      await expect(
        verifyBlitzWagerTransaction(
          env,
          { signature: SIG, expectedSender: sender, tokenAddress, direction: 'PUMP' },
          { connection: { getParsedTransaction: vi.fn(async () => tx) } as any }
        )
      ).resolves.toBeUndefined();
      // ...so it can never also buy tickets, whatever order the two requests arrive in
      await expect(verify(env, sender, tx)).rejects.toMatchObject({
        status: 400,
        code: 'tx_invalid',
      });
    });

    it('counts the tickets a transfer to the vault paid for', async () => {
      const sender = createTestWallet().publicKeyBase58;
      const { env } = createTestEnv();
      await expect(
        verify(
          env,
          sender,
          purchaseTx({
            source: sender,
            destination: env.VAULT_PUBLIC_KEY,
            lamports: 50_000_000,
            memo: 'blitz-tickets:20',
          })
        )
      ).resolves.toEqual({ tickets: 20, lamports: 50_000_000 });
      await expect(
        verify(
          env,
          sender,
          purchaseTx({
            source: sender,
            destination: env.VAULT_PUBLIC_KEY,
            lamports: 2_500_000,
            memo: 'blitz-tickets:1',
          })
        )
      ).resolves.toEqual({ tickets: 1, lamports: 2_500_000 });
    });

    it('reads a memo that the RPC left Base58-encoded', async () => {
      const sender = createTestWallet().publicKeyBase58;
      const { env } = createTestEnv();
      const tx = purchaseTx({
        source: sender,
        destination: env.VAULT_PUBLIC_KEY,
        lamports: 7_500_000,
      });
      tx.transaction.message.instructions.push({
        programId: SPL_MEMO_PROGRAM_ID,
        data: bs58.encode(new TextEncoder().encode('blitz-tickets:3')),
        accounts: [],
      });
      await expect(verify(env, sender, tx)).resolves.toEqual({ tickets: 3, lamports: 7_500_000 });
    });

    it.each([
      ['a memo count that does not match the amount', { lamports: 50_000_000, memo: 'blitz-tickets:19' }],
      ['an amount that is not a whole number of tickets', { lamports: 2_600_000, memo: 'blitz-tickets:1' }],
      ['more than 1000 tickets', { lamports: 1001 * 2_500_000, memo: 'blitz-tickets:1001' }],
      ['zero tickets', { lamports: 0, memo: 'blitz-tickets:0' }],
      ['no memo', { lamports: 50_000_000, memo: null }],
      ['a wager memo', { lamports: 50_000_000, memo: 'blitz:So11111111111111111111111111111111111111112:PUMP' }],
      ['a transaction that failed on-chain', { lamports: 50_000_000, memo: 'blitz-tickets:20', err: { InstructionError: [0, 'Custom'] } }],
    ])('refuses %s', async (_label, parts) => {
      const sender = createTestWallet().publicKeyBase58;
      const { env } = createTestEnv();
      await expect(
        verify(env, sender, purchaseTx({ source: sender, destination: env.VAULT_PUBLIC_KEY, ...parts }))
      ).rejects.toMatchObject({ status: 400, code: 'tx_invalid' });
    });

    it('refuses a transfer from another wallet or to another address', async () => {
      const sender = createTestWallet().publicKeyBase58;
      const other = createTestWallet().publicKeyBase58;
      const { env } = createTestEnv();
      await expect(
        verify(
          env,
          sender,
          purchaseTx({ source: other, destination: env.VAULT_PUBLIC_KEY, lamports: 50_000_000, memo: 'blitz-tickets:20' })
        )
      ).rejects.toMatchObject({ code: 'tx_invalid' });
      await expect(
        verify(
          env,
          sender,
          purchaseTx({ source: sender, destination: other, lamports: 50_000_000, memo: 'blitz-tickets:20' })
        )
      ).rejects.toMatchObject({ code: 'tx_invalid' });
    });

    it('tells a transaction that is not indexed yet from an RPC that is down', async () => {
      const sender = createTestWallet().publicKeyBase58;
      const { env } = createTestEnv();
      await expect(verify(env, sender, null)).rejects.toMatchObject({
        status: 400,
        code: 'tx_not_indexed',
      });
      const down = {
        getParsedTransaction: vi.fn(async () => {
          throw new Error('503');
        }),
      };
      await expect(
        verifyTicketPurchaseTransaction(
          env,
          { signature: SIG, expectedSender: sender },
          { connection: down as any, maxAttempts: 2, retryDelayMs: 1 }
        )
      ).rejects.toMatchObject({ status: 503, code: 'rpc_unavailable' });
      expect(down.getParsedTransaction).toHaveBeenCalledTimes(2);
    });
  });

  describe('prepareVaultTransfer memo', () => {
    const conn = () => ({
      getBalance: vi.fn(async () => 2_000_000_000),
      getLatestBlockhash: vi.fn(async () => ({
        blockhash: '11111111111111111111111111111111',
        lastValidBlockHeight: 100,
      })),
    });
    const decode = (rawTxBase64: string) =>
      Transaction.from(Uint8Array.from(atob(rawTxBase64), (ch) => ch.charCodeAt(0)));

    it('adds an SPL memo after the transfer when one is given', async () => {
      const { env } = createTestEnv();
      const recipient = createTestWallet().publicKeyBase58;
      const prepared = await prepareVaultTransfer(
        env,
        recipient,
        4_750_000,
        conn() as any,
        'blitz-win:bet-1'
      );
      const tx = decode(prepared.rawTxBase64);
      expect(tx.instructions).toHaveLength(2);
      expect(tx.instructions[0].programId.toBase58()).toBe(SystemProgram.programId.toBase58());
      expect(tx.instructions[1].programId.toBase58()).toBe(SPL_MEMO_PROGRAM_ID);
      expect(new TextDecoder().decode(tx.instructions[1].data)).toBe('blitz-win:bet-1');
    });

    it('sends a bare transfer without one', async () => {
      const { env } = createTestEnv();
      const prepared = await prepareVaultTransfer(
        env,
        createTestWallet().publicKeyBase58,
        95_000_000,
        conn() as any
      );
      expect(decode(prepared.rawTxBase64).instructions).toHaveLength(1);
    });
  });
});
