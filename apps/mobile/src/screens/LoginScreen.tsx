import { SeekerConnectButton } from '@solana-mobile/seeker-connect-react-native';
import React, { useEffect } from 'react';
import {
  BackHandler,
  Pressable,
  StyleSheet,
  Text,
  View,
  useWindowDimensions,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Sprite, spriteHeight } from '../components/art/Sprite';
import { SPRITES } from '../components/art/sprites';
import { ChunkyButton } from '../components/ui/Buttons';
import type { UseMwaAuthReturn } from '../hooks/useMwaAuth';
import { pirateTheme } from '../theme/pirateTheme';

const CONNECT_PHASE_LABEL = {
  idle: 'Connect wallet',
  nonce: 'Contacting server…',
  wallet: 'Approve in your wallet…',
  verify: 'Verifying signature…',
} as const;

/** Stars around the logo: position as a fraction of the screen, size in dp, own blink rate. */
const STARS = [
  { x: 0.1, y: 0.12, size: 30, fps: 7 },
  { x: 0.84, y: 0.09, size: 22, fps: 9 },
  { x: 0.9, y: 0.33, size: 34, fps: 6 },
  { x: 0.06, y: 0.4, size: 20, fps: 8 },
  { x: 0.74, y: 0.56, size: 24, fps: 7 },
  { x: 0.2, y: 0.6, size: 28, fps: 10 },
] as const;

const SEA_TILE = 300;
const WORDMARK_LINE = 62;

export interface LoginScreenProps {
  auth: UseMwaAuthReturn;
  /** Leave without signing in (the Arcade can be played as a guest). */
  onClose: () => void;
}

/**
 * Sign-in, full screen: the logo, the name and one button, over a slow sea.
 *
 * Everything that moves is a looping sprite sheet: the sunburst turning behind the logo, the
 * logo riding the swell, the stars, the two rows of waves and the ship between them.
 */
