import { describe, expect, it } from 'vitest';
import { stageFor } from '../src/navigation/stage';

describe('stageFor', () => {
  it('shows the full-screen sign-in instead of Crew while nobody is signed in', () => {
    expect(stageFor('connect', false)).toBe('login');
  });

  it('shows Crew once a wallet is signed in', () => {
    expect(stageFor('connect', true)).toBe('connect');
  });

  it.each(['arcade', 'blitz', 'leaderboard'] as const)(
    'leaves %s alone whether or not a wallet is signed in',
    (tab) => {
      expect(stageFor(tab, false)).toBe(tab);
      expect(stageFor(tab, true)).toBe(tab);
    },
  );
});
