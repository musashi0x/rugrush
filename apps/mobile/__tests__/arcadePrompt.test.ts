import { describe, expect, it } from 'vitest';
import { arcadePrompt } from '../src/utils/arcadeOverdrive';

describe('arcadePrompt', () => {
  it('numbers the round being played from 1', () => {
    expect(arcadePrompt(0, false)).toBe('Round 1 · Next candle: higher or lower?');
    expect(arcadePrompt(4, false)).toBe('Round 5 · Next candle: higher or lower?');
  });

  it('keeps the number of the round just won while its banner shows', () => {
    expect(arcadePrompt(1, true)).toBe('Round 1 · Next candle: higher or lower?');
    expect(arcadePrompt(5, true)).toBe('Round 5 · Next candle: higher or lower?');
  });

  it('never names a fixed candle number', () => {
    for (let hits = 0; hits < 40; hits++) {
      expect(arcadePrompt(hits, false)).not.toMatch(/Candle \d/);
    }
  });
});
