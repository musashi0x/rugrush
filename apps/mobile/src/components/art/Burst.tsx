import React, { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import type { Direction } from '../../types/api';
import { Sprite } from './Sprite';

export interface BurstProps {
  /** Each new value fires the burst once; null shows nothing. */
  shot: { direction: Direction; seq: number } | null;
  size?: number;
}

/**
 * The flare (PUMP) or splash (DUMP) that marks a call being locked in. Centred over its parent,
 * never blocks touches, and unmounts itself when the last (empty) frame is reached.
 */
export function Burst({ shot, size = 260 }: BurstProps) {
  const [finishedSeq, setFinishedSeq] = useState<number | null>(null);
  if (!shot || finishedSeq === shot.seq) return null;
  return (
    <View pointerEvents="none" style={styles.layer}>
      <Sprite
        key={shot.seq}
        name={shot.direction === 'PUMP' ? 'fxPump' : 'fxDump'}
        width={size}
        onEnd={() => setFinishedSeq(shot.seq)}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  layer: {
    ...StyleSheet.absoluteFill,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
