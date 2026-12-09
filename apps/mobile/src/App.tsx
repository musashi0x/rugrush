import React, { useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { StatusBar } from 'expo-status-bar';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import {
  SafeAreaProvider,
  useSafeAreaInsets,
} from 'react-native-safe-area-context';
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
  badge: string;
}

const TABS: TabConfig[] = [
  { id: 'arcade', label: 'Arcade', badge: '🕯️' },
  { id: 'blitz', label: 'Blitz', badge: '⚡' },
  { id: 'leaderboard', label: 'Bounties', badge: '🏴‍☠️' },
  { id: 'connect', label: 'Crew', badge: '⚓' },
];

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
          styles.tabBar,
          { paddingBottom: Math.max(insets.bottom, pirateTheme.spacing.sm) },
        ]}
      >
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
                <Text style={styles.tabEmoji}>{tab.badge}</Text>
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
  tabBar: {
    flexDirection: 'row',
    backgroundColor: pirateTheme.colors.pirateHull,
    borderTopWidth: 3,
    borderTopColor: pirateTheme.colors.ink,
    paddingHorizontal: pirateTheme.spacing.sm,
    paddingTop: pirateTheme.spacing.sm,
    gap: pirateTheme.spacing.xs + 2,
  },
  tabItem: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 7,
    borderRadius: pirateTheme.radii.md,
    borderWidth: 2,
    borderColor: 'transparent',
    gap: 2,
  },
  tabItemSelected: {
    backgroundColor: pirateTheme.colors.treasureGold,
    borderColor: pirateTheme.colors.ink,
  },
  tabPressed: {
    opacity: 0.85,
  },
  tabIconRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
  },
  tabEmoji: {
    fontSize: 15,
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
    letterSpacing: 0.5,
    color: pirateTheme.colors.slate,
    textTransform: 'uppercase',
  },
  tabLabelSelected: {
    color: pirateTheme.colors.ink,
  },
});
