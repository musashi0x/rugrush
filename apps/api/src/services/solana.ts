import {
  Connection,
  Keypair,
  LAMPORTS_PER_SOL,
  PublicKey,
  SystemProgram,
  Transaction,
  TransactionInstruction,
  type ParsedInstruction,
  type PartiallyDecodedInstruction,
} from '@solana/web3.js';
import bs58 from 'bs58';
import nacl from 'tweetnacl';
import type { Bindings, Direction } from '../types';

export const SPL_MEMO_PROGRAM_ID = 'MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr';
export const TOKEN_PROGRAM_ID = new PublicKey('TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA');
export const TOKEN_2022_PROGRAM_ID = new PublicKey('TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb');

export const WAGER_LAMPORTS = 50_000_000;
export const WIN_PAYOUT_LAMPORTS = 95_000_000;
export const TIE_REFUND_LAMPORTS = 50_000_000;

/** Blitz tickets: bought with one signed transfer, spent one per bet with no wallet prompt. */
export const TICKET_LAMPORTS = 2_500_000;
export const TICKET_WIN_PAYOUT_LAMPORTS = 4_750_000;
export const MAX_TICKETS_PER_PURCHASE = 1000;
export const ticketPurchaseMemo = (tickets: number): string => `blitz-tickets:${tickets}`;

// Seeker perk tokens (Solana mainnet).
//   SKR  : fungible SPL token; any positive balance grants the perk.
//   SGT  : Token-2022 NFT whose MINT carries a `tokenGroupMember` extension pointing at the
//          Seeker Genesis Token group below (verified on mainnet: Token-2022 mint with a
//          `tokenGroup` extension).
export const SKR_MINT = 'SKRbvo6Gf7GondiT3BbTfuRDPqLWei4j2Qy2NPGZhW3';
export const SGT_GROUP_ADDRESS = 'GT22s89nU4iWFkNXj1Bw6uYhJJWDRPpShHt4Bk8f99Te';
export const DEFAULT_SGT_MINTS = [SKR_MINT, SGT_GROUP_ADDRESS];

export type SolanaErrorCode = 'tx_not_indexed' | 'rpc_unavailable' | 'tx_invalid';

export const RPC_CALL_TIMEOUT_MS = 3_500;
export const VERIFY_DEFAULT_MAX_ATTEMPTS = 2;
export const VERIFY_DEFAULT_RETRY_DELAY_MS = 400;
export const VAULT_RPC_TIMEOUT_MS = 4_000;

export class SolanaServiceError extends Error {
  status: 400 | 503;
  code?: SolanaErrorCode;

  constructor(message: string, status: 400 | 503 = 400, code?: SolanaErrorCode) {
    super(message);
    this.name = 'SolanaServiceError';
    this.status = status;
    this.code = code;
  }
}

export function createSolanaConnection(env: Bindings): Connection {
  return new Connection(env.SOLANA_RPC_URL || 'https://api.devnet.solana.com', {
    commitment: 'confirmed',
    disableRetryOnRateLimit: true,
  });
}

/**
 * Seeker tokens live on mainnet while wagers run on Devnet, so the ownership check can use
 * its own RPC (`SGT_RPC_URL`). The wager RPC is used only when the operator listed its own
 * mints to look for (`SGT_MINT_ADDRESSES`); with neither, the check is skipped.
 */
export function createSgtConnection(env: Bindings): Connection {
  return new Connection(
    env.SGT_RPC_URL || env.SOLANA_RPC_URL || 'https://api.devnet.solana.com',
    {
      commitment: 'confirmed',
      disableRetryOnRateLimit: true,
    }
  );
}

export function isValidSolanaAddress(address: string): boolean {
  if (!address || typeof address !== 'string') return false;
  try {
    const decoded = bs58.decode(address);
    if (decoded.length !== 32) return false;
    new PublicKey(address);
    return true;
  } catch {
    return false;
  }
}

export function verifyEd25519Signature(
  walletAddress: string,
  message: string,
  signatureBase58: string
): boolean {
  try {
    if (!walletAddress || !message || !signatureBase58) return false;
    const pubkeyBytes = bs58.decode(walletAddress);
    const sigBytes = bs58.decode(signatureBase58);
    if (pubkeyBytes.length !== 32 || sigBytes.length !== 64) {
      return false;
    }
    const msgBytes = new TextEncoder().encode(message);
    return nacl.sign.detached.verify(msgBytes, sigBytes, pubkeyBytes);
  } catch {
    return false;
  }
}

