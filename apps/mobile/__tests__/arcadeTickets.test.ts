import { describe, expect, it } from 'vitest';
import { arcadePrompt } from '../src/utils/arcadeOverdrive';
import {
  ARCADE_PREFETCH_MAX_AGE_MS,
  arcadeGate,
  isNoTicketsError,
  isPrefetchExpiredError,
  isPrefetchFresh,
  nextRunAction,
  ticketBadge,
} from '../src/utils/arcadeTickets';

describe('arcadeGate', () => {
  it('always offers a signed-in player PLAY, with or without a ticket', () => {
    expect(arcadeGate(true, 3)).toEqual({ action: 'start', label: 'PLAY' });
    expect(arcadeGate(true, 0).label).toBe('PLAY');
  });

  it('opens the ticket counter instead of a run when there is no ticket', () => {
    expect(arcadeGate(true, 0).action).toBe('buy');
  });

  it('lets the server decide while the balance is unknown', () => {
    expect(arcadeGate(true, null).action).toBe('start');
  });

  it('offers a guest the demo run', () => {
    expect(arcadeGate(false, null)).toEqual({ action: 'start', label: 'PLAY DEMO' });
  });
});

describe('nextRunAction', () => {
  it('lets a guest practise again', () => {
    expect(nextRunAction(false, null)).toBe('play');
  });

  it('needs a ticket for another scored run', () => {
    expect(nextRunAction(true, 2)).toBe('play');
    expect(nextRunAction(true, 0)).toBe('buy');
  });

  it('lets the server decide while the balance is unknown', () => {
    expect(nextRunAction(true, null)).toBe('play');
  });
});

describe('ticketBadge', () => {
  it('shows the stack, capped so the header never overflows', () => {
    expect(ticketBadge(null)).toBe('🎟 —');
    expect(ticketBadge(0)).toBe('🎟 0');
    expect(ticketBadge(19)).toBe('🎟 19');
    expect(ticketBadge(1000)).toBe('🎟 999+');
  });
});

describe('isNoTicketsError', () => {
  it('recognises the server refusing a chart for lack of a ticket', () => {
    const refused = Object.assign(new Error('You need a ticket'), { status: 402, code: 'no_tickets' });
    expect(isNoTicketsError(refused)).toBe(true);
    expect(isNoTicketsError(Object.assign(new Error('Slow down'), { status: 429 }))).toBe(false);
    expect(isNoTicketsError(new Error('offline'))).toBe(false);
    expect(isNoTicketsError(null)).toBe(false);
  });
});

describe('arcadePrompt for a guest', () => {
  it('labels a guest round as a demo', () => {
    expect(arcadePrompt(0, false, true)).toBe('Demo 1 · Next candle: higher or lower?');
    expect(arcadePrompt(3, true, true)).toBe('Demo 3 · Next candle: higher or lower?');
  });
});

describe('prefetch expiry helpers', () => {
  it('distinguishes prefetch_expired from a burnt-fuse 410', () => {
    expect(
      isPrefetchExpiredError(
        Object.assign(new Error('Prefetched chart expired'), {
          status: 410,
          code: 'prefetch_expired',
        }),
      ),
    ).toBe(true);
    expect(
      isPrefetchExpiredError(
        Object.assign(new Error('Prefetched chart expired'), { status: 410 }),
      ),
    ).toBe(true);
    expect(
      isPrefetchExpiredError(
        Object.assign(new Error('Time is up for this chart'), {
          status: 410,
          code: 'round_expired',
        }),
      ),
    ).toBe(false);
    expect(isPrefetchExpiredError(null)).toBe(false);
  });

  it('rejects prefetched rounds that sat past the freshness window', () => {
    const now = 500_000;
    expect(isPrefetchFresh({ server_time: now - 10_000 }, now)).toBe(true);
    expect(isPrefetchFresh({ server_time: now - ARCADE_PREFETCH_MAX_AGE_MS }, now)).toBe(false);
    expect(isPrefetchFresh({ server_time: now - 125_000 }, now)).toBe(false);
    expect(isPrefetchFresh({}, now)).toBe(true);
  });
});
