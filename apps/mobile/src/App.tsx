import React, { useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { StatusBar } from 'expo-status-bar';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import {
  SafeAreaProvider,
  useSafeAreaInsets,
} from 'react-native-safe-area-context';
import {
  HakiBoltIcon,
  JollyRogerIcon,
  LogPoseIcon,
  StrawHatIcon,
} from './components/OnePieceIcons';
import { MwaAuthProvider, useMwaAuthContext } from './hooks/useMwaAuth';
import { ArcadeScreen } from './screens/ArcadeScreen';
import { BlitzScreen } from './screens/BlitzScreen';
import { ConnectScreen } from './screens/ConnectScreen';
import { LeaderboardScreen } from './screens/LeaderboardScreen';
import { pirateTheme } from './theme/pirateTheme';

export type AppTab = 'arcade' | 'blitz' | 'leaderboard' | 'connect';

interface TabConfig {
  id: AppTab;
  label: string;
}

const TABS: TabConfig[] = [
  { id: 'arcade', label: 'Arcade' },
  { id: 'blitz', label: 'Blitz' },
  { id: 'leaderboard', label: 'Bounties' },
  { id: 'connect', label: 'Crew' },
];

function renderTabIcon(id: AppTab, selected: boolean) {
  const size = 20;
  const ink = pirateTheme.colors.ink;
  switch (id) {
    case 'arcade':
      return (
        <LogPoseIcon
          size={size}
          color={selected ? pirateTheme.colors.ivory : pirateTheme.colors.logPoseCyan}
          accentColor={selected ? pirateTheme.colors.strawHatRed : pirateTheme.colors.treasureGold}
          inkColor={ink}
        />
      );
    case 'blitz':
      return (
        <HakiBoltIcon
          size={size}
          color={selected ? pirateTheme.colors.ivory : pirateTheme.colors.treasureGold}
          accentColor={selected ? pirateTheme.colors.strawHatRed : pirateTheme.colors.seekerHakiViolet}
          inkColor={ink}
        />
      );
    case 'leaderboard':
      return (
        <JollyRogerIcon
          size={size}
          color={pirateTheme.colors.ivory}
          accentColor={pirateTheme.colors.strawHatRed}
          inkColor={ink}
        />
      );
    case 'connect':
      return (
        <StrawHatIcon
          size={size}
          color={selected ? pirateTheme.colors.ivory : pirateTheme.colors.treasureGold}
          accentColor={pirateTheme.colors.strawHatRed}
          inkColor={ink}
        />
      );
  }
}

function AppShell() {
  const [activeTab, setActiveTab] = useState<AppTab>('arcade');
  const insets = useSafeAreaInsets();
  const auth = useMwaAuthContext();

  return (
    <View style={styles.root}>
      <StatusBar style="light" />

      <View style={styles.screenStage}>
        {activeTab === 'arcade' ? (
          <ArcadeScreen
            auth={auth}
            onNavigateToConnect={() => setActiveTab('connect')}
            onNavigateToLeaderboard={() => setActiveTab('leaderboard')}
          />
        ) : activeTab === 'blitz' ? (
          <BlitzScreen
            auth={auth}
            onNavigateToConnect={() => setActiveTab('connect')}
          />
        ) : activeTab === 'leaderboard' ? (
          <LeaderboardScreen
            auth={auth}
            onNavigateToConnect={() => setActiveTab('connect')}
          />
        ) : (
          <ConnectScreen auth={auth} />
        )}
      </View>

      <View
        style={[
          styles.dockWrapper,
          { paddingBottom: Math.max(insets.bottom, pirateTheme.spacing.sm) },
        ]}
      >
        <View style={styles.tabBar}>
          {TABS.map((tab) => {
            const selected = activeTab === tab.id;
            const showConnectedDot = tab.id === 'connect' && auth.isConnected;
            return (
              <Pressable
                key={tab.id}
                onPress={() => setActiveTab(tab.id)}
                style={({ pressed }) => [
                  styles.tabItem,
                  selected && styles.tabItemSelected,
                  pressed && styles.tabPressed,
                ]}
                accessibilityRole="tab"
                accessibilityState={{ selected }}
                accessibilityLabel={tab.label}
              >
                <View style={styles.tabIconRow}>
                  {renderTabIcon(tab.id, selected)}
                  {showConnectedDot ? (
                    <View
                      style={[
                        styles.statusDot,
                        auth.hasSeekerSgt
                          ? styles.statusDotSgt
                          : styles.statusDotConnected,
                      ]}
                    />
                  ) : null}
                </View>
                <Text
                  style={[
                    styles.tabLabel,
                    selected && styles.tabLabelSelected,
                  ]}
                >
                  {tab.label}
                </Text>
              </Pressable>
            );
          })}
        </View>
      </View>
    </View>
  );
}

export function App() {
  return (
    <GestureHandlerRootView style={styles.gestureRoot}>
      <SafeAreaProvider>
        <MwaAuthProvider>
          <AppShell />
        </MwaAuthProvider>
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
  },
  dockWrapper: {
    paddingHorizontal: pirateTheme.spacing.md,
    paddingTop: pirateTheme.spacing.xs,
    backgroundColor: pirateTheme.colors.abyssalSea,
  },
  tabBar: {
    flexDirection: 'row',
    backgroundColor: pirateTheme.colors.pirateHull,
    borderRadius: pirateTheme.radii.xl,
    padding: 6,
    gap: 6,
    ...pirateTheme.celBorder(3, pirateTheme.colors.ink),
    ...pirateTheme.celShadow(4, 4, pirateTheme.colors.ink),
  },
  tabItem: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 8,
    borderRadius: pirateTheme.radii.lg,
    borderWidth: 2,
    borderColor: 'transparent',
    gap: 3,
  },
  tabItemSelected: {
    backgroundColor: pirateTheme.colors.treasureGold,
    borderColor: pirateTheme.colors.ink,
    ...pirateTheme.celShadow(2, 2, pirateTheme.colors.ink),
  },
  tabPressed: {
    transform: [{ translateY: 1 }],
    opacity: 0.9,
  },
  tabIconRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
  },
  statusDot: {
    width: 7,
    height: 7,
    borderRadius: 4,
    borderWidth: 1,
    borderColor: pirateTheme.colors.ink,
  },
  statusDotConnected: {
    backgroundColor: pirateTheme.colors.seaDevilEmerald,
  },
  statusDotSgt: {
    backgroundColor: pirateTheme.colors.seekerHakiViolet,
  },
  tabLabel: {
    fontSize: 10,
    fontWeight: '900',
    letterSpacing: 0.6,
    color: pirateTheme.colors.slate,
    textTransform: 'uppercase',
  },
  tabLabelSelected: {
    color: pirateTheme.colors.ink,
  },
});
