import { describe, expect, it } from 'vitest';
import {
  BLITZ_DURATION_OPTIONS,
  DEFAULT_BLITZ_DURATION_SECONDS,
} from '../src/config/blitzDurations';

describe('Blitz round lengths', () => {
  it('offers 5, 15 and 30 second rounds, shortest first', () => {
    expect(BLITZ_DURATION_OPTIONS).toEqual([5, 15, 30]);
  });

  it('starts on the middle option, 15 seconds', () => {
    expect(DEFAULT_BLITZ_DURATION_SECONDS).toBe(15);
    expect(BLITZ_DURATION_OPTIONS).toContain(DEFAULT_BLITZ_DURATION_SECONDS);
  });
});
