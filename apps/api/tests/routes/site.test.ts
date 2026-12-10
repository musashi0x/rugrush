import { describe, expect, it } from 'vitest';
import { app } from '../../src/index';
import { createTestEnv } from '../helpers/testEnv';

async function page(path: string, overrides?: Parameters<typeof createTestEnv>[0]) {
  const { env } = createTestEnv(overrides);
  const res = await app.request(path, {}, env);
  return { res, html: await res.text() };
}

describe('Public pages', () => {
  it.each(['/', '/privacy', '/terms'])('%s is an HTML page naming the app', async (path) => {
    const { res, html } = await page(path);
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toMatch(/^text\/html/);
    expect(html).toContain('<!DOCTYPE html>');
    expect(html).toContain('RugRush');
  });

  it('the privacy policy lists exactly what is stored and how to delete it', async () => {
    const { html } = await page('/privacy');
    for (const stored of ['wallet address', 'scores', 'wagers', '.skr', 'push notification token']) {
      expect(html).toContain(stored);
    }
    expect(html).toContain('Delete my data');
    // What survives deletion is said out loud
    expect(html).toContain('transaction signatures');
  });

  it('the privacy policy names the RPC provider and does not overstate what sign-out clears', async () => {
    const { html } = await page('/privacy');
    expect(html).toContain('RPC provider');
    expect(html).not.toContain('share your data with anyone else');
    expect(html).not.toContain('Signing out or deleting your data removes them');
    // The unfinished wager is what protects a stake already sent, so it stays on the device
    expect(html).toContain('stays on the device until');
    // A stuck payout can hold a deletion back for longer than a moment
    expect(html).not.toContain('for a moment only');
    expect(html).toContain('until its payout is confirmed');
  });

  it('the terms say the game runs on Devnet with no real-money value', async () => {
    const { html } = await page('/terms');
    expect(html).toContain('Devnet');
    expect(html).toContain('no monetary value');
  });

  it('every page links the other two and names the support contact', async () => {
    const { html } = await page('/', { SUPPORT_CONTACT: 'mailto:crew@example.com' });
    expect(html).toContain('href="/privacy"');
    expect(html).toContain('href="/terms"');
    expect(html).toContain('href="mailto:crew@example.com"');
  });

  it('a support contact that is not a link is escaped, not injected', async () => {
    const { html } = await page('/', { SUPPORT_CONTACT: '"><script>alert(1)</script>' });
    expect(html).not.toContain('<script>alert(1)</script>');
  });

  it('keeps the JSON health check', async () => {
    const { env } = createTestEnv();
    const res = await app.request('/health', {}, env);
    expect(await res.json()).toEqual({ ok: true, service: 'rugrush-api' });
  });
});
