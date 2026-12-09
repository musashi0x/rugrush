# Spec Delta

## Purpose

Provides global player rankings, caller rank resolution, streak and point aggregation with Seeker SGT multipliers, and verifiable MWA-signed session score submission.

## ADDED Requirements

### Requirement: Global top-50 leaderboard with caller rank
`GET /api/leaderboard` SHALL return the top 50 players ordered by `total_points` descending (cached in Cloudflare KV for 60 seconds), including each player's `wallet_address`, `has_seeker_sgt`, `total_points`, `current_streak`, `best_streak`, `wins`, and `losses`, along with the caller's own rank and profile summary when an authenticated JWT is provided.

#### Scenario: Unauthenticated user fetches global leaderboard
- **WHEN** a client requests `GET /api/leaderboard` without an `Authorization` header
- **THEN** the backend returns HTTP `200` with up to 50 ranked player entries and `caller_rank: null`

#### Scenario: Authenticated user fetches leaderboard with personal rank
- **WHEN** an authenticated client requests `GET /api/leaderboard` with a valid bearer JWT
- **THEN** the backend returns HTTP `200` with the top 50 global entries and the authenticated wallet's current rank and stats

### Requirement: MWA-signed session score submission
At the conclusion of a Blind Chart Arcade session, the client SHALL allow the player to sign a leaderboard submission payload via MWA and submit it to `POST /api/leaderboard/submit` (JWT-protected), where the backend verifies the Ed25519 signature and reconciles the session's verified D1 round points onto the user's leaderboard totals and invalidates the leaderboard cache.

#### Scenario: Player signs and submits completed arcade session score
- **WHEN** an authenticated player completes an arcade session, signs the submission message via MWA, and posts the session round IDs and signature to `POST /api/leaderboard/submit`
- **THEN** the backend verifies the Ed25519 signature, credits only verified uncredited rounds for that session (applying the SGT 2x multiplier if eligible), updates `users.total_points` and `users.best_streak`, purges the leaderboard KV entry, and returns the updated rank

#### Scenario: Invalid signature or tampered score rejected
- **WHEN** a client submits a leaderboard payload with an invalid Ed25519 signature or claims rounds that do not exist or were already credited
- **THEN** the backend rejects the request with HTTP `401` or `400` and does not modify `users.total_points`
