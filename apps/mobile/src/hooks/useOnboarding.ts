import { useCallback, useEffect, useState } from 'react';
import { loadOnboardingSeen, markOnboardingSeen } from '../services/onboarding';

/** `loading` until the device has said whether it has been through the onboarding. */
export type OnboardingStatus = 'loading' | 'show' | 'done';

export interface UseOnboardingReturn {
  status: OnboardingStatus;
  /** The player has been through it (or skipped it): remember that and let them in. */
  finish: () => void;
  /** Show it again, on request. */
  replay: () => void;
}

export function useOnboarding(): UseOnboardingReturn {
  const [status, setStatus] = useState<OnboardingStatus>('loading');

  useEffect(() => {
    let cancelled = false;
    void loadOnboardingSeen().then((seen) => {
      if (!cancelled) setStatus(seen ? 'done' : 'show');
    });
    return () => {
      cancelled = true;
    };
  }, []);

  const finish = useCallback(() => {
    void markOnboardingSeen();
    setStatus('done');
  }, []);
  const replay = useCallback(() => setStatus('show'), []);

  return { status, finish, replay };
}