function getAllowedSgtMints(env: Bindings): Set<string> {
  const mints = new Set<string>(DEFAULT_SGT_MINTS);
  if (env.SGT_MINT_ADDRESSES) {
    for (const entry of env.SGT_MINT_ADDRESSES.split(',')) {
      const trimmed = entry.trim();
      if (trimmed) mints.add(trimmed);
    }
  }
  return mints;
}

/** What the chain says about a wallet's Seeker perk. */
export interface SeekerPerk {
  granted: boolean;
  /**
   * Why it was granted: the development override, a balance of an allow-listed token (SKR or
   * a mint from SGT_MINT_ADDRESSES), or one or more Seeker Genesis Token NFTs.
   */
  source: 'debug' | 'allowlist' | 'sgt' | null;
  /** Mints of the Seeker Genesis Tokens held. Each one may grant the perk to one wallet only. */
  sgtMints: string[];
  /** False when the RPC failed, so nothing is known and a stored perk must not be cleared. */
  checked: boolean;
}

const NO_PERK: SeekerPerk = { granted: false, source: null, sgtMints: [], checked: true };

/** How long sign-in waits for the Seeker token lookup before going on without an answer. */
const SGT_CHECK_BUDGET_MS = 3_000;

async function readSeekerPerk(
  conn: Connection,
  owner: PublicKey,
  allowedMints: Set<string>
): Promise<SeekerPerk> {
  const [splAccounts, token2022Accounts] = await Promise.all([
    conn.getParsedTokenAccountsByOwner(owner, { programId: TOKEN_PROGRAM_ID }),
    conn.getParsedTokenAccountsByOwner(owner, { programId: TOKEN_2022_PROGRAM_ID }),
  ]);

  const sgtMints = new Set<string>();
  const nftMintCandidates: string[] = [];
  const allAccounts = [...splAccounts.value, ...token2022Accounts.value];
  for (const account of allAccounts) {
    const parsedInfo = (account.account.data as { parsed?: { info?: Record<string, any> } })
      ?.parsed?.info;
    if (!parsedInfo) continue;

    const mint = String(parsedInfo.mint ?? '');
    const rawAmount = Number(parsedInfo.tokenAmount?.amount ?? 0);
    const uiAmount = Number(parsedInfo.tokenAmount?.uiAmount ?? 0);
    const hasBalance = rawAmount > 0 || uiAmount > 0;
    if (!hasBalance) continue;

    if (allowedMints.has(mint)) {
      return { granted: true, source: 'allowlist', sgtMints: [], checked: true };
    }

    // Some RPCs surface the group membership on the parsed token account itself
    const extensions = Array.isArray(parsedInfo.extensions) ? parsedInfo.extensions : [];
    if (mint && hasAllowedGroupMember(extensions, allowedMints)) {
      sgtMints.add(mint);
      continue;
    }

    // NFT-shaped holding (1 token, 0 decimals): its mint may be a group member
    if (rawAmount === 1 && Number(parsedInfo.tokenAmount?.decimals ?? -1) === 0 && mint) {
      nftMintCandidates.push(mint);
    }
  }

  // The `tokenGroupMember` extension lives on the MINT account, so inspect candidate mints.
  const getMints = (conn as { getMultipleParsedAccounts?: Connection['getMultipleParsedAccounts'] })
    .getMultipleParsedAccounts;
  if (nftMintCandidates.length > 0 && typeof getMints === 'function') {
    for (let i = 0; i < nftMintCandidates.length && i < 300; i += 100) {
      const batch = nftMintCandidates.slice(i, i + 100);
      const res = await getMints.call(
        conn,
        batch.map((m) => new PublicKey(m))
      );
      (res?.value ?? []).forEach((acct, index) => {
        const mintInfo = (acct?.data as { parsed?: { info?: Record<string, any> } })?.parsed
          ?.info;
        const mintExtensions = Array.isArray(mintInfo?.extensions) ? mintInfo.extensions : [];
        if (hasAllowedGroupMember(mintExtensions, allowedMints)) {
          sgtMints.add(batch[index]);
        }
      });
    }
  }

  return sgtMints.size > 0
    ? { granted: true, source: 'sgt', sgtMints: [...sgtMints], checked: true }
    : NO_PERK;
}

