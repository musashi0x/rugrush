# Spec Delta

## Purpose

Authenticates Solana Seeker users via Mobile Wallet Adapter (MWA) and Sign-In With Solana (SIWS), manages authenticated JWT sessions, detects Seeker Genesis Token (SGT) / SKR perks, and provides Devnet onboarding tooling.

## ADDED Requirements

### Requirement: Single-use SIWS nonce issuance
The system SHALL issue a single-use cryptographic challenge nonce via `POST /api/auth/nonce` for a given `wallet_address`, valid for 300 seconds, along with the human-readable sign-in statement.

#### Scenario: Valid wallet requests a nonce
- **WHEN** a client sends `POST /api/auth/nonce` with a valid Base58 Solana `wallet_address`
- **THEN** the system returns HTTP `200` with `nonce`, `issued_at`, and `statement` ("Sign in to RugRush Arcade. This request will not trigger a blockchain transaction or cost any gas fees.") and stores the nonce with a 300-second TTL

#### Scenario: Missing or malformed wallet address
- **WHEN** a client sends `POST /api/auth/nonce` without a valid Base58 `wallet_address`
- **THEN** the system returns HTTP `400` with an error message and does not issue a nonce

### Requirement: Ed25519 SIWS signature verification and JWT issuance
The system SHALL verify the Base58-encoded Ed25519 signature over `Sign in to RugRush Arcade: <nonce>` via `POST /api/auth/verify`, consume the single-use nonce, upsert the user profile, and return a signed bearer JWT with the user's current profile state.

#### Scenario: Valid signature authenticates the user
- **WHEN** a client submits `wallet_address`, `signature`, and an unexpired `nonce` to `POST /api/auth/verify` and the Ed25519 signature matches `wallet_address`
- **THEN** the system invalidates the nonce, upserts the user record, and returns HTTP `200` with `token` (JWT) and `user` (`wallet_address`, `has_seeker_sgt`, `current_streak`, `best_streak`, `total_points`)

#### Scenario: Expired, unknown, or replayed nonce
- **WHEN** a client submits a nonce that does not exist, has expired past 300 seconds, or was already verified
- **THEN** the system rejects the request with HTTP `401` and does not issue a JWT

#### Scenario: Invalid cryptographic signature
- **WHEN** a client submits a signature that does not verify against `wallet_address` and the challenge message
- **THEN** the system rejects the request with HTTP `401` and does not issue a JWT

### Requirement: Encrypted client session persistence
The mobile client SHALL store the authenticated JWT in encrypted device storage and attach it as an `Authorization: Bearer <JWT>` header on protected API requests.

#### Scenario: Authenticated session restored on launch
- **WHEN** a previously authenticated user relaunches the mobile app with a valid stored JWT
- **THEN** the client attaches the stored bearer token to protected API requests without requiring a new wallet signature

#### Scenario: Protected endpoint called without valid JWT
- **WHEN** a request to a JWT-protected endpoint omits the `Authorization` header or supplies an invalid/expired JWT
- **THEN** the backend returns HTTP `401` and the client prompts the user to re-authenticate via MWA

### Requirement: Seeker Genesis Token (SGT) and SKR perk detection
The system SHALL inspect the connected wallet on-chain for Seeker Genesis Token (SGT) or SKR token holdings, persist `has_seeker_sgt`, unlock a 2x streak scoring multiplier and one complimentary X-Ray token security analysis per session, and support a Devnet debug override toggle for emulator evaluation.

#### Scenario: Wallet holds SGT or SKR token
- **WHEN** a wallet holding an SGT or SKR token completes SIWS verification
- **THEN** the system sets `has_seeker_sgt` to `1`, displays the Seeker badge in the UI, applies a 2x scoring multiplier, and grants one complimentary X-Ray token security analysis for the session

#### Scenario: Devnet debug override enabled on emulator
- **WHEN** an evaluator enables the Seeker SGT debug override toggle in a Devnet environment
- **THEN** the client and session reflect SGT-unlocked perks (badge, 2x multiplier, complimentary X-Ray analysis) for evaluation without requiring a mainnet SGT mint

### Requirement: Devnet SOL airdrop onboarding utility
The mobile client SHALL provide a "Request Devnet Airdrop" action on the connect screen so evaluators using the Solana Mobile Fake Wallet on an emulator can fund their wallet for Devnet wagers.

#### Scenario: Evaluator requests a Devnet airdrop
- **WHEN** an authenticated or connected user taps "Request Devnet Airdrop" on the connect screen
- **THEN** the client requests Devnet SOL for the connected wallet address and displays confirmation or a clear rate-limit error message
