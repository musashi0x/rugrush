/**
 * The opening sequence as a state machine, kept apart from the component so the order of the
 * scenes can be tested without rendering anything.
 *
 *   roll    the coin rolls in and settles
 *   crown   the hat lands on it and it becomes the logo
 *   hold    the finished logo waits (only while the app is still loading)
 *   plunge  the logo drops into the sea
 *   wave    the wave rises over the empty scene
 *   reveal  the wave is covering the screen: the app is swapped in underneath and the wave
 *           carries on off the top
 *   done    the intro is gone
 */
export type IntroPhase = 'roll' | 'crown' | 'hold' | 'plunge' | 'wave' | 'reveal' | 'done';

export type IntroEvent =
  /** The sprite of the current scene reached its last frame. */
  | 'spriteEnd'
  /** Fonts and the saved session finished loading. */
  | 'ready'
  /** Reduced motion only: the still logo has been shown long enough. */
  | 'holdElapsed'
  | 'waveCovered'
  | 'waveDone'
  /** The player tapped to skip. */
  | 'skip';

export interface IntroOptions {
  /** The system asks for no animation: show the logo, then cut to the app. */
  reducedMotion: boolean;
  /** Whether the app underneath can be shown yet. */
  ready: boolean;
}

/** Where the sequence goes when the logo may leave the screen. */
function leave(opts: IntroOptions, animated: IntroPhase): IntroPhase {
  if (!opts.ready) return 'hold';
  return opts.reducedMotion ? 'done' : animated;
}

export function nextIntroPhase(
  phase: IntroPhase,
  event: IntroEvent,
  opts: IntroOptions,
): IntroPhase {
  switch (phase) {
    case 'roll':
      if (event === 'spriteEnd') return opts.reducedMotion ? 'hold' : 'crown';
      // A tap before the app can be shown changes nothing: the scene keeps playing
      if (event === 'skip') return opts.ready ? leave(opts, 'wave') : phase;
      return phase;
    case 'crown':
      if (event === 'spriteEnd') return leave(opts, 'plunge');
      if (event === 'skip') return opts.ready ? leave(opts, 'wave') : phase;
      return phase;
    case 'hold':
      if (event === 'ready' || event === 'holdElapsed') return leave(opts, 'plunge');
      if (event === 'skip') return leave(opts, 'wave');
      return phase;
    case 'plunge':
      if (event === 'spriteEnd' || event === 'skip') return 'wave';
      return phase;
    case 'wave':
      return event === 'waveCovered' ? 'reveal' : phase;
    case 'reveal':
      return event === 'waveDone' ? 'done' : phase;
    case 'done':
      return phase;
  }
}

/** The sound that belongs to a scene of the intro. */
export type IntroCue = 'roll' | 'crown' | 'plunge' | 'wave';

/** Which sound starts with a phase; none for the phases where nothing moves. */
export function introCueFor(phase: IntroPhase): IntroCue | null {
  return phase === 'roll' || phase === 'crown' || phase === 'plunge' || phase === 'wave'
    ? phase
    : null;
}
