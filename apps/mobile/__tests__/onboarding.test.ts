import { beforeEach, describe, expect, it, vi } from 'vitest';
import { loadOnboardingSeen, markOnboardingSeen } from '../src/services/onboarding';
import { ONBOARDING_PAGES, onboardingAction, pageAtOffset } from '../src/utils/onboarding';

const { store, failing } = vi.hoisted(() => ({
  store: new Map<string, string>(),
  failing: { read: false, write: false },
}));

vi.mock('expo-secure-store', () => ({
  getItemAsync: vi.fn(async (key: string) => {
    if (failing.read) throw new Error('keystore locked');
    return store.get(key) ?? null;
  }),
  setItemAsync: vi.fn(async (key: string, value: string) => {
    if (failing.write) throw new Error('keystore locked');
    store.set(key, value);
  }),
}));

const copy = () =>
  ONBOARDING_PAGES.map((page) => `${page.kicker} ${page.title} ${page.body}`).join(' ');
const count = (needle: string) => copy().split(needle).length - 1;

describe('the onboarding pages', () => {
  it('walks a new player through the Arcade, Blitz, tickets and the bounty board', () => {
    expect(ONBOARDING_PAGES.map((page) => page.key)).toEqual([
      'arcade',
      'blitz',
      'tickets',
      'bounties',
    ]);
  });

  it('opens on the part that needs no wallet and no money', () => {
    expect(ONBOARDING_PAGES[0].body).toMatch(/free/i);
    expect(ONBOARDING_PAGES[0].body).toMatch(/no wallet/i);
  });

  it('quotes no price and no payout: they can differ from one token pool to the next', () => {
    expect(copy()).not.toMatch(/\d\.\d/);
    expect(copy()).not.toMatch(/\d\s*(SOL|lamports|x\b|×)/i);
  });

  it('counts no candles: how many a chart shows is the chart\'s business', () => {
    expect(copy()).not.toMatch(/31|thirty|\d+\s*candles/i);
    expect(ONBOARDING_PAGES[0].body).toMatch(/next candle/i);
  });

  it('says each fact once', () => {
    expect(count('Devnet')).toBe(1);
    expect(count('Seeker')).toBe(1);
    expect(count('wallet approval')).toBe(1);
  });

  it('keeps every page short enough to read at a glance', () => {
    for (const page of ONBOARDING_PAGES) {
      expect(page.kicker.length).toBeLessThanOrEqual(10);
      // One line of the display face on a phone
      expect(page.title.length).toBeLessThanOrEqual(15);
      expect(page.body.length).toBeLessThanOrEqual(150);
    }
  });
});

describe('onboardingAction', () => {
  it('moves on until the last page, which lets the player into the game', () => {
    const last = ONBOARDING_PAGES.length - 1;
    expect(onboardingAction(0)).toEqual({ label: 'NEXT', last: false });
    expect(onboardingAction(last - 1)).toEqual({ label: 'NEXT', last: false });
    expect(onboardingAction(last)).toEqual({ label: 'SET SAIL', last: true });
  });
});

describe('pageAtOffset', () => {
  it('names the page the scroll rests nearest to', () => {
    expect(pageAtOffset(0, 400)).toBe(0);
    expect(pageAtOffset(190, 400)).toBe(0);
    expect(pageAtOffset(210, 400)).toBe(1);
    expect(pageAtOffset(1200, 400)).toBe(3);
  });

  it('never leaves the pages, whatever an overscroll reports', () => {
    expect(pageAtOffset(-80, 400)).toBe(0);
    expect(pageAtOffset(9000, 400)).toBe(ONBOARDING_PAGES.length - 1);
    expect(pageAtOffset(300, 0)).toBe(0);
  });
});

describe('remembering that the onboarding was seen', () => {
  beforeEach(() => {
    store.clear();
    failing.read = false;
    failing.write = false;
  });

  it('is unseen on a fresh install and seen from then on', async () => {
    expect(await loadOnboardingSeen()).toBe(false);
    await markOnboardingSeen();
    expect(await loadOnboardingSeen()).toBe(true);
  });

  it('does not stand between the player and the game when the store cannot be read', async () => {
    failing.read = true;
    expect(await loadOnboardingSeen()).toBe(true);
  });

  it('survives a store that cannot be written', async () => {
    failing.write = true;
    await expect(markOnboardingSeen()).resolves.toBeUndefined();
  });
});
