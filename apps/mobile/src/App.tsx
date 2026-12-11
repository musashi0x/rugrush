import React, { useCallback, useRef, useState } from 'react';
import { Alert, Platform, StyleSheet, View } from 'react-native';
import { useFonts } from 'expo-font';
import { StatusBar } from 'expo-status-bar';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { useSharedValue } from 'react-native-reanimated';
import {
  SafeAreaProvider,
  useSafeAreaInsets,
} from 'react-native-safe-area-context';
import seaChart from '../assets/art/bg-seachart.png';
import alfaSlabOne from '../assets/fonts/AlfaSlabOne-Regular.ttf';
import barlowMedium from '../assets/fonts/Barlow-Medium.ttf';
import barlowSemiBold from '../assets/fonts/Barlow-SemiBold.ttf';
import barlowCondensedBold from '../assets/fonts/BarlowCondensed-Bold.ttf';
import barlowCondensedMedium from '../assets/fonts/BarlowCondensed-Medium.ttf';
import barlowCondensedSemiBold from '../assets/fonts/BarlowCondensed-SemiBold.ttf';
import { IntroScene } from './components/IntroScene';
import { TabBar, type TabSpec } from './components/TabBar';
import { Tiled } from './components/art/Tiled';
import { TideTransition } from './components/art/TideTransition';
import { WaveWipe } from './components/art/WaveWipe';
import { MwaAuthProvider, useMwaAuthContext } from './hooks/useMwaAuth';
import { useAppMusic } from './hooks/useMusic';
import { useOnboarding } from './hooks/useOnboarding';
import { ArcadeScreen } from './screens/ArcadeScreen';
import { BlitzScreen } from './screens/BlitzScreen';
import { stageFor, type AppTab } from './navigation/stage';
import { ConnectScreen } from './screens/ConnectScreen';
import { LeaderboardScreen } from './screens/LeaderboardScreen';
import { LoginScreen } from './screens/LoginScreen';
import { OnboardingScreen } from './screens/OnboardingScreen';
import { pirateTheme } from './theme/pirateTheme';

export type { AppTab };

const TABS: readonly TabSpec<AppTab>[] = [
  { id: 'arcade', label: 'Arcade', sprite: 'tabArcade' },
  { id: 'blitz', label: 'Blitz', sprite: 'tabBlitz' },
  { id: 'leaderboard', label: 'Bounties', sprite: 'tabBounties' },
  { id: 'connect', label: 'Crew', sprite: 'tabCrew' },
];

// Keys are the PostScript names the theme refers to
const FONTS = {
  'AlfaSlabOne-Regular': alfaSlabOne,
  'Barlow-Medium': barlowMedium,
  'Barlow-SemiBold': barlowSemiBold,
  'BarlowCondensed-Bold': barlowCondensedBold,
  'BarlowCondensed-Medium': barlowCondensedMedium,
  'BarlowCondensed-SemiBold': barlowCondensedSemiBold,
};

