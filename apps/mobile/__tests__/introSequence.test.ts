import { describe, expect, it } from 'vitest';
import {
  introCueFor,
  nextIntroPhase,
  type IntroEvent,
  type IntroPhase,
} from '../src/components/introSequence';

function run(events: IntroEvent[], reducedMotion = false, ready = true): IntroPhase[] {
  let phase: IntroPhase = 'roll';
  return events.map((event) => {
    phase = nextIntroPhase(phase, event, { reducedMotion, ready });
    return phase;
  });
}

describe('nextIntroPhase', () => {
  it('plays roll → crown → plunge → wave → reveal → done on sprite and wave events', () => {
    expect(run(['spriteEnd', 'spriteEnd', 'spriteEnd', 'waveCovered', 'waveDone'])).toEqual([
      'crown',
      'plunge',
      'wave',
      'reveal',
      'done',
    ]);
  });

  it('holds the finished logo until the app is ready', () => {
    expect(nextIntroPhase('crown', 'spriteEnd', { reducedMotion: false, ready: false })).toBe(
      'hold',
    );
    expect(nextIntroPhase('hold', 'spriteEnd', { reducedMotion: false, ready: false })).toBe('hold');
    expect(nextIntroPhase('hold', 'ready', { reducedMotion: false, ready: true })).toBe('plunge');
  });

  it.each(['roll', 'crown', 'hold', 'plunge'] as const)('skip jumps from %s to the wave', (phase) => {
    expect(nextIntroPhase(phase, 'skip', { reducedMotion: false, ready: true })).toBe('wave');
  });

  it('does not skip past the logo while the app is still loading', () => {
    // A tap before the app can be shown changes nothing: the scene keeps playing
    expect(nextIntroPhase('roll', 'skip', { reducedMotion: false, ready: false })).toBe('roll');
    expect(nextIntroPhase('crown', 'skip', { reducedMotion: false, ready: false })).toBe('crown');
    expect(nextIntroPhase('hold', 'skip', { reducedMotion: false, ready: false })).toBe('hold');
  });

  it('reduced motion shows the logo, then cuts straight to the app', () => {
    const opts = { reducedMotion: true, ready: true };
    expect(nextIntroPhase('roll', 'spriteEnd', opts)).toBe('hold');
    expect(nextIntroPhase('hold', 'holdElapsed', opts)).toBe('done');
    expect(nextIntroPhase('hold', 'skip', opts)).toBe('done');
  });

  it('reduced motion still waits for the app before cutting', () => {
    const opts = { reducedMotion: true, ready: false };
    expect(nextIntroPhase('hold', 'holdElapsed', opts)).toBe('hold');
    expect(nextIntroPhase('hold', 'ready', { reducedMotion: true, ready: true })).toBe('done');
  });

  it('ignores events that do not belong to the current phase', () => {
    const opts = { reducedMotion: false, ready: true };
    expect(nextIntroPhase('roll', 'waveDone', opts)).toBe('roll');
    expect(nextIntroPhase('roll', 'waveCovered', opts)).toBe('roll');
    expect(nextIntroPhase('wave', 'spriteEnd', opts)).toBe('wave');
    expect(nextIntroPhase('wave', 'skip', opts)).toBe('wave');
    expect(nextIntroPhase('reveal', 'skip', opts)).toBe('reveal');
    expect(nextIntroPhase('done', 'spriteEnd', opts)).toBe('done');
    expect(nextIntroPhase('wave', 'waveDone', opts)).toBe('wave');
  });
});

describe('introCueFor', () => {
  it('gives each moving scene its sound, and the waiting ones none', () => {
    expect(introCueFor('roll')).toBe('roll');
    expect(introCueFor('crown')).toBe('crown');
    expect(introCueFor('plunge')).toBe('plunge');
    expect(introCueFor('wave')).toBe('wave');
    expect(introCueFor('hold')).toBeNull();
    expect(introCueFor('reveal')).toBeNull();
    expect(introCueFor('done')).toBeNull();
  });
});
