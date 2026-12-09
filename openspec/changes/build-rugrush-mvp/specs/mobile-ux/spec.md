# Spec Delta

## Purpose

Defines the native Android mobile UX architecture, hardware-accelerated gesture physics, sensory haptics, motion controls, push notification channels, visual design tokens, and standalone release APK delivery requirements.

## ADDED Requirements

### Requirement: Native Android runtime with anime pirate design system
The mobile app SHALL be a native Expo React Native Android app (no PWA/WebView wrappers) styled with an **anime pirate** theme—cel-shaded ink borders, wanted-poster token cards, and nautical compass timers—using these color tokens: Abyssal Sea (`#0B1020`), Pirate Hull (`#161E35`), Parchment (`#F4E4BC` / `#1A1412`), Treasure Gold (`#FFB800`), Sea-Devil Emerald PUMP (`#00E5A0`), Kraken Crimson DUMP (`#FF3358`), Seeker Haki Violet (`#9945FF`), Ivory (`#F8F4EC`), and Slate (`#9BA8C7`).

#### Scenario: Visual styling consistency across screens
- **WHEN** the user navigates between Connect, Blitz, Arcade, and Leaderboard screens
- **THEN** all screens render natively using the anime pirate color tokens, cel-shaded ink framing, wanted-poster/bounty motifs, and clear PUMP/DUMP directional indicators

### Requirement: 60fps swipe card physics with comic pirate directional stamps
Swipeable prediction cards SHALL track horizontal drag gestures at 60fps, map horizontal translation to card rotation, dynamically interpolate opacity for bold anime-ink PUMP (right) and DUMP (left) stamps, and commit the prediction when released past the activation threshold (or spring back when released below threshold).

#### Scenario: Dragging card past PUMP or DUMP threshold
- **WHEN** a user drags a prediction card horizontally beyond the activation threshold and releases
- **THEN** the card animates off-screen in the swiped direction, triggers a threshold-crossing haptic, and invokes the PUMP or DUMP handler

#### Scenario: Releasing card below threshold
- **WHEN** a user drags a prediction card partially and releases before reaching the activation threshold
- **THEN** the card smoothly springs back to center without submitting a prediction

### Requirement: Differentiated haptic feedback architecture
The mobile client SHALL emit distinct tactile feedback patterns for gesture threshold crossings, MWA transaction confirmations, final-5-second countdown heartbeats, win payouts, and round losses.

#### Scenario: Distinct haptics across Blitz lifecycle
- **WHEN** a user crosses the swipe threshold, confirms a wager, enters the final 5 seconds of a Blitz round, and receives a win or loss settlement
- **THEN** each event triggers its distinct haptic feedback pattern

### Requirement: Accelerometer shake-to-skip control
The Blitz screen SHALL continuously sample the device accelerometer while active and immediately skip the current token card to load the next trending pool when an abrupt shake displacement along the X/Y axes exceeds the shake threshold (with debounce protection).

#### Scenario: User shakes device on Blitz screen
- **WHEN** the user shakes the device while viewing an unlocked Blitz token card
- **THEN** the current card is dismissed and the next trending pool card is presented without submitting a wager

### Requirement: Expo Push Notifications for backgrounded events
The system SHALL support registering an Expo Push Token for an authenticated user and sending push notifications when a 60-second Blitz bet resolves while the app is backgrounded or when an active market asset experiences >15% price volatility within 5 minutes.

#### Scenario: Backgrounded user notified upon Blitz settlement
- **WHEN** a user backgrounds the app after placing a Blitz bet and the bet settles
- **THEN** the backend dispatches an Expo Push Notification containing the token symbol, outcome (`WON`, `LOST`, or `TIE`), and payout/delta summary

### Requirement: Standalone Android release APK verification
The project SHALL assemble a standalone Android release APK (`app-release.apk`) via Expo prebuild and Gradle that installs cleanly via `adb install` and launches without crashes on an Android API 34 emulator equipped with the Solana Mobile Fake Wallet.

#### Scenario: Clean emulator installation and end-to-end journey
- **WHEN** `app-release.apk` is installed on a clean Android API 34 emulator with Solana Mobile Fake Wallet
- **THEN** the app launches cleanly and completes wallet authentication, a Blind Chart Arcade round, a Live 60s Blitz wager and settlement, and a Leaderboard submission without runtime crashes
