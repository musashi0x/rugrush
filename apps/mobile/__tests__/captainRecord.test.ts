import { describe, expect, it } from 'vitest';
import { captainRecord } from '../src/services/captainRecord';

describe('captainRecord', () => {
  it('is up, with the share of wins, when the captain has won more than lost', () => {
    expect(captainRecord(13, 8)).toEqual({
      wins: 13,
      losses: 8,
      played: 21,
      rateLabel: '61.9%',
      trend: 'up',
      winShare: 13 / 21,
    });
  });

  it('is down when the captain has lost more than won', () => {
    const record = captainRecord(3, 9);
    expect(record.trend).toBe('down');
    expect(record.rateLabel).toBe('25%');
  });

  it('is even at exactly half', () => {
    const record = captainRecord(4, 4);
    expect(record.trend).toBe('even');
    expect(record.rateLabel).toBe('50%');
    expect(record.winShare).toBe(0.5);
  });

  it('drops the decimal when the rate is a whole number', () => {
    expect(captainRecord(3, 1).rateLabel).toBe('75%');
    expect(captainRecord(7, 0).rateLabel).toBe('100%');
    expect(captainRecord(0, 5).rateLabel).toBe('0%');
  });

  it('never prints 50% next to an arrow: a hair either side stays on its side', () => {
    expect(captainRecord(1999, 2000).rateLabel).toBe('49.9%');
    expect(captainRecord(2000, 1999).rateLabel).toBe('50.1%');
  });

  it('has no rate before the first round', () => {
    expect(captainRecord(0, 0)).toEqual({
      wins: 0,
      losses: 0,
      played: 0,
      rateLabel: null,
      trend: 'none',
      winShare: 0,
    });
  });

  it('treats counts that are missing or broken as zero', () => {
    expect(captainRecord(undefined, null).played).toBe(0);
    expect(captainRecord(-3, Number.NaN).played).toBe(0);
    expect(captainRecord(2.9, 1).wins).toBe(2);
  });
});
