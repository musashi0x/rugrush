import { describe, expect, it } from 'vitest';
import { splitPodium, streakBoard } from '../src/services/streakBoard';
import type { LeaderboardEntry, LeaderboardResponse } from '../src/types/api';

function entry(
  wallet: string,
  rank: number,
  best: number,
  current = 0,
  points = 0,
): LeaderboardEntry {
  return {
    rank,
    wallet_address: wallet,
    has_seeker_sgt: 0,
    total_points: points,
    current_streak: current,
    best_streak: best,
    wins: 0,
    losses: 0,
  };
}

function response(change: Partial<LeaderboardResponse>): LeaderboardResponse {
  return { updated_at: 1, entries: [], caller_rank: null, ...change };
}

describe('streakBoard', () => {
  it("uses the server's streak board and the caller's place on it as they are", () => {
    const fromServer = [entry('longest', 1, 9), entry('second', 2, 5)];
    const board = streakBoard(
      response({
        entries: [entry('rich', 1, 2, 0, 9000)],
        streak_entries: fromServer,
        caller_streak_rank: 53,
      }),
      'someone-else',
    );
    expect(board.entries).toBe(fromServer);
    expect(board.callerRank).toBe(53);
  });

  it('has no place for a caller the server did not rank', () => {
    const board = streakBoard(response({ streak_entries: [], caller_streak_rank: null }), 'me');
    expect(board.callerRank).toBeNull();
  });

  describe('against a server that does not send streaks yet', () => {
    const olderServer = response({
      entries: [
        entry('rich', 1, 2, 0, 9000),
        entry('tiedPoorer', 2, 5, 0, 800),
        entry('onARun', 3, 5, 5, 300),
        entry('longest', 4, 9, 0, 100),
        entry('never', 5, 0, 0, 50),
      ],
    });

    it('ranks the bounty board by best streak, then the streak they are on, then bounty', () => {
      const board = streakBoard(olderServer, null);
      expect(board.entries.map((e) => [e.rank, e.wallet_address])).toEqual([
        [1, 'longest'],
        [2, 'onARun'],
        [3, 'tiedPoorer'],
        [4, 'rich'],
      ]);
    });

    it('leaves the bounty ranks of the original entries alone', () => {
      streakBoard(olderServer, null);
      expect(olderServer.entries.map((e) => e.rank)).toEqual([1, 2, 3, 4, 5]);
    });

    it("finds the caller's place in that list, or none when they are not in it", () => {
      expect(streakBoard(olderServer, 'onARun').callerRank).toBe(2);
      expect(streakBoard(olderServer, 'never').callerRank).toBeNull();
      expect(streakBoard(olderServer, 'not-listed').callerRank).toBeNull();
    });
  });
});

describe('splitPodium', () => {
  const board = [1, 2, 3, 4, 5].map((rank) => entry(`w${rank}`, rank, 1));

  it('pins the first three up as posters and lists the rest', () => {
    const { podium, rest } = splitPodium(board);
    expect(podium.map((e) => e.rank)).toEqual([1, 2, 3]);
    expect(rest.map((e) => e.rank)).toEqual([4, 5]);
  });

  it('still pins up a board of one or two captains', () => {
    expect(splitPodium(board.slice(0, 2))).toEqual({ podium: board.slice(0, 2), rest: [] });
    expect(splitPodium(board.slice(0, 1))).toEqual({ podium: board.slice(0, 1), rest: [] });
  });

  it('has nothing to pin on an empty board', () => {
    expect(splitPodium([])).toEqual({ podium: [], rest: [] });
  });
});
