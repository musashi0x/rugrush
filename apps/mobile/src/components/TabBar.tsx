import React, { useState } from 'react';
import { Pressable, StyleSheet, Text, View, useWindowDimensions } from 'react-native';
import * as Haptics from 'expo-haptics';
import { pirateTheme } from '../theme/pirateTheme';
import { Sprite, spriteHeight } from './art/Sprite';
import { SPRITES, type SpriteName, type SpriteSheet } from './art/sprites';

const { colors, type } = pirateTheme;
const WAVE_TILE = 180;

export interface TabSpec<T extends string> {
  id: T;
  label: string;
  sprite: SpriteName;
}

export interface TabBarProps<T extends string> {
  tabs: readonly TabSpec<T>[];
  selected: T;
  onSelect: (tab: T) => void;
  bottomInset: number;
  /** Small status light on one tab (wallet connected). */
  badge?: { tab: T; color: string } | null;
}

/**
 * The dock is the waterline: a strip of rolling sea runs along its top edge and the hull
 * colour fills everything beneath. Each icon is a short hand-drawn animation that plays once
 * when its tab is chosen and rests on its neutral pose otherwise.
 */
export function TabBar<T extends string>({
  tabs,
  selected,
  onSelect,
  bottomInset,
  badge,
}: TabBarProps<T>) {
  const { width } = useWindowDimensions();
  // Bumped on every selection so re-selecting after a round trip replays the icon
  const [playSeq, setPlaySeq] = useState(0);

  const strip: SpriteSheet = SPRITES.seaStrip;
  const stripHeight = spriteHeight('seaStrip', WAVE_TILE);
  // Rows below `solidFrom` are plain hull colour; tuck them behind the dock itself
  const solidFrom = strip.meta?.solidFrom ?? strip.frameHeight;
  const overlap = Math.floor(stripHeight * (1 - solidFrom / strip.frameHeight));

  return (
    <View>
      <Sprite
        name="seaStrip"
        width={WAVE_TILE}
        repeatX={Math.ceil(width / WAVE_TILE) + 1}
        style={{ marginBottom: -overlap }}
      />
      <View
        style={[styles.dock, { paddingBottom: Math.max(bottomInset - 2, 4) }]}
        accessibilityRole="tablist"
      >
        <View style={styles.dockInner}>
          {tabs.map((tab) => {
            const active = tab.id === selected;
            return (
              <Pressable
                key={tab.id}
                style={styles.tab}
                onPress={() => {
                  if (active) return;
                  void Haptics.selectionAsync().catch(() => {});
                  setPlaySeq((n) => n + 1);
                  onSelect(tab.id);
                }}
                accessibilityRole="tab"
                accessibilityState={{ selected: active }}
                accessibilityLabel={tab.label}
                android_ripple={{ color: 'rgba(255,255,255,0.06)', borderless: true, radius: 44 }}
              >
                <View style={[styles.iconBox, active && styles.iconBoxActive]}>
                  {active ? (
                    <Sprite name={tab.sprite} width={30} playKey={playSeq} />
                  ) : (
                    <Sprite name={tab.sprite} width={24} frame={0} style={styles.iconIdle} />
                  )}
                  {badge && badge.tab === tab.id ? (
                    <View style={[styles.badge, { backgroundColor: badge.color }]} />
                  ) : null}
                </View>
                <Text style={[styles.label, active && styles.labelActive]}>{tab.label}</Text>
                <View style={[styles.keel, active && styles.keelActive]} />
              </Pressable>
            );
          })}
        </View>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  dock: {
    backgroundColor: colors.pirateHull,
    paddingTop: 0,
    alignItems: 'center',
  },
  dockInner: {
    flexDirection: 'row',
    width: '100%',
    maxWidth: 540,
  },
  tab: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'flex-end',
    gap: 1,
    paddingBottom: 1,
  },
  iconBox: {
    height: 30,
    alignItems: 'center',
    justifyContent: 'flex-end',
  },
  // The chosen icon rides a little higher, up into the waves
  iconBoxActive: {
    transform: [{ translateY: -4 }],
  },
  iconIdle: {
    opacity: 0.52,
  },
  badge: {
    position: 'absolute',
    top: 2,
    right: -5,
    width: 8,
    height: 8,
    borderRadius: 4,
    borderWidth: 1.5,
    borderColor: colors.ink,
  },
  label: {
    ...type.label,
    fontSize: 10.5,
    lineHeight: 13,
    color: colors.slate,
  },
  labelActive: {
    color: colors.treasureGold,
  },
  keel: {
    width: 20,
    height: 2.5,
    borderRadius: 2,
    backgroundColor: 'transparent',
    marginTop: 1,
  },
  keelActive: {
    backgroundColor: colors.treasureGold,
  },
});
