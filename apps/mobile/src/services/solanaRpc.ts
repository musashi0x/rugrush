import { Connection, PublicKey } from '@solana/web3.js';
import { ENV } from '../config/env';

let sharedConnection: Connection | null = null;

/**
 * One HTTP connection for the whole app. Only request/response calls are made on it: nothing
 * here subscribes, so web3.js never opens its WebSocket (the public Devnet endpoint drops those,
 * which used to surface as "ws error: undefined" on every wager).
 */
export function getConnection(): Connection {
  if (!sharedConnection) {
    sharedConnection = new Connection(ENV.solanaRpcUrl, 'confirmed');
  }
  return sharedConnection;
}

export async function getSolBalanceLamports(address: string): Promise<number> {
  return getConnection().getBalance(new PublicKey(address), 'confirmed');
}

export type SignatureOutcome = 'confirmed' | 'failed' | 'expired' | 'timeout' | 'aborted';

function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  if (signal?.aborted) return Promise.resolve();
  return new Promise<void>((resolve) => {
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

/**
 * Waits for a transaction by polling `getSignatureStatuses` over HTTP.
 *  - confirmed: landed successfully
 *  - failed:    landed with an error (no funds moved)
 *  - expired:   never landed and its blockhash is no longer valid, so it never will
 *  - timeout:   still unknown after `timeoutMs` (it may yet land)
 *  - aborted:   caller cancelled the wait early
 */
export async function waitForSignature(
  signature: string,
  lastValidBlockHeight: number | null,
  options: {
    timeoutMs?: number;
    intervalMs?: number;
    connection?: Connection;
    signal?: AbortSignal;
  } = {},
): Promise<SignatureOutcome> {
  const conn = options.connection ?? getConnection();
  const timeoutMs = options.timeoutMs ?? 45_000;
  const intervalMs = options.intervalMs ?? 1_000;
  const signal = options.signal;
  const deadline = Date.now() + timeoutMs;
  let polls = 0;

  while (Date.now() < deadline) {
    if (signal?.aborted) return 'aborted';
    polls += 1;
    try {
      const res = await conn.getSignatureStatuses([signature], {
        searchTransactionHistory: polls % 5 === 0,
      });
      if (signal?.aborted) return 'aborted';
      const status = res.value[0];
      if (status) {
        if (status.err) return 'failed';
        if (
          status.confirmationStatus === 'confirmed' ||
          status.confirmationStatus === 'finalized'
        ) {
          return 'confirmed';
        }
      } else if (lastValidBlockHeight !== null && polls % 4 === 0) {
        const height = await conn.getBlockHeight('confirmed');
        if (signal?.aborted) return 'aborted';
        if (height > lastValidBlockHeight) {
          // One last look with full history before declaring it dead
          const final = await conn.getSignatureStatuses([signature], {
            searchTransactionHistory: true,
          });
          if (signal?.aborted) return 'aborted';
          const finalStatus = final.value[0];
          if (!finalStatus) return 'expired';
          return finalStatus.err ? 'failed' : 'confirmed';
        }
      }
    } catch {
      // Transient RPC error: keep polling until the deadline
    }
    if (signal?.aborted) return 'aborted';
    await sleep(intervalMs, signal);
  }
  return signal?.aborted ? 'aborted' : 'timeout';
}