/**
 * Reads the wallet's Seeker perk from the chain. It never throws: an RPC failure comes back
 * as `checked: false`.
 */
export async function getSeekerPerk(
  env: Bindings,
  walletAddress: string,
  debugSgt?: boolean,
  connection?: Connection
): Promise<SeekerPerk> {
  if (env.ENVIRONMENT === 'development' && debugSgt === true) {
    return { granted: true, source: 'debug', sgtMints: [], checked: true };
  }

  if (!isValidSolanaAddress(walletAddress)) {
    return NO_PERK;
  }

  // Seeker tokens live on mainnet. Without a mainnet RPC (and without the operator's own list
  // of mints to look for) the wager cluster would answer "no token" for every wallet, and that
  // answer would wipe a perk earned earlier. Say "unknown" instead.
  if (!connection && !env.SGT_RPC_URL && !env.SGT_MINT_ADDRESSES) {
    return { granted: false, source: null, sgtMints: [], checked: false };
  }

  const conn = connection ?? createSgtConnection(env);
  const owner = new PublicKey(walletAddress);
  const allowedMints = getAllowedSgtMints(env);

  // A stalled or rate-limited RPC must not hold up sign-in: past the budget the answer is "unknown"
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timedOut = new Promise<never>((_, reject) => {
    timer = setTimeout(
      () => reject(new Error(`no answer within ${SGT_CHECK_BUDGET_MS}ms`)),
      SGT_CHECK_BUDGET_MS
    );
  });
  try {
    return await Promise.race([readSeekerPerk(conn, owner, allowedMints), timedOut]);
  } catch (err) {
    console.warn(
      '[SGT] ownership check failed:',
      err instanceof Error ? err.message : err
    );
    return { granted: false, source: null, sgtMints: [], checked: false };
  } finally {
    clearTimeout(timer);
  }
}

/** True when the chain shows a Seeker token in the wallet. Does not apply the one-mint rule. */
export async function checkSeekerSgtOwnership(
  env: Bindings,
  walletAddress: string,
  debugSgt?: boolean,
  connection?: Connection
): Promise<boolean> {
  return (await getSeekerPerk(env, walletAddress, debugSgt, connection)).granted;
}

function hasAllowedGroupMember(extensions: unknown[], allowed: Set<string>): boolean {
  for (const ext of extensions as Array<Record<string, any>>) {
    if (
      ext?.extension === 'tokenGroupMember' &&
      ext?.state?.group &&
      allowed.has(String(ext.state.group))
    ) {
      return true;
    }
  }
  return false;
}

function getInstructionProgramId(
  ix: ParsedInstruction | PartiallyDecodedInstruction | Record<string, any>
): string {
  const pid = (ix as { programId?: unknown }).programId;
  if (typeof pid === 'string') return pid;
  if (pid && typeof (pid as { toBase58?: () => string }).toBase58 === 'function') {
    return (pid as { toBase58: () => string }).toBase58();
  }
  return '';
}

function extractMemoText(
  ix: ParsedInstruction | PartiallyDecodedInstruction | Record<string, any>
): string | null {
  const programId = getInstructionProgramId(ix);

  if (programId !== SPL_MEMO_PROGRAM_ID) {
    return null;
  }

  // ParsedInstruction shape
  if ('parsed' in ix && ix.parsed !== undefined) {
    if (typeof ix.parsed === 'string') {
      return ix.parsed;
    }
    if (ix.parsed && typeof ix.parsed === 'object') {
      if (typeof ix.parsed.memo === 'string') return ix.parsed.memo;
      if (typeof ix.parsed.info?.memo === 'string') return ix.parsed.info.memo;
    }
  }

  // PartiallyDecodedInstruction shape (Base58-encoded UTF-8 data)
  if ('data' in ix && typeof ix.data === 'string' && ix.data.length > 0) {
    try {
      const bytes = bs58.decode(ix.data);
      return new TextDecoder().decode(bytes);
    } catch {
      return null;
    }
  }

  return null;
}

