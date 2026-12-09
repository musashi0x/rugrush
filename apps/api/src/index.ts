import { Hono } from 'hono';
import { cors } from 'hono/cors';
import { arcadeRoutes } from './routes/arcade';
import { authRoutes } from './routes/auth';
import { blitzRoutes, settleExpiredBets } from './routes/blitz';
import { leaderboardRoutes } from './routes/leaderboard';
import type { AppEnv, Bindings } from './types';

export const app = new Hono<AppEnv>();

app.use(
  '*',
  cors({
    origin: '*',
    allowMethods: ['GET', 'POST', 'OPTIONS'],
    allowHeaders: ['Content-Type', 'Authorization'],
  })
);

app.get('/', (c) => {
  return c.json({ ok: true, service: 'rugrush-api' });
});

app.get('/health', (c) => {
  return c.json({ ok: true, service: 'rugrush-api' });
});

app.route('/api/auth', authRoutes);
app.route('/api/blitz', blitzRoutes);
app.route('/api/arcade', arcadeRoutes);
app.route('/api/leaderboard', leaderboardRoutes);

export default {
  fetch: app.fetch,
  async scheduled(
    _event: ScheduledEvent,
    env: Bindings,
    ctx: ExecutionContext
  ): Promise<void> {
    ctx.waitUntil(settleExpiredBets(env));
  },
};
