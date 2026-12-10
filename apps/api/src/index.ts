import { Hono } from 'hono';
import { cors } from 'hono/cors';
import { arcadeRoutes } from './routes/arcade';
import { authRoutes, purgeExpiredNonces } from './routes/auth';
import { blitzRoutes, reconcilePayouts, settleExpiredBets } from './routes/blitz';
import { ticketRoutes } from './routes/tickets';
import { reconcileTicketRefunds } from './services/tickets';
import { leaderboardRoutes } from './routes/leaderboard';
import { siteRoutes } from './routes/site';
import type { AppEnv, Bindings } from './types';

export const app = new Hono<AppEnv>();

app.use(
  '*',
  cors({
    origin: '*',
    allowMethods: ['GET', 'POST', 'DELETE', 'OPTIONS'],
    allowHeaders: ['Content-Type', 'Authorization'],
  })
);

app.get('/health', (c) => {
  return c.json({ ok: true, service: 'rugrush-api' });
});

app.route('/api/auth', authRoutes);
app.route('/api/blitz/tickets', ticketRoutes);
app.route('/api/blitz', blitzRoutes);
app.route('/api/arcade', arcadeRoutes);
app.route('/api/leaderboard', leaderboardRoutes);
// Landing page, privacy policy and terms (the dApp Store listing links to them)
app.route('/', siteRoutes);

export default {
  fetch: app.fetch,
  async scheduled(
    _event: ScheduledEvent,
    env: Bindings,
    ctx: ExecutionContext
  ): Promise<void> {
    ctx.waitUntil(runScheduledMaintenance(env));
  },
};

/**
 * Per-minute safety net behind the BetSettler alarm: settle anything still ACTIVE past expiry,
 * drive unconfirmed payouts to confirmation, and drop spent-nonce markers that have expired.
 */
export async function runScheduledMaintenance(env: Bindings): Promise<void> {
  const steps: Array<[string, () => Promise<unknown>]> = [
    ['settleExpiredBets', () => settleExpiredBets(env)],
    ['reconcilePayouts', () => reconcilePayouts(env)],
    ['reconcileTicketRefunds', () => reconcileTicketRefunds(env)],
    ['purgeExpiredNonces', () => purgeExpiredNonces(env)],
  ];
  for (const [name, run] of steps) {
    try {
      await run();
    } catch (err) {
      console.warn(`[Cron] ${name} failed:`, err instanceof Error ? err.message : err);
    }
  }
}

export { BetSettler } from './settler';