function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  if (signal?.aborted) return Promise.resolve();
  return new Promise((resolve) => {
    const onAbort = () => {
      clearTimeout(timer);
      resolve();
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

function withRpcTimeout<T>(
  promise: Promise<T>,
  timeoutMs: number,
  label: string,
  signal?: AbortSignal
): Promise<T> {
  if (signal?.aborted) {
    return Promise.reject(new Error(`${label} aborted`));
  }
  let timer: ReturnType<typeof setTimeout> | undefined;
  let onAbort: (() => void) | undefined;
  const guard = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(`${label} timed out after ${timeoutMs}ms`)), timeoutMs);
    if (signal) {
      onAbort = () => reject(new Error(`${label} aborted`));
      signal.addEventListener('abort', onAbort, { once: true });
    }
  });
  return Promise.race([promise, guard]).finally(() => {
    if (timer !== undefined) clearTimeout(timer);
    if (signal && onAbort) signal.removeEventListener('abort', onAbort);
  });
}

interface VerifyOptions {
  maxAttempts?: number;
  retryDelayMs?: number;
  timeoutMs?: number;
  signal?: AbortSignal;
  connection?: Connection;
}

/**
 * Loads a confirmed transaction that executed successfully, with bounded retries.
 * Throws `tx_not_indexed` (not visible yet), `rpc_unavailable` (RPC failing) or `tx_invalid`
 * (it failed on-chain).
 */
async function fetchConfirmedTransaction(
  env: Bindings,
  signature: string,
  options: VerifyOptions | undefined,
  what: string
) {
  const conn = options?.connection ?? createSolanaConnection(env);
  const maxAttempts = options?.maxAttempts ?? VERIFY_DEFAULT_MAX_ATTEMPTS;
  const retryDelayMs = options?.retryDelayMs ?? VERIFY_DEFAULT_RETRY_DELAY_MS;
  const timeoutMs = options?.timeoutMs ?? RPC_CALL_TIMEOUT_MS;
  const signal = options?.signal;

  let tx = null;
  let lastRpcErr: unknown = null;

  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    if (signal?.aborted) break;
    try {
      tx = await withRpcTimeout(
        conn.getParsedTransaction(signature, {
          commitment: 'confirmed',
          maxSupportedTransactionVersion: 0,
        }),
        timeoutMs,
        'getParsedTransaction',
        signal
      );
      if (tx !== null) break;
    } catch (err) {
      lastRpcErr = err;
      if (signal?.aborted) break;
      console.warn(
        `[Solana RPC] getParsedTransaction failed (attempt ${attempt + 1}/${maxAttempts}):`,
        err instanceof Error ? err.message : err
      );
    }
    if (attempt < maxAttempts - 1 && !signal?.aborted) {
      await sleep(retryDelayMs * (attempt + 1), signal);
    }
  }

  if (!tx) {
    if (lastRpcErr) {
      throw new SolanaServiceError(
        `Solana RPC unavailable while verifying ${what}`,
        503,
        'rpc_unavailable'
      );
    }
    throw new SolanaServiceError(
      'Transaction not found or not confirmed on Devnet',
      400,
      'tx_not_indexed'
    );
  }

  if (tx.meta?.err !== null && tx.meta?.err !== undefined) {
    throw new SolanaServiceError('On-chain transaction failed execution', 400, 'tx_invalid');
  }

  return tx;
}

export async function verifyBlitzWagerTransaction(
  env: Bindings,
  params: {
    signature: string;
    expectedSender: string;
    tokenAddress: string;
    direction: Direction;
  },
  options?: VerifyOptions
): Promise<void> {
  const tx = await fetchConfirmedTransaction(env, params.signature, options, 'wager');

  const expectedMemo = `${WAGER_MEMO_PREFIX}${params.tokenAddress}:${params.direction}`;
  const instructions = tx.transaction?.message?.instructions ?? [];

  let hasValidTransfer = false;
  let hasValidMemo = false;

  for (const rawIx of instructions) {
    const ix = rawIx as Record<string, any>;
    const programId = getInstructionProgramId(ix);

    if (
      (ix.program === 'system' || programId === SystemProgram.programId.toBase58()) &&
      ix.parsed?.type === 'transfer'
    ) {
      const info = ix.parsed?.info ?? {};
      if (
        info.source === params.expectedSender &&
        info.destination === env.VAULT_PUBLIC_KEY &&
        Number(info.lamports) === WAGER_LAMPORTS
      ) {
        hasValidTransfer = true;
      }
    }

    const memoText = extractMemoText(ix);
    if (memoText !== null && memoText === expectedMemo) {
      hasValidMemo = true;
    }
  }

  if (!hasValidTransfer) {
    throw new SolanaServiceError(
      'Transaction missing valid 0.05 SOL transfer from sender to Vault',
      400,
      'tx_invalid'
    );
  }

  if (!hasValidMemo) {
    throw new SolanaServiceError(
      `Transaction missing valid SPL Memo (${expectedMemo})`,
      400,
      'tx_invalid'
    );
  }
}

