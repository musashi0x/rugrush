# Spec Delta

## Purpose

Provides global Top-50 points and streak leaderboards, caller rank resolution, and Seeker SGT `2×` point aggregation credited directly from ticketed Blitz and Arcade rounds.

## ADDED Requirements

### Requirement: Global top-50 points and streak leaderboards with caller rank
`GET /api/leaderboard` SHALL return up to 50 captains ranked by `total_points` (`entries`) and up to 50 captains ranked by `best_streak` / `current_streak` (`streak_entries`), cached in Cloudflare KV (`leaderboard:top50`) for 60 seconds, along with `caller_rank` and `caller_streak_rank` when a valid bearer JWT is provided.
- Any scored Blitz settlement, scored Arcade guess, scored Arcade timeout, or late-guess `410` SHALL invalidate `leaderboard:top50` immediately so points and active streaks stay fresh.

#### Scenario: Unauthenticated user fetches global leaderboard
- **WHEN** a client requests `GET /api/leaderboard` without an `Authorization` header
- **THEN** the backend returns HTTP `200` with `entries`, `streak_entries`, `caller_rank: null`, and `caller_streak_rank: null`

#### Scenario: Authenticated user fetches leaderboard with personal rank
- **WHEN** an authenticated client requests `GET /api/leaderboard` with a valid bearer JWT
- **THEN** the backend returns HTTP `200` with both Top-50 boards and the authenticated wallet's `caller_rank` and `caller_streak_rank`

### Requirement: Retired guest session score claim
Guest Arcade rounds are unscored practice and SHALL never be converted into leaderboard points. `POST /api/leaderboard/submit` (JWT-protected) SHALL return HTTP `410` with `code: 'practice_only'` so older clients receive a clear explanation rather than a `404`.

#### Scenario: Client attempts to submit practice Arcade session scores
- **WHEN** an authenticated client calls `POST /api/leaderboard/submit`
- **THEN** the backend returns HTTP `410` with `code: 'practice_only'` and does not modify `users.total_points`
