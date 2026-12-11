import React, { useEffect, useState } from 'react';
import { msUntilServerTime, serverNow } from '../services/serverClock';
import { FuseTimer } from './FuseTimer';

export interface DemoFuseProps {
  totalMs: number;
  /** A call is locked in (or the loop is held): the spark stops where it is. */
  frozen: boolean;
}

/**
 * The fuse of one how-to-play chart: lit when it mounts, burning for `totalMs`, with nothing at
 * the end of it but the keg's own blast. Give each chart its own `key` to light a fresh one.
 */
export function DemoFuse({ totalMs, frozen }: DemoFuseProps) {
  const [deadlineAt] = useState(() => serverNow() + totalMs);
  const [secondsLeft, setSecondsLeft] = useState(Math.ceil(totalMs / 1000));

  useEffect(() => {
    if (frozen) return;
    const timer = setInterval(
      () => setSecondsLeft(Math.ceil(msUntilServerTime(deadlineAt) / 1000)),
      200,
    );
    return () => clearInterval(timer);
  }, [deadlineAt, frozen]);

  return (
    <FuseTimer
      deadlineAt={deadlineAt}
      totalMs={totalMs}
      secondsLeft={secondsLeft}
      urgentThreshold={3}
      paused={frozen}
      compact
    />
  );
}
