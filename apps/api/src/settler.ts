import { reconcilePayouts, settleSingleBet, SettlementConflictError } from './routes/blitz';
import type { Bindings, BlitzBetRow } from './types';

const MAX_ATTEMPTS = 6;
const RETRY_DELAY_MS = 5_000;

/**
 * One instance per Blitz bet. Its alarm fires at the bet's expiry and settles it server-side, so
 * the exit price is sampled at expiry instead of whenever the player decides to call /settle.
 * If settlement cannot complete (CoinGecko or RPC hiccup) it retries a few times, then leaves the
 * bet to the per-minute cron sweep.
 */
export class BetSettler {
  constructor(
    private readonly state: DurableObjectState,
    private readonly env: Bindings
  ) {}

  async fetch(request: Request): Promise<Response> {
    const body = (await request.json().catch(() => null)) as {
      bet_id?: string;
      expires_at?: number;
    } | null;

    if (!body?.bet_id || !Number.isFinite(body.expires_at)) {
      return new Response('bet_id and expires_at are required', { status: 400 });
    }

    await this.state.storage.put({ betId: body.bet_id, attempts: 0 });
    await this.state.storage.setAlarm(Number(body.expires_at));
    return new Response('scheduled');
  }

  async alarm(): Promise<void> {
    const betId = await this.state.storage.get<string>('betId');
    if (!betId) return;
    const attempts = Number((await this.state.storage.get<number>('attempts')) ?? 0) + 1;

    let done = false;
    try {
      const bet = await this.env.DB.prepare('SELECT * FROM blitz_bets WHERE id = ?')
        .bind(betId)
        .first<BlitzBetRow>();

      if (!bet) {
        done = true;
      } else {
        const result = await settleSingleBet(this.env, bet);
        if (result.payout_state === 'SENT') {
          await reconcilePayouts(this.env, { betId });
        }
        const after = await this.env.DB.prepare(
          'SELECT payout_state FROM blitz_bets WHERE id = ?'
        )
          .bind(betId)
          .first<{ payout_state: string | null }>();
        done = after?.payout_state !== 'SENT';
      }
    } catch (err) {
      if (!(err instanceof SettlementConflictError)) {
        console.warn(
          `[Settler] bet ${betId} attempt ${attempts} failed:`,
          err instanceof Error ? err.message : err
        );
      }
    }

    if (done || attempts >= MAX_ATTEMPTS) {
      await this.state.storage.deleteAll();
      return;
    }

    await this.state.storage.put('attempts', attempts);
    await this.state.storage.setAlarm(Date.now() + RETRY_DELAY_MS);
  }
}
