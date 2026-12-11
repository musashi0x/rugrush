import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  BackHandler,
  ScrollView,
  StyleSheet,
  Text,
  View,
  useWindowDimensions,
  type NativeScrollEvent,
  type NativeSyntheticEvent,
} from 'react-native';
import { useReducedMotion } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import seaChart from '../../assets/art/bg-seachart.png';
import { Sprite } from '../components/art/Sprite';
import { Tiled } from '../components/art/Tiled';
import { ChunkyButton, GhostButton } from '../components/ui/Buttons';
import { NextArrowIcon } from '../components/ui/PirateIcons';
import { useAppMusic } from '../hooks/useMusic';
import { pirateTheme } from '../theme/pirateTheme';
import {
  ONBOARDING_PAGES,
  onboardingAction,
  pageAtOffset,
  type OnboardingPage,
} from '../utils/onboarding';

const { colors, type } = pirateTheme;
const ART_HEIGHT = 200;

export interface OnboardingScreenProps {
  /** The player pressed SET SAIL or Skip. Called once. */
  onDone: () => void;
}

/**
 * The first thing a new player sees after the opening: four pages, one for each part of the
 * game, swiped or stepped through with one button. Everything that moves is a looping sprite.
 */
export function OnboardingScreen({ onDone }: OnboardingScreenProps) {
  const { width } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const reducedMotion = useReducedMotion();
  const scrollRef = useRef<React.ComponentRef<typeof ScrollView>>(null);
  const leavingRef = useRef(false);
  const [index, setIndex] = useState(0);
  useAppMusic();

  const action = onboardingAction(index);

  const goTo = useCallback(
    (page: number) => {
      scrollRef.current?.scrollTo({ x: page * width, animated: !reducedMotion });
      // Without a scroll animation no scroll event follows, so the page is named here
      if (reducedMotion) setIndex(page);
    },
    [reducedMotion, width],
  );

  const leave = useCallback(() => {
    if (leavingRef.current) return;
    leavingRef.current = true;
    onDone();
  }, [onDone]);

  // Back steps to the page before; from the first page it does what it always does
  useEffect(() => {
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      if (index === 0) return false;
      goTo(index - 1);
      return true;
    });
    return () => sub.remove();
  }, [goTo, index]);

  const handleScroll = useCallback(
    (event: NativeSyntheticEvent<NativeScrollEvent>) => {
      setIndex(pageAtOffset(event.nativeEvent.contentOffset.x, width));
    },
    [width],
  );

  return (
    <Tiled source={seaChart} tileWidth={256} tileHeight={256} style={styles.root}>
      <View style={[styles.topRow, { marginTop: insets.top + 8 }]}>
        {action.last ? null : (
          <GhostButton onPress={leave} label="SKIP" accessibilityLabel="Skip the introduction">
            {null}
          </GhostButton>
        )}
      </View>

      <ScrollView
        ref={scrollRef}
        horizontal
        pagingEnabled
        showsHorizontalScrollIndicator={false}
        onScroll={handleScroll}
        scrollEventThrottle={16}
        style={styles.pager}
      >
        {ONBOARDING_PAGES.map((page, pageIndex) => (
          <View
            key={page.key}
            style={[styles.page, { width }]}
            accessible
            accessibilityLabel={`${page.kicker}. ${page.title}. ${page.body}`}
          >
            <View style={styles.art}>
              <PageArt page={page} playing={pageIndex === index} maxWidth={width - 56} />
            </View>
            <Text style={styles.kicker}>{page.kicker}</Text>
            <Text style={styles.title} numberOfLines={1} adjustsFontSizeToFit>
              {page.title}
            </Text>
            <Text style={styles.body}>{page.body}</Text>
          </View>
        ))}
      </ScrollView>

      <View
        style={styles.dots}
        accessible
        accessibilityLabel={`Page ${index + 1} of ${ONBOARDING_PAGES.length}`}
      >
        {ONBOARDING_PAGES.map((page, pageIndex) => (
          <View key={page.key} style={[styles.dot, pageIndex === index && styles.dotActive]} />
        ))}
      </View>

      <View style={[styles.dock, { paddingBottom: insets.bottom + 18 }]}>
        <ChunkyButton
          label={action.label}
          icon={<NextArrowIcon size={24} />}
          tone="gold"
          onPress={action.last ? leave : () => goTo(index + 1)}
          accessibilityLabel={action.last ? 'Set sail: into the game' : 'Next page'}
        />
      </View>
    </Tiled>
  );
}

/** The picture of a page, built from the game's own sprites. */
function PageArt({
  page,
  playing,
  maxWidth,
}: {
  page: OnboardingPage;
  playing: boolean;
  maxWidth: number;
}) {
  switch (page.key) {
    case 'arcade':
      // The hidden candle between the two calls
      return (
        <View style={styles.artRow}>
          <View style={styles.call}>
            <Sprite name="dumpAnchor" width={84} playing={playing} />
            <Text style={[styles.callLabel, styles.callDump]}>◄ DUMP</Text>
          </View>
          <Sprite name="fog" width={120} playing={playing} />
          <View style={styles.call}>
            <Sprite name="pumpFlare" width={84} playing={playing} />
            <Text style={[styles.callLabel, styles.callPump]}>PUMP ►</Text>
          </View>
        </View>
      );
    case 'blitz':
      return <Sprite name="sceneWin" width={Math.min(340, maxWidth)} playing={playing} />;
    case 'tickets':
      return <Sprite name="coinSpin" width={150} playing={playing} />;
    case 'bounties':
      return <Sprite name="flagWave" width={200} playing={playing} />;
  }
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
    backgroundColor: colors.abyssalSea,
  },
  topRow: {
    height: 44,
    paddingHorizontal: 16,
    flexDirection: 'row',
    justifyContent: 'flex-end',
  },
  pager: {
    flex: 1,
  },
  page: {
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 28,
  },
  art: {
    height: ART_HEIGHT,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 28,
  },
  artRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  call: {
    alignItems: 'center',
    gap: 6,
  },
  callLabel: {
    ...type.label,
  },
  callDump: {
    color: colors.krakenCrimson,
  },
  callPump: {
    color: colors.seaDevilEmerald,
  },
  kicker: {
    ...type.label,
    color: colors.treasureGold,
    marginBottom: 8,
  },
  title: {
    ...type.hero,
    color: colors.ivory,
    textAlign: 'center',
    marginBottom: 14,
  },
  body: {
    ...type.body,
    fontSize: 17,
    lineHeight: 26,
    color: colors.ivory,
    textAlign: 'center',
    maxWidth: 340,
  },
  dots: {
    flexDirection: 'row',
    justifyContent: 'center',
    gap: 8,
    paddingVertical: 18,
  },
  dot: {
    width: 10,
    height: 10,
    borderRadius: 5,
    backgroundColor: colors.hullHighlight,
    borderWidth: 2,
    borderColor: colors.ink,
  },
  dotActive: {
    width: 26,
    backgroundColor: colors.treasureGold,
  },
  dock: {
    paddingHorizontal: 16,
  },
});