const TICKET_MEMO_PATTERN = /^blitz-tickets:([1-9]\d{0,3})$/;
/** Every signed wager memo is `blitz:<token>:<direction>`. */
const WAGER_MEMO_PREFIX = 'blitz:';

/**
 * Verifies a ticket purchase: one System transfer from the signed-in wallet to the Vault for a
 * whole number of tickets, with the memo `blitz-tickets:<N>` naming that same number.
 * Resolves how many tickets the transaction paid for.
 */
export async function verifyTicketPurchaseTransaction(
  env: Bindings,
  params: { signature: string; expectedSender: string },
  options?: VerifyOptions
): Promise<{ tickets: number; lamports: number }> {
  const tx = await fetchConfirmedTransaction(env, params.signature, options, 'ticket purchase');
  const instructions = tx.transaction?.message?.instructions ?? [];

  const memoCounts = new Set<number>();
  const paidLamports: number[] = [];
  let carriesWagerMemo = false;

  for (const rawIx of instructions) {
    const ix = rawIx as Record<string, any>;
    const programId = getInstructionProgramId(ix);

    if (
      (ix.program === 'system' || programId === SystemProgram.programId.toBase58()) &&
      ix.parsed?.type === 'transfer'
    ) {
      const info = ix.parsed?.info ?? {};
      if (info.source === params.expectedSender && info.destination === env.VAULT_PUBLIC_KEY) {
        paidLamports.push(Number(info.lamports));
      }
    }

    const memoText = extractMemoText(ix);
    if (memoText?.startsWith(WAGER_MEMO_PREFIX)) carriesWagerMemo = true;
    const match = memoText?.match(TICKET_MEMO_PATTERN);
    if (match) memoCounts.add(Number(match[1]));
  }

  // 20 tickets cost exactly one 0.05 SOL wager. A transaction shaped as a wager is only ever a
  // wager: the two shapes exclude each other here, so no timing of the two requests can make
  // one transfer count twice.
  if (carriesWagerMemo) {
    throw new SolanaServiceError(
      'Transaction is a Blitz wager, not a ticket purchase',
      400,
      'tx_invalid'
    );
  }

  // Exactly one ticket memo and exactly one transfer to the Vault, so the amount is unambiguous
  if (memoCounts.size !== 1 || paidLamports.length !== 1) {
    throw new SolanaServiceError(
      'Transaction is not a ticket purchase (one transfer to the Vault and one blitz-tickets memo)',
      400,
      'tx_invalid'
    );
  }

  const tickets = [...memoCounts][0];
  const lamports = paidLamports[0];
  if (
    tickets < 1 ||
    tickets > MAX_TICKETS_PER_PURCHASE ||
    lamports !== tickets * TICKET_LAMPORTS
  ) {
    throw new SolanaServiceError(
      `Transaction does not pay ${TICKET_LAMPORTS} lamports for each of its tickets`,
      400,
      'tx_invalid'
    );
  }

  return { tickets, lamports };
}

export function parseVaultSecretKey(secret: string): Uint8Array {
  const trimmed = secret?.trim();
  if (!trimmed) {
    throw new SolanaServiceError('VAULT_PRIVATE_KEY is not configured', 503);
  }

  if (trimmed.startsWith('[')) {
    const arr = JSON.parse(trimmed) as number[];
    if (!Array.isArray(arr) || arr.length !== 64) {
      throw new SolanaServiceError('Invalid JSON VAULT_PRIVATE_KEY length', 503);
    }
    return Uint8Array.from(arr);
  }

  const decoded = bs58.decode(trimmed);
  if (decoded.length !== 64) {
    throw new SolanaServiceError('Invalid Base58 VAULT_PRIVATE_KEY length', 503);
  }
  return decoded;
}

/** Why payouts cannot be made right now. */
export type VaultIssue =
  | 'missing_public_key'
  | 'missing_private_key'
  | 'invalid_private_key'
  | 'key_mismatch';

export interface VaultStatus {
  /** Where wagers must be sent: VAULT_PUBLIC_KEY, or null when it is not a valid address. */
  vault_public_key: string | null;
  /** True when VAULT_PRIVATE_KEY can sign payouts from that same address. */
  payouts_ready: boolean;
  issue: VaultIssue | null;
}