function AppShell({ onShowHowToPlay }: { onShowHowToPlay: () => void }) {
  // `selectedTab` is what the dock highlights the instant it is tapped; `activeTab` is the
  // screen actually mounted, which changes while the wave covers the stage.
  const [selectedTab, setSelectedTab] = useState<AppTab>('arcade');
  const [activeTab, setActiveTab] = useState<AppTab>('arcade');
  const [wipeSeq, setWipeSeq] = useState(0);
  // The tab change tide: 0 to 1 the sea runs up over the screen, 1 to 2 it drains back (both rest)
  const tide = useSharedValue(0);
  const insets = useSafeAreaInsets();
  const auth = useMwaAuthContext();
  useAppMusic();

  const arcadeLiveScoredRef = useRef(false);
  const handleArcadeLiveScoredChange = useCallback((live: boolean) => {
    arcadeLiveScoredRef.current = live;
  }, []);

  const commitTab = useCallback((tab: AppTab) => {
    setSelectedTab(tab);
    setWipeSeq((n) => n + 1);
  }, []);

  const goToTab = useCallback(
    (tab: AppTab) => {
      if (tab === selectedTab) return;
      if (activeTab === 'arcade' && arcadeLiveScoredRef.current && Platform.OS !== 'web') {
        Alert.alert(
          'Leave live chart?',
          'Leaving now forfeits this chart, resets your streak, and costs 1 ticket.',
          [
            { text: 'Stay', style: 'cancel' },
            {
              text: 'Forfeit & Leave',
              style: 'destructive',
              onPress: () => commitTab(tab),
            },
          ],
        );
        return;
      }
      commitTab(tab);
    },
    [activeTab, commitTab, selectedTab],
  );
  const goToConnect = useCallback(() => goToTab('connect'), [goToTab]);
  const showSelectedTab = useCallback(
    () => setActiveTab(selectedTab),
    [selectedTab],
  );

  // Crew without a wallet is the sign-in screen: it takes the whole screen, tab bar included
  const stage = stageFor(activeTab, auth.isConnected);
  // Where "close" on the sign-in screen goes back to
  const [lastPlayTab, setLastPlayTab] = useState<AppTab>('arcade');
  if (activeTab !== 'connect' && activeTab !== lastPlayTab) setLastPlayTab(activeTab);
  const leaveLogin = useCallback(() => goToTab(lastPlayTab), [goToTab, lastPlayTab]);

  return (
    <Tiled source={seaChart} tileWidth={256} tileHeight={256} style={styles.root}>
      <StatusBar style="light" />

      <View style={styles.screenStage}>
        <TideTransition
          trigger={wipeSeq}
          tide={tide}
          onCovered={showSelectedTab}
          contentStyle={stage !== 'login' && { paddingTop: insets.top }}
        >
          {stage === 'login' ? (
            <LoginScreen auth={auth} onClose={leaveLogin} />
          ) : stage === 'arcade' ? (
            <ArcadeScreen
              auth={auth}
              onNavigateToConnect={goToConnect}
              onLiveScoredChange={handleArcadeLiveScoredChange}
            />
          ) : stage === 'blitz' ? (
            <BlitzScreen auth={auth} onNavigateToConnect={goToConnect} />
          ) : stage === 'leaderboard' ? (
            <LeaderboardScreen auth={auth} onNavigateToConnect={goToConnect} />
          ) : (
            <ConnectScreen auth={auth} onShowHowToPlay={onShowHowToPlay} />
          )}
        </TideTransition>
      </View>

      {/* Always mounted: on a tab change it rises over the screen, and it waits below the
          screen while the sign-in screen is up so it can rise from there too */}
      <TabBar
        tabs={TABS}
        selected={selectedTab}
        onSelect={goToTab}
        bottomInset={insets.bottom}
        tide={tide}
        hidden={stage === 'login'}
        badge={
          auth.isConnected
            ? {
                tab: 'connect',
                color: auth.hasSeekerSgt
                  ? pirateTheme.colors.seekerHakiViolet
                  : pirateTheme.colors.seaDevilEmerald,
              }
            : null
        }
      />
    </Tiled>
  );
}

/**
 * The app behind its opening sequence. The saved session is restored while the intro plays;
 * the screens are mounted only when the intro hands off, so a blind-chart round does not start
 * counting down behind it.
 *
 * A device that has not been through the onboarding gets that in place of the app, and the app
 * once it is done; a wave covers the change in both directions (Crew can ask for it again).
 */
function Stage() {
  const { isRestoring } = useMwaAuthContext();
  const [appMounted, setAppMounted] = useState(false);
  const [introDone, setIntroDone] = useState(false);
  const mountApp = useCallback(() => setAppMounted(true), []);
  const endIntro = useCallback(() => setIntroDone(true), []);

  const { status: onboardingStatus, finish, replay } = useOnboarding();
  const [swap, setSwap] = useState<{ seq: number; to: 'app' | 'onboarding' }>({
    seq: 0,
    to: 'app',
  });
  const enterApp = useCallback(() => setSwap((s) => ({ seq: s.seq + 1, to: 'app' })), []);
  const showHowToPlay = useCallback(
    () => setSwap((s) => ({ seq: s.seq + 1, to: 'onboarding' })),
    [],
  );
  const applySwap = useCallback(
    () => (swap.to === 'app' ? finish() : replay()),
    [finish, replay, swap.to],
  );

  return (
    <View style={styles.gestureRoot}>
      {!appMounted ? null : onboardingStatus === 'show' ? (
        <OnboardingScreen onDone={enterApp} />
      ) : (
        <AppShell onShowHowToPlay={showHowToPlay} />
      )}
      <WaveWipe trigger={swap.seq} onCovered={applySwap} />
      {introDone ? null : (
        <IntroScene
          ready={!isRestoring && onboardingStatus !== 'loading'}
          onHandOff={mountApp}
          onDone={endIntro}
        />
      )}
    </View>
  );
}

export function App() {
  const [fontsLoaded, fontError] = useFonts(FONTS);
  // A font that fails to load must not brick the app: fall back to system faces
  const ready = fontsLoaded || Boolean(fontError);

  return (
    <GestureHandlerRootView style={styles.gestureRoot}>
      <SafeAreaProvider>
        {ready ? (
          <MwaAuthProvider>
            <Stage />
          </MwaAuthProvider>
        ) : null}
      </SafeAreaProvider>
    </GestureHandlerRootView>
  );
}

export default App;

const styles = StyleSheet.create({
  gestureRoot: {
    flex: 1,
    backgroundColor: pirateTheme.colors.abyssalSea,
  },
  root: {
    flex: 1,
    backgroundColor: pirateTheme.colors.abyssalSea,
  },
  screenStage: {
    flex: 1,
    overflow: 'hidden',
  },
});