export function LoginScreen({ auth, onClose }: LoginScreenProps) {
  const { width, height } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const {
    connectAndSignIn,
    cancelConnect,
    clearError,
    connectPhase,
    error,
    isConnecting,
    isRestoring,
    preferredWalletKind,
  } = auth;

  useEffect(() => {
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      onClose();
      return true;
    });
    return () => sub.remove();
  }, [onClose]);

  const logoWidth = Math.round(Math.min(300, width * 0.72, height * 0.36));
  const logoCell = spriteHeight('loginLogo', logoWidth);
  const logoTop = Math.round(height * 0.33 - logoCell / 2);
  const wordmarkTop = logoTop + Math.round(logoCell * 0.9);
  // The coin sits below the middle of its cell; the sunburst turns about the coin
  const raysWidth = Math.round(logoWidth * 2.1);
  const raysLeft = Math.round((width - raysWidth) / 2);
  const raysTop = Math.round(logoTop + logoCell * 0.5 - raysWidth / 2);

  const seaHeight = spriteHeight('seaStrip', SEA_TILE);
  const seaSolid =
    (SPRITES.seaStrip.meta?.solidFrom ?? SPRITES.seaStrip.frameHeight) / SPRITES.seaStrip.frameHeight;
  const seaTiles = Math.ceil(width / SEA_TILE) + 2;
  // The front row ends at the bottom of the screen; the back row rides higher behind it
  const frontLift = insets.bottom + 6;
  const backLift = frontLift + Math.round(seaHeight * 0.42);
  const shipWidth = 76;
  const shipBottom = backLift + Math.round(seaHeight * seaSolid * 0.3);

  return (
    <View style={styles.root}>
      <View pointerEvents="none" style={StyleSheet.absoluteFill}>
        <Sprite
          name="loginRays"
          width={raysWidth}
          style={[styles.layer, { left: raysLeft, top: raysTop }]}
        />
        {STARS.map((star) => (
          <Sprite
            key={`${star.x}-${star.y}`}
            name="loginTwinkle"
            width={star.size}
            fps={star.fps}
            style={[styles.layer, { left: width * star.x, top: height * star.y }]}
          />
        ))}

        {/* The sea: a far row, a ship riding between the rows, a near row, then deep water */}
        <Sprite
          name="seaStrip"
          width={SEA_TILE}
          repeatX={seaTiles}
          fps={5}
          style={[styles.layer, styles.farSea, { left: -SEA_TILE * 0.45, bottom: backLift }]}
        />
        <Sprite
          name="shipRide"
          width={shipWidth}
          style={[
            styles.layer,
            { right: width * 0.1, bottom: shipBottom },
          ]}
        />
        <Sprite
          name="seaStrip"
          width={SEA_TILE}
          repeatX={seaTiles}
          style={[styles.layer, { left: 0, bottom: frontLift }]}
        />
        <View style={[styles.layer, styles.deepWater, { height: frontLift + 1 }]} />
      </View>

      <Pressable
        onPress={onClose}
        hitSlop={14}
        accessibilityRole="button"
        accessibilityLabel="Close sign in"
        style={[styles.close, { top: insets.top + 10 }]}
      >
        <Text style={styles.closeGlyph}>✕</Text>
      </Pressable>

      <Sprite
        name="loginLogo"
        width={logoWidth}
        style={[styles.layer, { left: Math.round((width - logoWidth) / 2), top: logoTop }]}
      />
      <Text
        allowFontScaling={false}
        accessibilityRole="header"
        style={[styles.wordmark, { top: wordmarkTop }]}
      >
        RugRush
      </Text>

      {/* Right under the name: logo, name and button read as one group */}
      <View style={[styles.dock, { top: wordmarkTop + WORDMARK_LINE + 26 }]}>
        {preferredWalletKind === 'seeker' && !isConnecting && !isRestoring ? (
          // On a Seeker the official native button starts the same sign-in
          <SeekerConnectButton
            variant="sign-in"
            theme="dark"
            style={styles.seekerButton}
            onPress={() => void connectAndSignIn()}
            accessibilityLabel="Sign in with Seeker"
          />
        ) : (
          <ChunkyButton
            label={CONNECT_PHASE_LABEL[connectPhase]}
            onPress={() => void connectAndSignIn()}
            busy={isConnecting || isRestoring}
            accessibilityLabel="Connect Solana Wallet"
          />
        )}
        {preferredWalletKind === 'seeker' && !isConnecting && !isRestoring ? (
          // Seeker Connect has not been run on a device yet: keep every other wallet one tap away
          <Pressable
            onPress={() => void connectAndSignIn('mwa')}
            hitSlop={10}
            accessibilityRole="button"
            accessibilityLabel="Use another wallet"
          >
            <Text style={styles.cancel}>Use another wallet</Text>
          </Pressable>
        ) : null}
        {connectPhase === 'wallet' ? (
          <Pressable
            onPress={cancelConnect}
            hitSlop={10}
            accessibilityRole="button"
            accessibilityLabel="Cancel sign in"
          >
            <Text style={styles.cancel}>Wallet not responding? Cancel</Text>
          </Pressable>
        ) : null}
        {error ? (
          <Pressable
            onPress={clearError}
            style={styles.errorNote}
            accessibilityRole="button"
            accessibilityLabel={`${error}. Tap to dismiss`}
          >
            <Text style={styles.errorText}>{error}</Text>
          </Pressable>
        ) : null}
      </View>
    </View>
  );
}

const { colors, fonts, type } = pirateTheme;

const styles = StyleSheet.create({
  root: {
    flex: 1,
    overflow: 'hidden',
  },
  layer: {
    position: 'absolute',
  },
  farSea: {
    opacity: 0.5,
  },
  deepWater: {
    left: 0,
    right: 0,
    bottom: 0,
    backgroundColor: colors.pirateHull,
  },
  close: {
    position: 'absolute',
    right: 16,
    width: 40,
    height: 40,
    borderRadius: 20,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'rgba(19, 39, 74, 0.7)',
  },
  closeGlyph: {
    fontFamily: fonts.hudBold,
    fontSize: 20,
    lineHeight: 24,
    color: colors.slate,
  },
  wordmark: {
    position: 'absolute',
    left: 0,
    right: 0,
    textAlign: 'center',
    fontFamily: fonts.display,
    fontSize: 52,
    lineHeight: WORDMARK_LINE,
    letterSpacing: 0.5,
    color: colors.treasureGold,
    textShadowColor: colors.ink,
    textShadowOffset: { width: 3, height: 4 },
    textShadowRadius: 0,
  },
  dock: {
    position: 'absolute',
    left: 32,
    right: 32,
    gap: 12,
  },
  // The native view cannot be measured by React Native: it needs an explicit size
  seekerButton: {
    height: 56,
    alignSelf: 'stretch',
  },
  cancel: {
    ...type.label,
    color: colors.ivory,
    textAlign: 'center',
    textDecorationLine: 'underline',
  },
  errorNote: {
    padding: 12,
    borderRadius: 14,
    borderWidth: 2,
    borderColor: colors.krakenCrimson,
    backgroundColor: 'rgba(40, 14, 30, 0.94)',
  },
  errorText: {
    ...type.body,
    color: colors.ivory,
    textAlign: 'center',
  },
});