/**
 * Checks that the payout key signs for the address wagers are sent to. Payouts are signed by
 * whatever wallet VAULT_PRIVATE_KEY belongs to, so a key for any other wallet would take
 * wagers into VAULT_PUBLIC_KEY and never pay them out. Never returns or logs the key.
 */
export async function getVaultStatus(env: Bindings): Promise<VaultStatus> {
  const vaultPublicKey = env.VAULT_PUBLIC_KEY?.trim() ?? '';
  if (!isValidSolanaAddress(vaultPublicKey)) {
    return { vault_public_key: null, payouts_ready: false, issue: 'missing_public_key' };
  }
  const notReady = (issue: VaultIssue): VaultStatus => ({
    vault_public_key: vaultPublicKey,
    payouts_ready: false,
    issue,
  });

  if (!env.VAULT_PRIVATE_KEY?.trim()) return notReady('missing_private_key');

  let signer: string;
  try {
    const keypair = await Keypair.fromSecretKey(parseVaultSecretKey(env.VAULT_PRIVATE_KEY));
    signer = keypair.publicKey.toBase58();
  } catch {
    return notReady('invalid_private_key');
  }

  return signer === vaultPublicKey
    ? { vault_public_key: vaultPublicKey, payouts_ready: true, issue: null }
    : notReady('key_mismatch');
}

export interface PreparedVaultTransfer {
  /** Base58 transaction signature. Known before broadcast because the tx is already signed. */
  signature: string;
  /** Base64 of the fully signed, serialized transaction. Safe to re-broadcast: it can land at most once. */
  rawTxBase64: string;
  /** After this block height the transaction can never land, so a fresh one may be signed. */
  lastValidBlockHeight: number;
}

export type PayoutChainStatus = 'confirmed' | 'failed' | 'pending' | 'expired';

function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i]);
  return btoa(binary);
}

function base64ToBytes(b64: string): Uint8Array {
  const binary = atob(b64);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) out[i] = binary.charCodeAt(i);
  return out;
}

/**
 * Builds and signs a Vault -> recipient transfer WITHOUT broadcasting it.
 * The caller must persist the result before calling `broadcastVaultTransfer`, so that a crash
 * or RPC timeout between the two can only ever lead to re-sending this exact transaction.
 */
export async function prepareVaultTransfer(
  env: Bindings,
  recipientAddress: string,
  lamports: number,
  connection?: Connection,
  memo?: string
): Promise<PreparedVaultTransfer> {
  if (!isValidSolanaAddress(recipientAddress)) {
    throw new SolanaServiceError('Invalid recipient wallet address', 400);
  }

  const conn = connection ?? createSolanaConnection(env);
  const secretBytes = parseVaultSecretKey(env.VAULT_PRIVATE_KEY);
  const vaultKeypair = await Keypair.fromSecretKey(secretBytes);

  const [balanceRes, blockhashRes] = await Promise.allSettled([
    withRpcTimeout(conn.getBalance(vaultKeypair.publicKey), VAULT_RPC_TIMEOUT_MS, 'getBalance'),
    withRpcTimeout(
      conn.getLatestBlockhash('confirmed'),
      VAULT_RPC_TIMEOUT_MS,
      'getLatestBlockhash'
    ),
  ]);

  if (balanceRes.status === 'rejected') {
    throw new SolanaServiceError(
      'Failed to check Vault balance on Devnet RPC',
      503,
      'rpc_unavailable'
    );
  }

  const balance = Number(balanceRes.value);
  if (balance < LAMPORTS_PER_SOL) {
    console.warn(
      `[Vault Low Balance] Vault ${vaultKeypair.publicKey.toBase58()} balance is ${
        balance / LAMPORTS_PER_SOL
      } SOL (< 1 SOL)`
    );
  }
  if (balance < lamports) {
    throw new SolanaServiceError('Vault has insufficient Devnet SOL for payout', 503);
  }

  if (blockhashRes.status === 'rejected') {
    const err = blockhashRes.reason;
    throw new SolanaServiceError(
      err instanceof Error
        ? `Vault transfer could not be prepared: ${err.message}`
        : 'Vault transfer could not be prepared',
      503,
      'rpc_unavailable'
    );
  }

  try {
    const latest = blockhashRes.value;
    const tx = new Transaction({
      feePayer: vaultKeypair.publicKey,
      blockhash: latest.blockhash,
      lastValidBlockHeight: Number(latest.lastValidBlockHeight),
    }).add(
      SystemProgram.transfer({
        fromPubkey: vaultKeypair.publicKey,
        toPubkey: new PublicKey(recipientAddress),
        lamports,
      })
    );
    if (memo) {
      // Names the bet or cash-out this transfer settles, so the payment can be traced on-chain
      tx.add(
        new TransactionInstruction({
          keys: [{ pubkey: vaultKeypair.publicKey, isSigner: true, isWritable: false }],
          programId: new PublicKey(SPL_MEMO_PROGRAM_ID),
          data: Buffer.from(new TextEncoder().encode(memo)),
        })
      );
    }

    await tx.sign(vaultKeypair);
    const sigBytes = tx.signature;
    if (!sigBytes) {
      throw new Error('Signed transaction has no signature');
    }
    const raw = await tx.serialize();

    return {
      signature: bs58.encode(sigBytes),
      rawTxBase64: bytesToBase64(raw),
      lastValidBlockHeight: Number(latest.lastValidBlockHeight),
    };
  } catch (err) {
    throw new SolanaServiceError(
      err instanceof Error
        ? `Vault transfer could not be prepared: ${err.message}`
        : 'Vault transfer could not be prepared',
      503
    );
  }
}

