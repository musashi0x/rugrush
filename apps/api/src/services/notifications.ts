import type { Bindings, BlitzStatus, BlitzToken } from '../types';

export const EXPO_PUSH_URL = 'https://exp.host/--/api/v2/push/send';
export const EXPO_PUSH_TOKEN_REGEX = /^Expo(nent)?PushToken\[.+\]$/;

export interface ExpoPushMessage {
  to: string;
  sound: 'default';
  title: string;
  body: string;
  data?: Record<string, unknown>;
}

export async function dispatchExpoPushMessages(
  messages: ExpoPushMessage[]
): Promise<{ ok: boolean; sent: number }> {
  const validMessages = messages.filter((m) => EXPO_PUSH_TOKEN_REGEX.test(m.to));
  if (validMessages.length === 0) {
    return { ok: true, sent: 0 };
  }

  try {
    // Expo Push API accepts batches up to 100 messages per request
    let sent = 0;
    for (let i = 0; i < validMessages.length; i += 100) {
      const batch = validMessages.slice(i, i + 100);
      const res = await fetch(EXPO_PUSH_URL, {
        method: 'POST',
        headers: {
          accept: 'application/json',
          'accept-encoding': 'gzip, deflate',
          'content-type': 'application/json',
        },
        body: JSON.stringify(batch.length === 1 ? batch[0] : batch),
      });

      if (!res.ok) {
        console.warn(`[ExpoPush] HTTP ${res.status} while dispatching push notification`);
        return { ok: false, sent };
      }
      sent += batch.length;
    }
    return { ok: true, sent };
  } catch (err) {
    console.warn(
      '[ExpoPush] Failed to dispatch notification:',
      err instanceof Error ? err.message : err
    );
    return { ok: false, sent: 0 };
  }
}

/** Lamports as SOL without trailing zeros: 4_750_000 -> "0.00475". */
function formatSol(lamports: number): string {
  return (lamports / 1_000_000_000).toFixed(9).replace(/\.?0+$/, '');
}

export async function sendBlitzSettlementNotification(
  expoPushToken: string | null | undefined,
  params: {
    betId: string;
    tokenSymbol: string;
    status: Exclude<BlitzStatus, 'ACTIVE'>;
    pointsAwarded: number;
    /** What the win paid, in lamports. Omitted for a signed wager from the first release (0.095 SOL). */
    payoutLamports?: number | null;
    /** A ticket bet that tied: the ticket went back to the player instead of a refund. */
    ticketReturned?: boolean;
  }
): Promise<{ ok: boolean; sent: number }> {
  if (!expoPushToken || !EXPO_PUSH_TOKEN_REGEX.test(expoPushToken)) {
    return { ok: true, sent: 0 };
  }

  let title = 'RugRush Blitz Settled';
  let body = `${params.tokenSymbol} round settled.`;

  if (params.status === 'WON') {
    title = `Treasure Claimed: ${params.tokenSymbol} WON!`;
    body = `${formatSol(params.payoutLamports ?? 95_000_000)} SOL paid to your wallet (+${params.pointsAwarded} pts).`;
  } else if (params.status === 'TIE') {
    title = `Draw at Sea: ${params.tokenSymbol} TIE`;
    body = params.ticketReturned
      ? 'Price ended flat. Your ticket is back in your stack.'
      : 'Price ended flat. Your 0.05 SOL wager was refunded.';
  } else if (params.status === 'LOST') {
    title = `Walk the Plank: ${params.tokenSymbol} LOST`;
    body = `The tide turned on ${params.tokenSymbol}. Streak reset to 0.`;
  }

  return dispatchExpoPushMessages([
    {
      to: expoPushToken,
      sound: 'default',
      title,
      body,
      data: {
        type: 'blitz_settlement',
        bet_id: params.betId,
        status: params.status,
        points_awarded: params.pointsAwarded,
      },
    },
  ]);
}

export async function sendVolatilityAlert(
  env: Bindings,
  token: BlitzToken
): Promise<{ ok: boolean; sent: number }> {
  try {
    const rows = await env.DB.prepare(
      'SELECT expo_push_token FROM users WHERE expo_push_token IS NOT NULL'
    ).all<{ expo_push_token: string }>();

    const tokens = (rows.results ?? [])
      .map((r) => r.expo_push_token)
      .filter((t) => EXPO_PUSH_TOKEN_REGEX.test(t));

    if (tokens.length === 0) {
      return { ok: true, sent: 0 };
    }

    const sign = token.price_change_5m >= 0 ? '+' : '';
    const messages: ExpoPushMessage[] = tokens.map((to) => ({
      to,
      sound: 'default',
      title: `Storm Surge: ${token.symbol} (${sign}${token.price_change_5m.toFixed(1)}%)`,
      body: `${token.name} moved ${sign}${token.price_change_5m.toFixed(1)}% in the last 5m on Solana.`,
      data: {
        type: 'volatility_alert',
        token_address: token.token_address,
        symbol: token.symbol,
        price_change_5m: token.price_change_5m,
      },
    }));

    return dispatchExpoPushMessages(messages);
  } catch (err) {
    console.warn(
      '[ExpoPush] Volatility alert query/dispatch failed:',
      err instanceof Error ? err.message : err
    );
    return { ok: false, sent: 0 };
  }
}
