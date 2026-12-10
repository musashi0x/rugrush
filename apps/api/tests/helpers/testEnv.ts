import { readdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { createSignInMessageText } from '@solana/wallet-standard-util';
import bs58 from 'bs58';
import nacl from 'tweetnacl';
import type { Bindings } from '../../src/types';

export interface MemoryKVEntry {
  value: string;
  expiresAt: number | null;
}

export class MemoryKVNamespace {
  readonly store = new Map<string, MemoryKVEntry>();

  async get(key: string): Promise<string | null> {
    const entry = this.store.get(key);
    if (!entry) return null;
    if (entry.expiresAt !== null && Date.now() >= entry.expiresAt) {
      this.store.delete(key);
      return null;
    }
    return entry.value;
  }

  async put(
    key: string,
    value: string,
    options?: { expirationTtl?: number; expiration?: number }
  ): Promise<void> {
    let expiresAt: number | null = null;
    if (options?.expirationTtl) {
      expiresAt = Date.now() + options.expirationTtl * 1000;
    } else if (options?.expiration) {
      expiresAt = options.expiration * 1000;
    }
    this.store.set(key, { value, expiresAt });
  }

  async delete(key: string): Promise<void> {
    this.store.delete(key);
  }

  async list(options?: { prefix?: string }): Promise<{ keys: { name: string }[] }> {
    const prefix = options?.prefix ?? '';
    const keys: { name: string }[] = [];
    for (const [k, entry] of this.store.entries()) {
      if (entry.expiresAt !== null && Date.now() >= entry.expiresAt) {
        this.store.delete(k);
        continue;
      }
      if (k.startsWith(prefix)) {
        keys.push({ name: k });
      }
    }
    return { keys };
  }
}

class SqliteD1PreparedStatement {
  private readonly db: DatabaseSync;
  private readonly sql: string;
  private readonly params: unknown[];

  constructor(db: DatabaseSync, sql: string, params: unknown[] = []) {
    this.db = db;
    this.sql = sql;
    this.params = params;
  }

  bind(...values: unknown[]): SqliteD1PreparedStatement {
    return new SqliteD1PreparedStatement(
      this.db,
      this.sql,
      values.map((v) => (v === undefined ? null : v))
    );
  }

  async first<T = Record<string, unknown>>(colName?: string): Promise<T | null> {
    const stmt = this.db.prepare(this.sql);
    const row = stmt.get(...(this.params as any[])) as Record<string, unknown> | undefined;
    if (!row) return null;
    const plain = { ...row };
    if (colName) {
      return (plain[colName] as T) ?? null;
    }
    return plain as T;
  }

  async all<T = Record<string, unknown>>(): Promise<{
    results: T[];
    success: boolean;
    meta: Record<string, unknown>;
  }> {
    const stmt = this.db.prepare(this.sql);
    const rows = stmt.all(...(this.params as any[])) as Record<string, unknown>[];
    return {
      results: rows.map((r) => ({ ...r }) as T),
      success: true,
      meta: {},
    };
  }

  async run(): Promise<{
    results: unknown[];
    success: boolean;
    meta: { changes: number; last_row_id: number };
  }> {
    return this.runSync();
  }

  /** Used by `batch`, which must not yield between statements (D1 runs a batch as one unit). */
  runSync(): {
    results: unknown[];
    success: boolean;
    meta: { changes: number; last_row_id: number };
  } {
    const stmt = this.db.prepare(this.sql);
    const info = stmt.run(...(this.params as any[]));
    return {
      results: [],
      success: true,
      meta: {
        changes: Number(info.changes ?? 0),
        last_row_id: Number(info.lastInsertRowid ?? 0),
      },
    };
  }
}

export class SqliteD1Database {
  readonly sqlite: DatabaseSync;

  constructor() {
    this.sqlite = new DatabaseSync(':memory:');
    const migrationsDir = resolve(__dirname, '../../migrations');
    for (const file of readdirSync(migrationsDir).filter((f) => f.endsWith('.sql')).sort()) {
      this.sqlite.exec(readFileSync(resolve(migrationsDir, file), 'utf-8'));
    }
  }

  prepare(sql: string): SqliteD1PreparedStatement {
    return new SqliteD1PreparedStatement(this.sqlite, sql);
  }

  /** Like D1: the statements run in order inside one transaction; any failure rolls all back. */
  async batch(statements: SqliteD1PreparedStatement[]) {
    this.sqlite.exec('BEGIN');
    try {
      const results = [];
      for (const statement of statements) results.push(statement.runSync());
      this.sqlite.exec('COMMIT');
      return results;
    } catch (err) {
      this.sqlite.exec('ROLLBACK');
      throw err;
    }
  }
}

export interface TestWallet {
  publicKeyBase58: string;
  secretKeyBytes: Uint8Array;
  secretKeyBase58: string;
  signMessage: (message: string) => string;
  /** Signs raw bytes and returns the raw 64-byte signature. */
  signBytes: (bytes: Uint8Array) => Uint8Array;
}

export function createTestWallet(): TestWallet {
  const kp = nacl.sign.keyPair();
  const publicKeyBase58 = bs58.encode(kp.publicKey);
  const secretKeyBase58 = bs58.encode(kp.secretKey);
  return {
    publicKeyBase58,
    secretKeyBytes: kp.secretKey,
    secretKeyBase58,
    signMessage(message: string): string {
      const msgBytes = new TextEncoder().encode(message);
      const sig = nacl.sign.detached(msgBytes, kp.secretKey);
      return bs58.encode(sig);
    },
    signBytes(bytes: Uint8Array): Uint8Array {
      return nacl.sign.detached(bytes, kp.secretKey);
    },
  };
}

export interface SiwsPayload {
  domain: string;
  statement: string;
  uri: string;
  version: string;
  chainId: string;
  nonce: string;
  issuedAt: string;
  expirationTime: string;
}

/**
 * Signs a Sign-In With Solana payload the way a wallet does: the standard message text for
 * this wallet's address, returned as the base64 pair `/api/auth/verify` accepts.
 */
export function signSiws(
  wallet: TestWallet,
  payload: SiwsPayload,
  overrides: Partial<SiwsPayload> = {}
): { signed_message: string; signature: string } {
  const text = createSignInMessageText({
    ...payload,
    ...overrides,
    address: wallet.publicKeyBase58,
  });
  const bytes = new TextEncoder().encode(text);
  return {
    signed_message: Buffer.from(bytes).toString('base64'),
    signature: Buffer.from(wallet.signBytes(bytes)).toString('base64'),
  };
}

export function createTestEnv(overrides?: Partial<Bindings>): {
  env: Bindings;
  db: SqliteD1Database;
  kv: MemoryKVNamespace;
  vaultWallet: TestWallet;
} {
  const db = new SqliteD1Database();
  const kv = new MemoryKVNamespace();
  const vaultWallet = createTestWallet();

  const env: Bindings = {
    DB: db as unknown as D1Database,
    CACHE: kv as unknown as KVNamespace,
    COINGECKO_API_KEY: 'test-cg-pro-key',
    VAULT_PRIVATE_KEY: vaultWallet.secretKeyBase58,
    VAULT_PUBLIC_KEY: vaultWallet.publicKeyBase58,
    SOLANA_RPC_URL: 'https://api.devnet.solana.com',
    JWT_SECRET: 'test-jwt-secret-32-chars-minimum-ok',
    ENVIRONMENT: 'development',
    SGT_MINT_ADDRESSES: 'SKRTestMint111111111111111111111111111111111',
    ...overrides,
  };

  return { env, db, kv, vaultWallet };
}