/**
 * Broadcasts an already signed payout. Never throws: a failed broadcast is retried later by
 * the reconciler with the same bytes, which is always safe.
 */
export async function broadcastVaultTransfer(
  env: Bindings,
  rawTxBase64: string,
  connection?: Connection
): Promise<boolean> {
  const conn = connection ?? createSolanaConnection(env);
  try {
    await conn.sendRawTransaction(base64ToBytes(rawTxBase64), {
      skipPreflight: true,
      maxRetries: BigInt(3),
    });
    return true;
  } catch (err) {
    console.warn(
      '[Vault] payout broadcast failed (will be retried):',
      err instanceof Error ? err.message : err
    );
    return false;
  }
}

/**
 * Where a previously signed payout stands on-chain.
 *  - confirmed: landed successfully
 *  - failed:    landed with an execution error (will never succeed)
 *  - expired:   not found and its blockhash can no longer be used, so it will never land
 *  - pending:   not found yet but may still land
 */
export async function getPayoutChainStatus(
  env: Bindings,
  signature: string,
  lastValidBlockHeight: number,
  connection?: Connection
): Promise<PayoutChainStatus> {
  const conn = connection ?? createSolanaConnection(env);
  const res = await conn.getSignatureStatuses([signature], { searchTransactionHistory: true });
  const status = res?.value?.[0] ?? null;

  if (status) {
    if (status.err) return 'failed';
    if (status.confirmationStatus === 'confirmed' || status.confirmationStatus === 'finalized') {
      return 'confirmed';
    }
    return 'pending';
  }

  const blockHeight = Number(await conn.getBlockHeight('confirmed'));
  return blockHeight > lastValidBlockHeight ? 'expired' : 'pending';
}

/**
 * Convenience wrapper: sign, broadcast and wait briefly for confirmation.
 * Settlement does NOT use this (it persists between signing and broadcasting); it exists for
 * scripts and one-off transfers.
 */
export async function sendVaultSolTransfer(
  env: Bindings,
  recipientAddress: string,
  lamports: number,
  connection?: Connection
): Promise<string> {
  const conn = connection ?? createSolanaConnection(env);
  const prepared = await prepareVaultTransfer(env, recipientAddress, lamports, conn);
  const sent = await broadcastVaultTransfer(env, prepared.rawTxBase64, conn);
  if (!sent) {
    throw new SolanaServiceError('Vault transfer failed: broadcast rejected by RPC', 503);
  }

  for (let attempt = 0; attempt < 15; attempt++) {
    const status = await getPayoutChainStatus(
      env,
      prepared.signature,
      prepared.lastValidBlockHeight,
      conn
    );
    if (status === 'confirmed') return prepared.signature;
    if (status === 'failed' || status === 'expired') {
      throw new SolanaServiceError(`Vault transfer failed: transaction ${status}`, 503);
    }
    await sleep(1_000);
  }
  throw new SolanaServiceError('Vault transfer not confirmed in time', 503);
}
