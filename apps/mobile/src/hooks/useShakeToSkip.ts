import { useEffect, useRef } from 'react';
import {
  Accelerometer,
  type AccelerometerMeasurement,
} from 'expo-sensors';

export const DEFAULT_SHAKE_MAGNITUDE_THRESHOLD = 1.75; // g-force on X/Y plane
export const DEFAULT_SHAKE_DELTA_THRESHOLD = 1.25; // abrupt delta on X/Y axes
export const DEFAULT_SHAKE_DEBOUNCE_MS = 1000;
export const DEFAULT_ACCELEROMETER_INTERVAL_MS = 100;

export interface ShakeDetectionOptions {
  magnitudeThreshold?: number;
  deltaThreshold?: number;
  debounceMs?: number;
}

export type ShakeSample = Pick<AccelerometerMeasurement, 'x' | 'y'>;

export function isShakeDetected(
  current: ShakeSample,
  previous: ShakeSample | null,
  lastShakeAtMs: number,
  nowMs: number,
  options: ShakeDetectionOptions = {},
): boolean {
  const magnitudeThreshold =
    options.magnitudeThreshold ?? DEFAULT_SHAKE_MAGNITUDE_THRESHOLD;
  const deltaThreshold =
    options.deltaThreshold ?? DEFAULT_SHAKE_DELTA_THRESHOLD;
  const debounceMs = options.debounceMs ?? DEFAULT_SHAKE_DEBOUNCE_MS;

  if (
    !Number.isFinite(current.x) ||
    !Number.isFinite(current.y) ||
    !Number.isFinite(nowMs)
  ) {
    return false;
  }

  if (lastShakeAtMs > 0 && nowMs - lastShakeAtMs < debounceMs) {
    return false;
  }

  const xyMagnitude = Math.hypot(current.x, current.y);
  if (xyMagnitude >= magnitudeThreshold) {
    return true;
  }

  if (previous && Number.isFinite(previous.x) && Number.isFinite(previous.y)) {
    const xyDelta = Math.hypot(current.x - previous.x, current.y - previous.y);
    if (xyDelta >= deltaThreshold) {
      return true;
    }
  }

  return false;
}

export interface UseShakeToSkipOptions extends ShakeDetectionOptions {
  enabled: boolean;
  onShake: () => void;
  updateIntervalMs?: number;
}

export function useShakeToSkip({
  enabled,
  onShake,
  magnitudeThreshold = DEFAULT_SHAKE_MAGNITUDE_THRESHOLD,
  deltaThreshold = DEFAULT_SHAKE_DELTA_THRESHOLD,
  debounceMs = DEFAULT_SHAKE_DEBOUNCE_MS,
  updateIntervalMs = DEFAULT_ACCELEROMETER_INTERVAL_MS,
}: UseShakeToSkipOptions): void {
  const onShakeRef = useRef(onShake);
  useEffect(() => {
    onShakeRef.current = onShake;
  }, [onShake]);

  const prevMeasurementRef = useRef<ShakeSample | null>(null);
  const lastShakeAtRef = useRef<number>(0);

  useEffect(() => {
    if (!enabled) {
      prevMeasurementRef.current = null;
      return;
    }

    let mounted = true;
    let subscription: { remove: () => void } | null = null;

    async function subscribe() {
      try {
        const available = await Accelerometer.isAvailableAsync();
        if (!available || !mounted) {
          return;
        }

        Accelerometer.setUpdateInterval(updateIntervalMs);
        subscription = Accelerometer.addListener((measurement) => {
          const nowMs = Date.now();
          const detected = isShakeDetected(
            measurement,
            prevMeasurementRef.current,
            lastShakeAtRef.current,
            nowMs,
            { magnitudeThreshold, deltaThreshold, debounceMs },
          );
          prevMeasurementRef.current = { x: measurement.x, y: measurement.y };

          if (detected) {
            lastShakeAtRef.current = nowMs;
            onShakeRef.current();
          }
        });
      } catch {
        // Sensor unavailable in test/emulator without accelerometer hardware
      }
    }

    void subscribe();

    return () => {
      mounted = false;
      subscription?.remove();
      subscription = null;
    };
  }, [
    debounceMs,
    deltaThreshold,
    enabled,
    magnitudeThreshold,
    updateIntervalMs,
  ]);
}
