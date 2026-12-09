import {
  Connection,
  Keypair,
  LAMPORTS_PER_SOL,
  PublicKey,
  SystemProgram,
  Transaction,
  sendAndConfirmTransaction,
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

// Known Seeker Genesis Token (SGT) / SKR mint & group addresses
export const DEFAULT_SGT_MINTS = [
  'SKRbvo6Gf7GondiT3BbTfuRDPqLWei4j2Qy2NPGZhW3',
  'GT2zuHVaZQYZSyQMgJPLzvkmyztfyXg2NJunqFp4p3A4',
  'GT22s89nUWMttMRyzLP2vY4M42u67a455a16a64',
];

export class SolanaServiceError extends Error {
  status: 400 | 503;

  constructor(message: string, status: 400 | 503 = 400) {
    super(message);
    this.name = 'SolanaServiceError';
    this.status = status;
  }
}

export function createSolanaConnection(env: Bindings): Connection {
  return new Connection(env.SOLANA_RPC_URL || 'https://api.devnet.solana.com', 'confirmed');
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

export async function checkSeekerSgtOwnership(
  env: Bindings,
  walletAddress: string,
  debugSgt?: boolean,
  connection?: Connection
): Promise<boolean> {
  if (env.ENVIRONMENT === 'development' && debugSgt === true) {
    return true;
  }

  if (!isValidSolanaAddress(walletAddress)) {
    return false;
  }

  const conn = connection ?? createSolanaConnection(env);
  const owner = new PublicKey(walletAddress);
  const allowedMints = getAllowedSgtMints(env);

  try {
    const [splAccounts, token2022Accounts] = await Promise.all([
      conn.getParsedTokenAccountsByOwner(owner, { programId: TOKEN_PROGRAM_ID }),
      conn.getParsedTokenAccountsByOwner(owner, { programId: TOKEN_2022_PROGRAM_ID }),
    ]);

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
        return true;
      }

      // Check Token-2022 tokenGroupMember extension if present in parsed data
      const extensions = Array.isArray(parsedInfo.extensions) ? parsedInfo.extensions : [];
      for (const ext of extensions) {
        if (
          ext?.extension === 'tokenGroupMember' &&
          ext?.state?.group &&
          allowedMints.has(String(ext.state.group))
        ) {
          return true;
        }
      }
    }

    return false;
  } catch {
    return false;
  }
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
  const program = (ix as { program?: string }).program;

  if (program !== 'spl-memo' && programId !== SPL_MEMO_PROGRAM_ID) {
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

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export async function verifyBlitzWagerTransaction(
  env: Bindings,
  params: {
    signature: string;
    expectedSender: string;
    tokenAddress: string;
    direction: Direction;
  },
  options?: {
    maxAttempts?: number;
    retryDelayMs?: number;
    connection?: Connection;
  }
): Promise<void> {
  const conn = options?.connection ?? createSolanaConnection(env);
  const maxAttempts = options?.maxAttempts ?? 5;
  const retryDelayMs = options?.retryDelayMs ?? 500;

  let tx = null;
  let lastRpcErr: unknown = null;

  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    try {
      tx = await conn.getParsedTransaction(params.signature, {
        commitment: 'confirmed',
        maxSupportedTransactionVersion: 0,
      });
      if (tx !== null) break;
    } catch (err) {
      lastRpcErr = err;
    }
    if (attempt < maxAttempts - 1) {
      await sleep(retryDelayMs * (attempt + 1));
    }
  }

  if (!tx) {
    if (lastRpcErr) {
      throw new SolanaServiceError('Solana RPC unavailable while verifying wager', 503);
    }
    throw new SolanaServiceError('Transaction not found or not confirmed on Devnet', 400);
  }

  if (tx.meta?.err !== null && tx.meta?.err !== undefined) {
    throw new SolanaServiceError('On-chain transaction failed execution', 400);
  }

  const expectedMemo = `blitz:${params.tokenAddress}:${params.direction}`;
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
      400
    );
  }

  if (!hasValidMemo) {
    throw new SolanaServiceError(
      `Transaction missing valid SPL Memo (${expectedMemo})`,
      400
    );
  }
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

export async function sendVaultSolTransfer(
  env: Bindings,
  recipientAddress: string,
  lamports: number,
  connection?: Connection
): Promise<string> {
  if (!isValidSolanaAddress(recipientAddress)) {
    throw new SolanaServiceError('Invalid recipient wallet address', 400);
  }

  const conn = connection ?? createSolanaConnection(env);
  const secretBytes = parseVaultSecretKey(env.VAULT_PRIVATE_KEY);
  const vaultKeypair = await Keypair.fromSecretKey(secretBytes);

  try {
    const rawBalance = await conn.getBalance(vaultKeypair.publicKey);
    const balance = Number(rawBalance);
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
  } catch (err) {
    if (err instanceof SolanaServiceError) throw err;
    throw new SolanaServiceError('Failed to check Vault balance on Devnet RPC', 503);
  }

  try {
    const tx = new Transaction().add(
      SystemProgram.transfer({
        fromPubkey: vaultKeypair.publicKey,
        toPubkey: new PublicKey(recipientAddress),
        lamports,
      })
    );

    return await sendAndConfirmTransaction(conn, tx, [vaultKeypair], {
      commitment: 'confirmed',
    });
  } catch (err) {
    throw new SolanaServiceError(
      err instanceof Error ? `Vault transfer failed: ${err.message}` : 'Vault transfer failed',
      503
    );
  }
}
