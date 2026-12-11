#!/usr/bin/env python3
"""Renders RugRush's pirate audio from scratch (numpy only, fixed seed, same bytes every run).

    python3 scripts/make_pirate_audio.py            # writes into assets/audio/

Outputs
  blitz-round.wav  "Fair Wind for the Bounty": an original 6/8 sea-jig in D minor, 32 bars. Plays
                   while a Blitz call is live.
  lobby-theme.wav  "Out on the Morning Tide": an original jig in D Dorian with a lift into
                   F major, 32 bars of 6/8: wooden flute and concertina over a harp that runs
                   up the chord and back, strings, the crew humming far off, a ship's bell,
                   frame drum, tambourine and bass. Plays everywhere else in the app.
  tap.wav          the button press: a short knock on a wooden hull.
  result-victory.wav  "Colours Up": a fanfare when a Blitz call wins.
  result-defeat.wav   "Down with the Ship": the tune walks down and the last note sinks.
  result-draw.wav     "Dead Calm": two strokes of the ship's bell over an open chord.
  login-theme.wav     "Harbour Lights": an original tavern waltz in A minor with a lift into
                      C major, 24 bars. Plays on the sign-in screen.
  intro-roll.wav, intro-crown.wav, intro-plunge.wav, intro-wave.wav
                      the opening sequence: the coin rolls in and rings, the hat drops and the
                      logo arrives, the logo dives and splashes, the wave runs up and drains.
The tunes are rendered circularly (note tails and reverb wrap round), so they loop with no seam.

Not made here: coins.wav (the cash register for a payment or a refund) is a recording, "Retro
cash register ka-ching with coin drawer 1" by vadim_makes_sound on Pixabay, cut to 1.6 s and
converted to mono 32 kHz. boom, fever, heartbeat, jitter, rug, slam, tick and win are older files.
"""
from __future__ import annotations

import os
import sys
import wave

import numpy as np

OUT_DIR = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'assets', 'audio')

# ---------------------------------------------------------------------------------------------
# Score
# ---------------------------------------------------------------------------------------------
SR = 32_000
BPM = 116  # dotted quarters per minute: two to the bar
EIGHTH = 60.0 / BPM / 3.0
BAR = EIGHTH * 6
BARS = 32
TOTAL = int(round(BARS * BAR * SR))

NOTE = {'C': 0, 'C#': 1, 'D': 2, 'Eb': 3, 'E': 4, 'F': 5, 'F#': 6, 'G': 7, 'G#': 8, 'A': 9,
        'Bb': 10, 'B': 11}


def midi(name: str) -> int:
    return 12 * (int(name[-1]) + 1) + NOTE[name[:-1]]


def hz(m: float) -> float:
    return 440.0 * 2 ** ((m - 69) / 12)


def bar(text: str) -> list[tuple[int | None, int]]:
    """'D4:2 F4:1 -:1' -> [(midi, eighths)], and checks the bar holds six eighths."""
    notes = []
    for token in text.split():
        name, length = token.split(':')
        notes.append((None if name == '-' else midi(name), int(length)))
    assert sum(n[1] for n in notes) == 6, text
    return notes


# The tune. A: the call. A2: the answer, climbing. B: the lift into F major. A3 = A with the
# whole crew (whistle an octave up, claps), ending on a run back down into bar one.
A = [
    'D4:2 F4:1 A4:2 A4:1',
    'D5:2 C5:1 A4:2 F4:1',
    'G4:2 E4:1 C4:1 E4:1 G4:1',
    'G4:1 A4:1 G4:1 E4:3',
    'D4:2 F4:1 A4:2 D5:1',
    'F5:2 D5:1 Bb4:2 D5:1',
    'E5:2 C#5:1 A4:1 B4:1 C#5:1',
    'D5:3 A4:1 F4:1 E4:1',
]
A2 = [
    'D4:1 E4:1 F4:1 A4:2 F4:1',
    'A4:1 D5:1 E5:1 F5:2 D5:1',
    'E5:2 C5:1 G4:2 C5:1',
    'E5:1 D5:1 C5:1 G4:3',
    'A4:2 D5:1 F5:2 E5:1',
    'D5:2 Bb4:1 F4:1 Bb4:1 D5:1',
    'C#5:2 E5:1 A5:2 G5:1',
    'F5:1 E5:1 D5:1 D5:3',
]
B = [
    'A4:2 C5:1 F5:2 F5:1',
    'E5:2 G5:1 E5:2 C5:1',
    'D5:2 F5:1 A5:2 F5:1',
    'E5:3 C5:2 A4:1',
    'Bb4:2 D5:1 F5:2 D5:1',
    'C5:2 F5:1 A5:2 F5:1',
    'G5:1 F5:1 D5:1 Bb4:1 D5:1 G5:1',
    'A5:3 G5:1 E5:1 C#5:1',
]
MELODY = [bar(b) for b in A + A2 + B + A]

CHORDS = (
    ['Dm', 'Dm', 'C', 'C', 'Dm', 'Bb', 'A', 'Dm'] * 2
    + ['F', 'C', 'Dm', 'Am', 'Bb', 'F', 'Gm', 'A']
    + ['Dm', 'Dm', 'C', 'C', 'Dm', 'Bb', 'A', 'Dm']
)
# (bass root, bass fifth, strummed voicing)
CHORD = {
    'Dm': ('D3', 'A3', ['A3', 'D4', 'F4']),
    'C': ('C3', 'G3', ['G3', 'C4', 'E4']),
    'F': ('F3', 'C3', ['A3', 'C4', 'F4']),
    'Bb': ('Bb2', 'F3', ['Bb3', 'D4', 'F4']),
    'A': ('A2', 'E3', ['A3', 'C#4', 'E4']),
    'Am': ('A2', 'E3', ['A3', 'C4', 'E4']),
    'Gm': ('G2', 'D3', ['Bb3', 'D4', 'G4']),
}
assert len(MELODY) == BARS and len(CHORDS) == BARS

# The lobby: a hornpipe, 16 bars of 4/4 in swung eighths (eight to the bar).
LOBBY_BPM = 108
LOBBY_EIGHTH = 60.0 / LOBBY_BPM / 2.0
LOBBY_BARS = 16
LOBBY_SWING = 0.16  # how late the off-beat eighth sits, in eighths


def bar8(text: str) -> list[tuple[int | None, int]]:
    notes = []
    for token in text.split():
        name, length = token.split(':')
        notes.append((None if name == '-' else midi(name), int(length)))
    assert sum(n[1] for n in notes) == 8, text
    return notes


LOBBY_MELODY = [bar8(b) for b in [
    # the call
    'E4:1 G4:1 B4:2 B4:1 A4:1 G4:2',
    'E4:1 G4:1 B4:2 E5:2 B4:2',
    'A4:1 F#4:1 D4:2 F#4:1 A4:1 D5:2',
    'C5:1 B4:1 A4:2 F#4:2 D4:2',
    'E4:1 G4:1 B4:2 B4:1 A4:1 G4:2',
    'E5:2 C5:1 E5:1 G5:2 E5:2',
    'F#5:1 E5:1 D5:2 A4:1 B4:1 C5:1 D5:1',
    'E5:4 B4:2 D5:2',
    # the lift
    'G5:2 D5:1 B4:1 G4:2 B4:1 D5:1',
    'F#5:2 D5:1 A4:1 F#4:2 A4:1 D5:1',
    'E5:2 B4:1 G4:1 E4:2 G4:1 B4:1',
    'F#5:2 D5:2 B4:4',
    'E5:1 D5:1 C5:2 G4:1 C5:1 E5:2',
    'D5:1 B4:1 G4:2 B4:1 D5:1 G5:2',
    'F#5:1 G5:1 A5:2 F#5:1 E5:1 D5:2',
    'E5:4 -:1 B4:1 G4:1 F#4:1',
]]
LOBBY_CHORDS = ['Em', 'Em', 'D', 'D', 'Em', 'C', 'D', 'Em',
                'G', 'D', 'Em', 'Bm', 'C', 'G', 'D', 'Em']
# (bass root, bass fifth, strummed voicing)
LOBBY_CHORD = {
    'Em': ('E3', 'B2', ['G3', 'B3', 'E4']),
    'D': ('D3', 'A2', ['F#3', 'A3', 'D4']),
    'C': ('C3', 'G2', ['G3', 'C4', 'E4']),
    'G': ('G2', 'D3', ['G3', 'B3', 'D4']),
    'Bm': ('B2', 'F#3', ['F#3', 'B3', 'D4']),
}
assert len(LOBBY_MELODY) == LOBBY_BARS and len(LOBBY_CHORDS) == LOBBY_BARS

# The jig lilt: the middle eighth of each three sits a little late and light.
LILT = [0.0, 0.10, 0.02, 0.0, 0.10, 0.02]
ACCENT = [1.0, 0.72, 0.84, 0.94, 0.72, 0.84]

rng = np.random.default_rng(1719)


def when(bar_index: int, eighth: float) -> float:
    whole = int(eighth) % 6
    return bar_index * BAR + (eighth + LILT[whole]) * EIGHTH


# ---------------------------------------------------------------------------------------------
# Instruments (each returns a mono float array)
# ---------------------------------------------------------------------------------------------
def env(n: int, attack: float, release: float, sr: int = SR) -> np.ndarray:
    e = np.ones(n)
    a = max(1, min(n // 2, int(attack * sr)))
    r = max(1, min(n // 2, int(release * sr)))
    e[:a] = np.sin(np.linspace(0, np.pi / 2, a)) ** 2
    e[-r:] *= np.cos(np.linspace(0, np.pi / 2, r)) ** 2
    return e


def harmonics(freq: np.ndarray | float, n: int, weights, sr: int = SR) -> np.ndarray:
    """Additive tone below Nyquist. `freq` may be an array (vibrato)."""
    f = np.full(n, freq, dtype=float) if np.isscalar(freq) else freq
    phase = 2 * np.pi * np.cumsum(f) / sr
    out = np.zeros(n)
    top = float(np.max(f))
    for k, w in enumerate(weights, start=1):
        if top * k > 0.45 * sr:
            break
        out += w * np.sin(k * phase)
    return out


def squeezebox(m: int, dur: float, vel: float) -> np.ndarray:
    """Concertina: two reeds a few cents apart, reedy odd harmonics, bellows shake."""
    n = int((dur + 0.05) * SR)
    t = np.arange(n) / SR
    weights = [1.0, 0.42, 0.55, 0.22, 0.3, 0.12, 0.16, 0.07, 0.09, 0.04, 0.05]
    tone = np.zeros(n)
    for cents in (-7.0, 6.0):
        tone += harmonics(hz(m + cents / 100), n, weights)
    shake = 1.0 + 0.07 * np.sin(2 * np.pi * 5.6 * t + rng.uniform(0, 6.28))
    swell = 0.82 + 0.18 * np.minimum(1.0, t / 0.09)
    return tone * shake * swell * env(n, 0.012, 0.05) * vel * 0.5


def chip(m: int, dur: float, vel: float) -> np.ndarray:
    """A quarter-duty pulse, the lead voice of an old game cartridge, kept soft."""
    n = int((dur + 0.02) * SR)
    weights = [np.sin(np.pi * k * 0.25) / k for k in range(1, 24)]
    tone = harmonics(hz(m), n, weights)
    t = np.arange(n) / SR
    return tone * (0.55 + 0.45 * np.exp(-t / 0.09)) * env(n, 0.004, 0.03) * vel * 0.6


def brass(m: int, dur: float, vel: float) -> np.ndarray:
    """Low horns: the harmonics open up as the note swells."""
    n = int((dur + 0.08) * SR)
    t = np.arange(n) / SR
    bloom = np.clip(t / 0.12, 0, 1)
    f = hz(m)
    out = np.zeros(n)
    for k in range(1, 12):
        if f * k > 0.45 * SR:
            break
        out += (1.0 / k) * bloom ** (0.4 * (k - 1)) * np.sin(2 * np.pi * f * k * t)
    return out * env(n, 0.05, 0.09) * vel * 0.55


def tambourine(vel: float) -> np.ndarray:
    n = int(0.13 * SR)
    t = np.arange(n) / SR
    noise = rng.standard_normal(n)
    noise = noise - np.convolve(noise, np.ones(5) / 5, mode='same')
    jingle = sum(np.sin(2 * np.pi * f * t + rng.uniform(0, 6.28)) for f in (5200, 6900, 8700, 10400))
    return (noise + 0.25 * jingle) * np.exp(-t / 0.035) * np.minimum(1, t / 0.002) * vel * 0.5


def whistle(m: int, dur: float, vel: float) -> np.ndarray:
    """Tin whistle: nearly a sine, breathy, a scoop into the note and vibrato once it settles."""
    n = int((dur + 0.04) * SR)
    t = np.arange(n) / SR
    scoop = 1.0 - 0.018 * np.exp(-t / 0.022)
    vib = 1.0 + 0.0045 * np.sin(2 * np.pi * 5.3 * t) * np.clip((t - 0.11) / 0.12, 0, 1)
    tone = harmonics(hz(m) * scoop * vib, n, [1.0, 0.22, 0.09, 0.03])
    breath = rng.standard_normal(n)
    breath = np.convolve(breath, np.ones(5) / 5, mode='same') - np.convolve(
        breath, np.ones(41) / 41, mode='same')
    return (tone + 0.05 * breath) * env(n, 0.022, 0.05) * vel


def pluck(m: int, vel: float, decay: float = 0.22) -> np.ndarray:
    """A strummed string: every harmonic dies faster than the one below it."""
    n = int(decay * 5 * SR)
    t = np.arange(n) / SR
    f = hz(m)
    out = np.zeros(n)
    for k in range(1, 15):
        if f * k > 0.45 * SR:
            break
        out += (1.0 / k ** 1.1) * np.sin(2 * np.pi * f * k * t + rng.uniform(0, 6.28)) * np.exp(
            -t / (decay / (1 + 0.35 * (k - 1))))
    out[: int(0.002 * SR)] *= np.linspace(0, 1, int(0.002 * SR))
    return out * vel


def bass(m: int, vel: float) -> np.ndarray:
    """Plucked bass with enough upper harmonics to be heard on a phone speaker."""
    n = int(0.46 * SR)
    t = np.arange(n) / SR
    tone = harmonics(hz(m), n, [1.0, 0.7, 0.45, 0.3, 0.2, 0.12, 0.08])
    return tone * np.exp(-t / 0.17) * env(n, 0.004, 0.06) * vel


def drum(vel: float) -> np.ndarray:
    """Frame drum: a falling thump with a skin slap on top."""
    n = int(0.2 * SR)
    t = np.arange(n) / SR
    f = 62 + 95 * np.exp(-t / 0.028)
    thump = np.sin(2 * np.pi * np.cumsum(f) / SR) * np.exp(-t / 0.07)
    slap = rng.standard_normal(n) * np.exp(-t / 0.006)
    slap = np.convolve(slap, np.ones(9) / 9, mode='same')
    return (thump + 0.5 * slap) * vel


def shaker(vel: float) -> np.ndarray:
    n = int(0.055 * SR)
    t = np.arange(n) / SR
    noise = rng.standard_normal(n)
    noise = noise - np.convolve(noise, np.ones(7) / 7, mode='same')  # keep the top end
    return noise * np.exp(-t / 0.014) * np.minimum(1, t / 0.003) * vel


def clap(vel: float) -> np.ndarray:
    n = int(0.16 * SR)
    t = np.arange(n) / SR
    noise = rng.standard_normal(n)
    band = np.convolve(noise, np.ones(4) / 4, mode='same') - np.convolve(
        noise, np.ones(28) / 28, mode='same')
    shape = np.zeros(n)
    for start in (0.0, 0.011, 0.023):
        shape += np.where(t >= start, np.exp(-(t - start) / (0.012 if start < 0.02 else 0.05)), 0)
    return band * shape * vel * 0.6


# ---------------------------------------------------------------------------------------------
# Arrangement
# ---------------------------------------------------------------------------------------------
def put(track: np.ndarray, at: float, sound: np.ndarray) -> None:
    """Adds a sound at `at` seconds; whatever runs past the end wraps to the start."""
    total = len(track)
    start = int(round(at * SR)) % total
    idx = (start + np.arange(len(sound))) % total
    np.add.at(track, idx, sound)


def room_reverb(source: np.ndarray, decay: float) -> np.ndarray:
    """A wooden room. Convolving in the frequency domain is circular, so the tail of the last
    bar rings into the first and the loop has no seam."""
    total = len(source)
    room_len = int(decay * 4.5 * SR)
    t = np.arange(room_len) / SR
    room = rng.standard_normal(room_len) * np.exp(-t / decay)
    room[: int(0.012 * SR)] = 0
    room /= np.sqrt(np.sum(room ** 2))
    return np.fft.irfft(np.fft.rfft(source) * np.fft.rfft(room, n=total), n=total)


def master(mix: np.ndarray, drive: float, peak: float) -> np.ndarray:
    mix = mix - np.mean(mix)
    mix = np.tanh(mix * drive / np.max(np.abs(mix)))  # gentle glue: peaks fold instead of clipping
    return mix / np.max(np.abs(mix)) * peak


def render_theme() -> np.ndarray:
    lead = np.zeros(TOTAL)
    pipe = np.zeros(TOTAL)
    strum = np.zeros(TOTAL)
    low = np.zeros(TOTAL)
    perc = np.zeros(TOTAL)

    for b in range(BARS):
        section = b // 8  # 0 call, 1 answer, 2 lift, 3 all hands
        pos = 0
        for pitch, length in MELODY[b]:
            if pitch is not None:
                at = when(b, pos)
                dur = length * EIGHTH * (0.94 if length > 1 else 0.86)
                vel = ACCENT[pos % 6] * (1.0 if section != 2 else 0.8)
                put(lead, at, squeezebox(pitch, dur, vel))
                if section == 2:
                    put(pipe, at, whistle(pitch + 12, dur, 0.9 * ACCENT[pos % 6]))
                elif section == 3:
                    put(pipe, at, whistle(pitch + 12, dur, 0.62 * ACCENT[pos % 6]))
                elif section == 1 and length >= 2 and pos in (0, 3):
                    # the answer gets a held third above on the strong beats
                    third = pitch + (3 if (pitch % 12) in (2, 4, 9, 11) else 4)
                    put(pipe, at, whistle(third + 12, dur, 0.34))
            pos += length

        root, fifth, voicing = CHORD[CHORDS[b]]
        put(low, when(b, 0), bass(midi(root), 1.0))
        put(low, when(b, 3), bass(midi(fifth), 0.82))
        if b % 4 == 3:  # a walk-up into the next phrase
            put(low, when(b, 5), bass(midi(root) + 2, 0.6))

        for eighth, vel in ((2, 0.9), (5, 1.0)) if section != 2 else ((1, 0.5), (2, 0.9), (4, 0.5), (5, 1.0)):
            for i, name in enumerate(voicing):
                put(strum, when(b, eighth) + i * 0.011, pluck(midi(name), vel * (0.85 + 0.1 * i)))

        put(perc, when(b, 0), drum(1.0))
        put(perc, when(b, 3), drum(0.7))
        if section >= 1:
            put(perc, when(b, 2), drum(0.32))
        for eighth in range(6):
            put(perc, when(b, eighth), shaker(0.3 * ACCENT[eighth]))
        if section == 3 or (section == 2 and b % 2 == 1):
            put(perc, when(b, 3), clap(0.8))
        if b % 8 == 7:  # a roll into the next section
            for i, eighth in enumerate((4, 4.5, 5, 5.5)):
                put(perc, when(b, int(eighth)) + (eighth % 1) * EIGHTH, drum(0.4 + 0.12 * i))

    dry = 0.30 * lead + 0.20 * pipe + 0.13 * strum + 0.30 * low + 0.34 * perc

    wet = room_reverb(0.30 * lead + 0.34 * pipe + 0.16 * strum + 0.12 * perc, 0.16)
    return master(dry + 0.42 * wet, 1.3, 0.84)


def render_lobby() -> np.ndarray:
    total = int(round(LOBBY_BARS * 8 * LOBBY_EIGHTH * SR))
    lead = np.zeros(total)
    game = np.zeros(total)
    pipe = np.zeros(total)
    horn = np.zeros(total)
    strum = np.zeros(total)
    low = np.zeros(total)
    perc = np.zeros(total)
    bar_len = 8 * LOBBY_EIGHTH
    accent = [1.0, 0.7, 0.86, 0.72, 0.94, 0.7, 0.86, 0.74]

    def at(b: int, eighth: int) -> float:
        return b * bar_len + (eighth + (LOBBY_SWING if eighth % 2 else 0.0)) * LOBBY_EIGHTH

    for b in range(LOBBY_BARS):
        lift = b >= 8
        pos = 0
        for pitch, length in LOBBY_MELODY[b]:
            if pitch is not None:
                dur = length * LOBBY_EIGHTH * (0.92 if length > 1 else 0.8)
                vel = accent[pos % 8]
                put(lead, at(b, pos), squeezebox(pitch, dur, vel * (0.85 if lift else 1.0)))
                put(game, at(b, pos), chip(pitch + 12, min(dur, 0.22), vel))
                if lift:
                    put(pipe, at(b, pos), whistle(pitch + 12, dur, 0.7 * vel))
            pos += length

        root, fifth, voicing = LOBBY_CHORD[LOBBY_CHORDS[b]]
        for eighth, name, vel in ((0, root, 1.0), (2, fifth, 0.7), (4, root, 0.9), (6, fifth, 0.7)):
            put(low, at(b, eighth), bass(midi(name), vel))
        if b % 4 == 3:
            put(low, at(b, 7), bass(midi(root) + 2, 0.55))

        for eighth, vel in ((2, 0.9), (3, 0.4), (6, 1.0), (7, 0.4)):
            for i, name in enumerate(voicing):
                put(strum, at(b, eighth) + i * 0.012, pluck(midi(name), vel * (0.85 + 0.1 * i)))

        if lift:  # horns hold the chord under the tune
            put(horn, at(b, 0), brass(midi(root), bar_len * 0.94, 0.8))
            put(horn, at(b, 0), brass(midi(voicing[1]), bar_len * 0.94, 0.5))

        put(perc, at(b, 0), drum(1.0))
        put(perc, at(b, 4), drum(0.8))
        put(perc, at(b, 3), drum(0.3))
        put(perc, at(b, 2), tambourine(0.9))
        put(perc, at(b, 6), tambourine(1.0))
        for eighth in range(8):
            put(perc, at(b, eighth), shaker(0.24 * accent[eighth]))
        if lift and b % 2 == 1:
            put(perc, at(b, 6), clap(0.7))
        if b % 8 == 7:
            for i, eighth in enumerate((6, 7)):
                put(perc, at(b, eighth), drum(0.5 + 0.15 * i))

    dry = (0.30 * lead + 0.055 * game + 0.17 * pipe + 0.10 * horn + 0.13 * strum
           + 0.30 * low + 0.32 * perc)
    wet = room_reverb(0.30 * lead + 0.05 * game + 0.30 * pipe + 0.14 * horn + 0.16 * strum
                      + 0.10 * perc, 0.18)
    return master(dry + 0.42 * wet, 1.25, 0.8)


def render_tap() -> tuple[np.ndarray, int]:
    """A knuckle on the hull: a pitched thunk, two woody resonances and the contact click."""
    sr = 22_050
    n = int(0.085 * sr)
    t = np.arange(n) / sr
    f = 250 + 190 * np.exp(-t / 0.009)
    thunk = np.sin(2 * np.pi * np.cumsum(f) / sr) * np.exp(-t / 0.017)
    wood = 0.34 * np.sin(2 * np.pi * 905 * t) * np.exp(-t / 0.011) + 0.2 * np.sin(
        2 * np.pi * 1580 * t + 0.6) * np.exp(-t / 0.007)
    click = np.random.default_rng(7).standard_normal(n) * np.exp(-t / 0.0016) * 0.3
    out = (thunk + wood + click) * np.minimum(1, t / 0.0007)
    out[-int(0.006 * sr):] *= np.linspace(1, 0, int(0.006 * sr))
    return out / np.max(np.abs(out)) * 0.8, sr


# ---------------------------------------------------------------------------------------------
# Result stingers: one-shots, rendered straight (not circular) with spare room for the tail
# ---------------------------------------------------------------------------------------------
STINGER_SECONDS = {'victory': 2.8, 'defeat': 2.7, 'draw': 1.8}
STINGER_SPARE = 1.0  # rendered past the end and cut off, so no tail wraps round to the start


def bell(vel: float, f0: float = 1046.5) -> np.ndarray:
    """A small ship's bell: partials that are not quite in tune, the high ones gone first."""
    n = int(1.1 * SR)
    t = np.arange(n) / SR
    out = np.zeros(n)
    for ratio, weight, decay in ((0.5, 0.25, 0.9), (1.0, 1.0, 0.55), (1.19, 0.45, 0.4),
                                 (1.5, 0.3, 0.32), (2.0, 0.5, 0.26), (2.51, 0.22, 0.17),
                                 (3.01, 0.16, 0.12), (4.1, 0.1, 0.08)):
        out += weight * np.sin(2 * np.pi * f0 * ratio * t + rng.uniform(0, 6.28)) * np.exp(
            -t / decay)
    strike = rng.standard_normal(n) * np.exp(-t / 0.003) * 0.4
    return (out + strike) * np.minimum(1, t / 0.001) * vel * 0.4


def sinking(m: int, dur: float, vel: float, drop: float) -> np.ndarray:
    """A concertina note that sags `drop` semitones as the bellows give out."""
    n = int(dur * SR)
    t = np.arange(n) / SR
    sag = np.clip((t - dur * 0.3) / (dur * 0.7), 0, 1) ** 1.6
    weights = [1.0, 0.42, 0.55, 0.22, 0.3, 0.12, 0.16, 0.07, 0.09, 0.04, 0.05]
    tone = np.zeros(n)
    for cents in (-7.0, 6.0):
        tone += harmonics(hz(m + cents / 100) * 2 ** (-drop * sag / 12), n, weights)
    wobble = 1.0 + 0.1 * np.sin(2 * np.pi * 4.2 * t)
    return tone * wobble * env(n, 0.012, dur * 0.5) * vel * 0.5


def finish_stinger(dry: np.ndarray, wet: np.ndarray, seconds: float, decay: float,
                   peak: float) -> np.ndarray:
    out = master(dry + room_reverb(wet, decay), 1.3, peak)[: int(seconds * SR)]
    fade = int(0.14 * SR)
    out[-fade:] *= np.cos(np.linspace(0, np.pi / 2, fade)) ** 2
    return out


def render_victory() -> np.ndarray:
    """"Colours Up": a run up the D major chord, a turn through C, and the whole crew on D."""
    total = int((STINGER_SECONDS['victory'] + STINGER_SPARE) * SR)
    lead, horn, pipe, strum, low, perc = (np.zeros(total) for _ in range(6))
    g = 0.105  # one step of the run
    # (step, note, steps held, weight)
    tune = ((0, 'A4', 1, 0.8), (1, 'D5', 1, 0.85), (2, 'F#5', 1, 0.9), (3, 'A5', 2.6, 1.0),
            (6, 'G5', 1, 0.85), (7, 'A5', 1, 0.9), (8, 'D6', 1.6, 1.0), (11, 'D6', 12.5, 1.0))
    for step, name, held, vel in tune:
        dur = held * g * 0.92
        put(lead, step * g, squeezebox(midi(name), dur, vel))
        put(lead, step * g, 0.22 * chip(midi(name), min(dur, 0.3), vel))
        put(horn, step * g, brass(midi(name) - 12, max(dur, 0.16), 0.9 * vel))
        if step >= 3:
            put(pipe, step * g, whistle(midi(name) + (0 if step >= 8 else 12), dur, 0.6 * vel))
    # The crew's chord under the last two notes: D major, the short one and then the long one
    for step, held in ((8, 1.6), (11, 12.5)):
        for name, vel in (('D3', 1.0), ('A3', 0.8), ('D4', 0.8), ('F#4', 0.7)):
            put(horn, step * g, brass(midi(name), held * g * 0.92, vel * 0.7))
        for name, vel in (('A4', 0.7), ('F#5', 0.6)):
            put(lead, step * g, squeezebox(midi(name), held * g * 0.92, vel * 0.6))
    chords = ((0, ('D3', 'A3', 'D4', 'F#4')), (3, ('D3', 'A3', 'D4', 'F#4', 'A4')),
              (6, ('C3', 'G3', 'C4', 'E4')), (8, ('D3', 'A3', 'D4', 'F#4', 'A4')),
              (11, ('D3', 'A3', 'D4', 'F#4', 'A4', 'D5')))
    for step, voicing in chords:
        for i, name in enumerate(voicing):
            put(strum, step * g + i * 0.011, pluck(midi(name), 0.9, 0.3 if step == 11 else 0.2))
    for step, name in ((0, 'D2'), (3, 'D2'), (6, 'C2'), (8, 'D2'), (11, 'D2')):
        put(low, step * g, bass(midi(name), 1.0))
    for step, vel in ((0, 0.9), (3, 0.9), (6, 0.8), (7, 0.6), (8, 1.0), (10, 0.5), (10.5, 0.7),
                      (11, 1.0)):
        put(perc, step * g, drum(vel))
    for step in range(8):
        put(perc, step * g, shaker(0.3))
    put(perc, 8 * g, clap(0.9))
    put(perc, 11 * g, clap(1.0))
    put(perc, 8 * g, tambourine(1.0))
    for i in range(16):  # the tambourine shaken out under the last chord
        put(perc, 11 * g + i * 0.062, tambourine(1.0 * 0.86 ** i))
    dry = (0.30 * lead + 0.20 * horn + 0.16 * pipe + 0.15 * strum + 0.28 * low + 0.30 * perc)
    wet = 0.4 * (0.30 * lead + 0.26 * horn + 0.3 * pipe + 0.16 * strum + 0.1 * perc)
    return finish_stinger(dry, wet, STINGER_SECONDS['victory'], 0.26, 0.9)


def render_defeat() -> np.ndarray:
    """"Down with the Ship": D minor walking down to a last note that sinks."""
    total = int((STINGER_SECONDS['defeat'] + STINGER_SPARE) * SR)
    lead, horn, strum, low, perc = (np.zeros(total) for _ in range(5))
    g = 0.27
    for step, name, vel in ((0, 'A4', 1.0), (1, 'G4', 0.9), (2, 'F4', 0.85), (3, 'E4', 0.85)):
        put(lead, step * g, squeezebox(midi(name), g * 0.95, vel))
        put(lead, step * g, squeezebox(midi(name) - 12, g * 0.95, vel * 0.5))
    last = 4 * g
    put(lead, last, sinking(midi('D4'), 1.5, 1.0, 1.7))
    put(lead, last, sinking(midi('D3'), 1.5, 0.6, 1.7))
    # Dm, Bb, A, then the empty fifth of D: no third left in it
    for step, names in ((0, ('D3', 'F3', 'A3')), (2, ('Bb2', 'D3', 'F3')), (3, ('A2', 'C#3', 'E3'))):
        for name in names:
            put(horn, step * g, brass(midi(name), g * (1.9 if step == 0 else 0.95), 0.7))
        for i, name in enumerate(names):
            put(strum, step * g + i * 0.02, pluck(midi(name) + 12, 0.7, 0.2))
    for name in ('D2', 'A2'):
        put(horn, last, brass(midi(name), 1.3, 0.8))
    for step, name in ((0, 'D2'), (2, 'Bb1'), (3, 'A1'), (4, 'D2')):
        put(low, step * g, bass(midi(name), 1.0))
    put(perc, 0, drum(1.0))
    put(perc, 2 * g, drum(0.6))
    put(perc, 3 * g, drum(0.7))
    put(perc, last, drum(1.0))
    put(perc, last + 0.13, drum(0.45))
    dry = 0.34 * lead + 0.17 * horn + 0.10 * strum + 0.32 * low + 0.30 * perc
    wet = 0.5 * (0.34 * lead + 0.24 * horn + 0.14 * strum + 0.14 * perc)
    return finish_stinger(dry, wet, STINGER_SECONDS['defeat'], 0.34, 0.9)


def render_draw() -> np.ndarray:
    """"Dead Calm": two strokes of the ship's bell over an open D chord with no third in it,
    and a whistle that ends on a question."""
    total = int((STINGER_SECONDS['draw'] + STINGER_SPARE) * SR)
    ring, pipe, strum, low, perc = (np.zeros(total) for _ in range(5))
    put(ring, 0.0, bell(1.0))
    put(ring, 0.24, bell(0.85))
    for i, name in enumerate(('D3', 'A3', 'D4', 'G4', 'A4')):
        put(strum, i * 0.016, pluck(midi(name), 0.9, 0.3))
    for at, name, dur, vel in ((0.05, 'D5', 0.15, 0.7), (0.24, 'G5', 0.15, 0.8),
                               (0.43, 'A5', 0.6, 0.9)):
        put(pipe, at, whistle(midi(name), dur, vel))
    put(low, 0.0, bass(midi('D2'), 0.9))
    put(perc, 0.0, drum(0.7))
    put(perc, 0.24, shaker(0.5))
    dry = 0.30 * ring + 0.20 * pipe + 0.18 * strum + 0.26 * low + 0.22 * perc
    wet = 0.45 * (0.3 * ring + 0.3 * pipe + 0.18 * strum + 0.1 * perc)
    return finish_stinger(dry, wet, STINGER_SECONDS['draw'], 0.3, 0.85)


# ---------------------------------------------------------------------------------------------
# The sign-in tune: "Harbour Lights", a tavern waltz. A minor, lifting into C major.
# ---------------------------------------------------------------------------------------------
LOGIN_BPM = 132  # quarters a minute, three to the bar
LOGIN_EIGHTH = 60.0 / LOGIN_BPM / 2.0
LOGIN_MELODY = [bar(b) for b in [
    # the call
    'A4:2 C5:2 E5:2', 'D5:3 C5:1 B4:2', 'C5:2 A4:2 C5:2', 'B4:4 E4:2',
    'A4:2 C5:2 E5:2', 'F5:3 E5:1 D5:2', 'E5:2 D5:2 B4:2', 'A4:6',
    # the answer, turning to C
    'A4:2 C5:2 E5:2', 'D5:3 C5:1 B4:2', 'C5:2 E5:2 G5:2', 'G5:4 E5:2',
    'F5:2 A5:2 G5:2', 'E5:3 D5:1 C5:2', 'D5:2 B4:2 G4:2', 'C5:4 -:2',
    # the lift, and home again
    'E5:2 G5:2 C6:2', 'B5:3 A5:1 G5:2', 'A5:2 F5:2 A5:2', 'G5:4 E5:2',
    'F5:2 E5:2 D5:2', 'E5:2 C5:2 A4:2', 'B4:2 G#4:2 E4:2', 'A4:4 E4:2',
]]
LOGIN_CHORDS = ['Am', 'G', 'F', 'E', 'Am', 'Dm', 'E', 'Am',
                'Am', 'G', 'C', 'C', 'F', 'C', 'G', 'C',
                'C', 'G', 'F', 'C', 'Dm', 'Am', 'E', 'Am']
# (bass root, strummed voicing)
LOGIN_CHORD = {
    'Am': ('A2', ['A3', 'C4', 'E4']),
    'G': ('G2', ['G3', 'B3', 'D4']),
    'F': ('F2', ['F3', 'A3', 'C4']),
    'E': ('E2', ['E3', 'G#3', 'B3']),
    'Dm': ('D2', ['D3', 'F3', 'A3']),
    'C': ('C3', ['G3', 'C4', 'E4']),
}
LOGIN_BARS = len(LOGIN_MELODY)


def render_login() -> np.ndarray:
    bar_len = 6 * LOGIN_EIGHTH
    total = int(round(LOGIN_BARS * bar_len * SR))
    lead, game, pipe, horn, strum, low, perc = (np.zeros(total) for _ in range(7))
    accent = [1.0, 0.7, 0.86, 0.7, 0.84, 0.7]

    def at(b: int, eighth: float) -> float:
        return b * bar_len + eighth * LOGIN_EIGHTH

    for b in range(LOGIN_BARS):
        lift = b >= 16
        pos = 0
        for pitch, length in LOGIN_MELODY[b]:
            if pitch is not None:
                dur = length * LOGIN_EIGHTH * (0.94 if length > 1 else 0.82)
                vel = accent[pos % 6]
                put(lead, at(b, pos), squeezebox(pitch, dur, vel * (0.8 if lift else 1.0)))
                put(game, at(b, pos), chip(pitch + 12, min(dur, 0.24), vel))
                if lift:
                    put(pipe, at(b, pos), whistle(pitch, dur, 0.7 * vel))
            pos += length

        root, voicing = LOGIN_CHORD[LOGIN_CHORDS[b]]
        # Oom, pah, pah
        put(low, at(b, 0), bass(midi(root), 1.0))
        if b % 4 == 3:
            put(low, at(b, 5), bass(midi(root) + 2, 0.5))
        for eighth, vel in ((2, 0.85), (4, 0.7)):
            for i, name in enumerate(voicing):
                put(strum, at(b, eighth) + i * 0.013, pluck(midi(name), vel * (0.85 + 0.1 * i)))

        if lift:  # horns hold the chord under the tune
            put(horn, at(b, 0), brass(midi(root) + 12, bar_len * 0.94, 0.8))
            put(horn, at(b, 0), brass(midi(voicing[1]), bar_len * 0.94, 0.5))

        put(perc, at(b, 0), drum(0.9))
        put(perc, at(b, 2), tambourine(0.6))
        put(perc, at(b, 4), tambourine(0.5))
        for eighth in range(6):
            put(perc, at(b, eighth), shaker(0.16 * accent[eighth]))
        if b % 8 == 7:
            put(perc, at(b, 4), drum(0.45))
            put(perc, at(b, 5), drum(0.6))

    dry = (0.30 * lead + 0.05 * game + 0.17 * pipe + 0.10 * horn + 0.14 * strum
           + 0.30 * low + 0.26 * perc)
    wet = room_reverb(0.30 * lead + 0.05 * game + 0.30 * pipe + 0.14 * horn + 0.16 * strum
                      + 0.10 * perc, 0.2)
    return master(dry + 0.45 * wet, 1.25, 0.8)


# ---------------------------------------------------------------------------------------------
# The opening sequence: one sound per scene, timed to the frames of its sprite sheet
# ---------------------------------------------------------------------------------------------
INTRO_FPS = 24.0  # every intro sheet plays at 24 frames a second (components/art/sprites.ts)


def band_noise(n: int, lo: float, hi: float) -> np.ndarray:
    """White noise kept between `lo` and `hi` Hz, with soft edges."""
    spectrum = np.fft.rfft(rng.standard_normal(n))
    f = np.fft.rfftfreq(n, 1 / SR)
    edge = np.clip((f - lo * 0.8) / (lo * 0.2 + 1), 0, 1) * np.clip((hi * 1.2 - f) / (hi * 0.2), 0, 1)
    out = np.fft.irfft(spectrum * edge, n=n)
    return out / (np.max(np.abs(out)) + 1e-9)


def finish_cue(mix: np.ndarray, seconds: float, peak: float, wet: float = 0.0,
               decay: float = 0.2) -> np.ndarray:
    if wet:
        mix = mix + wet * room_reverb(mix, decay)
    out = master(mix, 1.2, peak)[: int(seconds * SR)]
    fade = int(0.08 * SR)
    out[-fade:] *= np.cos(np.linspace(0, np.pi / 2, fade)) ** 2
    out[: int(0.002 * SR)] *= np.linspace(0, 1, int(0.002 * SR))
    return out


def render_intro_roll() -> np.ndarray:
    """The coin rolls in across the deck (frames 0 to 12), rocks to a stop and rings."""
    seconds = 1.0
    n = int((seconds + 0.5) * SR)
    t = np.arange(n) / SR
    stop = 12 / INTRO_FPS
    # Rolling: every turn of the coin is a beat in the rumble and in the ring of its rim
    turn_rate = np.interp(t, [0, stop], [17.0, 8.0])
    turn = 0.5 + 0.5 * np.sin(2 * np.pi * np.cumsum(turn_rate) / SR)
    near = np.interp(t, [0, stop * 0.8, stop, stop + 0.03], [0.15, 1.0, 0.9, 0.0])
    rim = sum(w * np.sin(2 * np.pi * f * t + rng.uniform(0, 6.28))
              for f, w in ((2350, 1.0), (3980, 0.7), (5870, 0.45), (7650, 0.3)))
    rolling = (0.9 * band_noise(n, 260, 1300) * (0.35 + 0.65 * turn)
               + 0.16 * rim * (0.2 + 0.8 * turn ** 2)) * near
    # Rocking to a stop: the wobble gets faster as it gets smaller
    after = np.clip(t - stop, 0, None)
    wobble_rate = 13.0 + 150.0 * after
    wobble = 0.5 + 0.5 * np.sin(2 * np.pi * np.cumsum(wobble_rate) / SR)
    settle = np.where(t >= stop, np.exp(-after / 0.09), 0.0) * wobble
    rocking = settle * (0.22 * rim + 0.5 * band_noise(n, 500, 2600))
    # ... and the clear ring of gold once it is still
    ring = np.where(t >= stop, np.exp(-after / 0.22), 0.0) * (
        np.sin(2 * np.pi * 4186 * t) + 0.5 * np.sin(2 * np.pi * 6272 * t)
        + 0.3 * np.sin(2 * np.pi * 2093 * t))
    return finish_cue(rolling + rocking + 0.2 * ring, seconds, 0.8, wet=0.25, decay=0.12)


def render_intro_crown() -> np.ndarray:
    """The hat drops (a falling whoosh), lands on frame 7, and the logo arrives on frame 8."""
    seconds = 1.9
    n = int((seconds + 0.8) * SR)
    t = np.arange(n) / SR
    land = 7 / INTRO_FPS
    logo = 8 / INTRO_FPS
    fall = np.clip(t / land, 0, 1)
    falling = np.where(t < land, fall ** 1.6, np.exp(-(t - land) / 0.012))
    whoosh = falling * (band_noise(n, 3000, 7500) * (1 - fall) + band_noise(n, 1000, 3200)
                        * np.sin(np.pi * fall) + band_noise(n, 300, 1100) * fall)
    track = 1.5 * whoosh
    put(track, land, 0.9 * drum(1.0))
    paf = band_noise(int(0.09 * SR), 500, 2600)
    put(track, land, 0.5 * paf * np.exp(-np.arange(len(paf)) / SR / 0.02))

    sting = np.zeros(n)
    for name, vel in (('D4', 0.9), ('F#4', 0.75), ('A4', 0.8), ('D5', 0.7)):
        put(sting, logo, 0.55 * brass(midi(name), 0.75, vel))
    for i, name in enumerate(('D3', 'A3', 'D4', 'F#4', 'A4', 'D5')):
        put(sting, logo + i * 0.01, 0.5 * pluck(midi(name), 0.9, 0.3))
    put(sting, logo, 0.9 * bass(midi('D2'), 1.0))
    put(sting, logo, 0.8 * bell(1.0, hz(midi('D6'))))
    for i, name in enumerate(('D6', 'F#6', 'A6', 'D7')):  # the twinkle running up off the gold
        put(sting, logo + 0.05 + i * 0.05, 0.3 * chip(midi(name), 0.1, 0.9))
    put(sting, logo + 0.27, 0.45 * bell(0.7, hz(midi('A6'))))
    put(sting, logo, 0.7 * tambourine(1.0))
    shimmer = band_noise(int(0.7 * SR), 5000, 12000)
    put(sting, logo, 0.16 * shimmer * np.exp(-np.arange(len(shimmer)) / SR / 0.2))
    return finish_cue(track + sting + 0.35 * room_reverb(sting, 0.28), seconds, 0.88)


def render_intro_plunge() -> np.ndarray:
    """The logo hops (frames 4 to 7), dives, and hits the water on frame 10."""
    seconds = 1.3
    n = int((seconds + 0.5) * SR)
    t = np.arange(n) / SR
    hop, dive, splash = 4 / INTRO_FPS, 7.5 / INTRO_FPS, 10 / INTRO_FPS
    # A slide whistle: up with the hop, then all the way down
    freq = np.interp(t, [hop, dive, splash], [520.0, 1250.0, 260.0])
    voiced = np.interp(t, [hop, hop + 0.02, splash - 0.015, splash], [0.0, 1.0, 1.0, 0.0])
    slide = harmonics(freq, n, [1.0, 0.25, 0.08]) * voiced

    after = np.clip(t - splash, 0, None)
    wet_gate = (t >= splash).astype(float)
    body = band_noise(n, 500, 5200) * wet_gate * np.exp(-after / 0.14) * np.minimum(1, after / 0.004)
    spray = band_noise(n, 3200, 10000) * wet_gate * np.exp(-after / 0.3) * np.minimum(1, after / 0.03)
    ploomp_freq = 70 + 150 * np.exp(-after / 0.05)
    ploomp = np.sin(2 * np.pi * np.cumsum(ploomp_freq) / SR) * wet_gate * np.exp(-after / 0.11)
    track = 0.3 * slide + 0.75 * body + 0.4 * spray + 0.8 * ploomp
    for at, start, vel in ((0.07, 620, 0.5), (0.15, 880, 0.45), (0.21, 700, 0.35), (0.3, 1100, 0.3),
                           (0.37, 820, 0.22)):  # bubbles coming back up
        m = int(0.045 * SR)
        tb = np.arange(m) / SR
        blip = np.sin(2 * np.pi * np.cumsum(start * (1 + 6.0 * tb)) / SR) * np.sin(np.pi * tb / 0.045)
        put(track, splash + at, vel * 0.5 * blip)
    return finish_cue(track, seconds, 0.85, wet=0.2, decay=0.16)


def render_intro_wave() -> np.ndarray:
    """The wave runs up the screen (230 ms), breaks and drains away in foam."""
    seconds = 1.4
    n = int((seconds + 0.5) * SR)
    t = np.arange(n) / SR
    crest = 0.23
    swell = np.where(t < crest, (t / crest) ** 2, np.exp(-(t - crest) / 0.3))
    foam = np.where(t < crest, (t / crest) ** 3, np.exp(-(t - crest) / 0.5))
    surge = np.where(t < crest, (t / crest) ** 1.5, np.exp(-(t - crest) / 0.16))
    track = (0.8 * band_noise(n, 350, 4200) * swell + 0.45 * band_noise(n, 4200, 11000) * foam
             + 0.6 * band_noise(n, 70, 320) * surge)
    return finish_cue(track, seconds, 0.8, wet=0.15, decay=0.14)


# ---------------------------------------------------------------------------------------------
# "Out on the Morning Tide": the tune the app sits on. A jig in D Dorian that keeps the colours
# of old sea music (harp up the chord and back, wooden flute, strings, concertina, the crew
# humming far off, a ship's bell) and moves at a game's pace: frame drum, tambourine, bass.
# ---------------------------------------------------------------------------------------------
SEA_BPM = 104  # dotted quarters a minute, two to the bar
SEA_EIGHTH = 60.0 / SEA_BPM / 3.0
SEA_LILT = [0.0, 0.08, 0.02, 0.0, 0.08, 0.02]  # the middle eighth of each beat sits late
SEA_MELODY = [bar(b) for b in [
    # A: the flute calls over harp and a quiet drum
    'D5:2 A4:1 D5:2 E5:1', 'F5:2 E5:1 D5:3', 'E5:2 C5:1 E5:2 G5:1', 'D5:2 B4:1 G4:3',
    'D5:2 A4:1 D5:2 E5:1', 'F5:2 G5:1 A5:3', 'G5:2 E5:1 C5:2 E5:1', 'E5:3 A4:2 C5:1',
    # A2: the same call, answered and brought home
    'D5:2 A4:1 D5:2 E5:1', 'F5:2 E5:1 D5:2 F5:1', 'G5:2 E5:1 C5:2 E5:1', 'D5:2 B4:1 D5:3',
    'C5:2 F5:1 A5:2 F5:1', 'G5:2 E5:1 C5:3', 'C5:2 B4:1 A4:2 C5:1', 'D5:4 A4:1 D5:1',
    # B: the lift into F, the concertina takes the tune and the crew come in
    'F5:2 A5:1 A5:2 F5:1', 'G5:2 E5:1 G5:2 A5:1', 'B5:2 G5:1 D5:3', 'F5:2 E5:1 D5:2 A4:1',
    'C5:2 F5:1 A5:2 C6:1', 'G5:3 E5:2 G5:1', 'A5:2 G5:1 E5:2 C5:1', 'E5:3 A4:3',
    # A3: everyone, ending on a step back up into bar one
    'D5:2 A4:1 D5:2 E5:1', 'F5:2 E5:1 D5:3', 'E5:2 C5:1 E5:2 G5:1', 'D5:2 B4:1 G4:2 B4:1',
    'D5:2 E5:1 F5:2 A5:1', 'A5:2 F5:1 C5:2 F5:1', 'E5:2 D5:1 C5:2 E5:1', 'D5:4 A4:2',
]]
SEA_CHORDS = ['Dm', 'Dm', 'C', 'G', 'Dm', 'F', 'C', 'Am',
              'Dm', 'Dm', 'C', 'G', 'F', 'C', 'Am', 'Dm',
              'F', 'C', 'G', 'Dm', 'F', 'C', 'Am', 'Am',
              'Dm', 'Dm', 'C', 'G', 'Dm', 'F', 'C', 'Dm']
# name: (the four harp strings from the bottom, the bass note, the two sung notes)
SEA_CHORD = {
    'Dm': (('D3', 'A3', 'D4', 'F4'), 'D2', ('D3', 'A3')),
    'C': (('C3', 'G3', 'C4', 'E4'), 'C2', ('C3', 'G3')),
    'G': (('D3', 'G3', 'B3', 'D4'), 'G2', ('D3', 'G3')),
    'F': (('F3', 'A3', 'C4', 'F4'), 'F2', ('F3', 'C4')),
    'Am': (('E3', 'A3', 'C4', 'E4'), 'A2', ('E3', 'A3')),
}
assert len(SEA_MELODY) == len(SEA_CHORDS) == 32


def flute(m: int, dur: float, vel: float) -> np.ndarray:
    """A wooden flute: breath in the tone, a long note slow to speak, vibrato only late."""
    n = int((dur + 0.12) * SR)
    t = np.arange(n) / SR
    vib = 1.0 + 0.004 * np.sin(2 * np.pi * 4.6 * t + rng.uniform(0, 6.28)) * np.clip(
        (t - 0.25) / 0.3, 0, 1)
    tone = harmonics(hz(m) * vib, n, [1.0, 0.34, 0.12, 0.05, 0.02])
    breath = rng.standard_normal(n)
    breath = np.convolve(breath, np.ones(7) / 7, mode='same') - np.convolve(
        breath, np.ones(61) / 61, mode='same')
    swell = 0.72 + 0.28 * np.sin(np.pi * t / t[-1])
    return (tone * swell + 0.06 * breath) * env(n, min(0.07, dur * 0.16), 0.1) * vel


def strings(m: int, dur: float, vel: float) -> np.ndarray:
    """Three bowed strings a few cents apart: a slow bow and a soft top end."""
    n = int((dur + 0.5) * SR)
    t = np.arange(n) / SR
    weights = [1.0 / k ** 1.7 for k in range(1, 16)]
    tone = np.zeros(n)
    for cents in (-9.0, 0.0, 8.0):
        drift = 1.0 + 0.003 * np.sin(2 * np.pi * rng.uniform(4.4, 5.4) * t + rng.uniform(0, 6.28))
        tone += harmonics(hz(m + cents / 100) * drift, n, weights)
    return tone * env(n, 0.45, 0.6) * vel / 3


def chant(m: int, dur: float, vel: float) -> np.ndarray:
    """Men's voices a long way off, on an open vowel: a buzzing source shaped by three vowel
    bands, three singers who do not quite agree."""
    n = int((dur + 0.6) * SR)
    t = np.arange(n) / SR
    out = np.zeros(n)
    for cents in (-11.0, 3.0, 12.0):
        f = hz(m + cents / 100)
        vib = 1.0 + 0.006 * np.sin(2 * np.pi * rng.uniform(4.6, 5.6) * t + rng.uniform(0, 6.28))
        phase = 2 * np.pi * np.cumsum(f * vib) / SR
        k = 1
        while f * k < 4200:
            fk = f * k
            vowel = 0.03 + sum(a * np.exp(-((fk - centre) / width) ** 2) for centre, width, a in (
                (520, 170, 1.0), (920, 210, 0.5), (2500, 380, 0.1)))
            out += vowel / k * np.sin(k * phase + rng.uniform(0, 6.28))
            k += 1
    return out * env(n, 0.5, 0.6) * vel / 3


def sea_air(total: int, bars: int) -> np.ndarray:
    """Wind and water under everything, swelling once every two bars. The noise is filtered in
    the frequency domain, which makes it circular: it loops with the tune."""
    t = np.arange(total) / total
    swell = 0.5 - 0.5 * np.cos(2 * np.pi * (bars / 2) * t)
    wash = band_noise(total, 250, 1800) * (0.35 + 0.65 * swell ** 2)
    foam = band_noise(total, 2500, 7000) * swell ** 3
    return wash + 0.5 * foam


def render_sea() -> np.ndarray:
    bars = len(SEA_MELODY)
    bar_len = 6 * SEA_EIGHTH
    total = int(round(bars * bar_len * SR))
    pipe, box, harp, pad, choir, low, perc, bells = (np.zeros(total) for _ in range(8))
    stroke = (1.0, 0.6, 0.74, 0.9, 0.62, 0.72)

    def at(b: int, eighth: int) -> float:
        return b * bar_len + (eighth + SEA_LILT[eighth % 6]) * SEA_EIGHTH

    for b in range(bars):
        section = b // 8
        tones, bass_note, sung = SEA_CHORD[SEA_CHORDS[b]]

        pos = 0
        for pitch, length in SEA_MELODY[b]:
            if pitch is not None:
                dur = length * SEA_EIGHTH * (0.94 if length > 1 else 0.84)
                vel = stroke[pos % 6]
                if section != 2:
                    put(pipe, at(b, pos), flute(pitch, dur, vel))
                if section >= 1:
                    put(box, at(b, pos),
                        squeezebox(pitch - 12, dur, vel * (1.0 if section == 2 else 0.55)))
                if section == 2:  # a whistle rides an octave over the concertina
                    put(pipe, at(b, pos), whistle(pitch, dur, 0.5 * vel))
            pos += length

        # The harp goes up the chord and comes back, a stroke and its return
        for eighth, step in enumerate((0, 1, 2, 3, 2, 1)):
            put(harp, at(b, eighth) + rng.uniform(-0.004, 0.004),
                pluck(midi(tones[step]), stroke[eighth], 0.3))
        if section == 3:
            put(harp, at(b, 0), pluck(midi(tones[3]) + 12, 0.5, 0.28))
            put(harp, at(b, 3), pluck(midi(tones[2]) + 12, 0.42, 0.28))

        level = (0.5, 0.7, 1.0, 0.9)[section]
        for name in tones[1:]:
            put(pad, at(b, 0) - 0.12, strings(midi(name), bar_len * 0.9, level))

        put(low, at(b, 0), bass(midi(bass_note), 1.0))
        put(low, at(b, 3), bass(midi(bass_note) + 7, 0.7))
        if b % 4 == 3:
            put(low, at(b, 5), bass(midi(bass_note) + 2, 0.5))

        if section >= 2:
            for name, vel in zip(sung, (1.0, 0.7)):
                put(choir, at(b, 0) - 0.1, chant(midi(name), bar_len * 0.85, vel))

        # Frame drum on the two beats with a pickup; it starts quiet and the rest joins in
        quiet = section == 0
        put(perc, at(b, 0), drum(0.6 if quiet else 1.0))
        put(perc, at(b, 3), drum(0.42 if quiet else 0.75))
        if not quiet:
            put(perc, at(b, 5), drum(0.32))
            put(perc, at(b, 2), tambourine(0.6))
            put(perc, at(b, 5), tambourine(0.75))
        if section >= 2:
            for eighth in range(6):
                put(perc, at(b, eighth), shaker(0.22 * stroke[eighth]))
        if b % 8 == 7:  # a short roll into the next section
            for i, eighth in enumerate((4, 5)):
                put(perc, at(b, eighth), drum(0.45 + 0.15 * i))

        # Ship's bells: a pair to open each half
        if b % 16 == 0:
            put(bells, at(b, 0), bell(0.9, hz(midi('D5'))))
            put(bells, at(b, 3), bell(0.7, hz(midi('D5'))))

    air = sea_air(total, bars)
    stems = {'pipe': pipe, 'box': box, 'harp': harp, 'pad': pad, 'choir': choir, 'low': low,
             'perc': perc, 'bells': bells, 'air': air}
    dry = sum(SEA_MIX[name] * stem for name, stem in stems.items())
    wet = room_reverb(sum(SEA_WET[name] * stems[name] for name in SEA_WET), 0.26)
    if os.environ.get('SEA_STEMS'):
        for name, stem in stems.items():
            print(f'  stem {name:6s} rms {np.sqrt(np.mean((SEA_MIX[name] * stem) ** 2)):.4f}')
        print(f'  wet rms {np.sqrt(np.mean((0.45 * wet) ** 2)):.4f}')
    return master(dry + 0.45 * wet, 1.2, 0.8)


SEA_MIX = {'pipe': 0.25, 'box': 0.25, 'harp': 0.17, 'pad': 0.10, 'choir': 0.30, 'low': 0.30,
           'perc': 0.33, 'bells': 0.12, 'air': 0.05}
SEA_WET = {'pipe': 0.26, 'box': 0.22, 'harp': 0.20, 'pad': 0.14, 'choir': 0.40, 'bells': 0.14,
           'perc': 0.08}


def write_wav(path: str, samples: np.ndarray, sr: int) -> None:
    pcm = np.clip(np.round(samples * 32767), -32768, 32767).astype('<i2')
    with wave.open(path, 'wb') as f:
        f.setnchannels(1)
        f.setsampwidth(2)
        f.setframerate(sr)
        f.writeframes(pcm.tobytes())


def main() -> None:
    out_dir = sys.argv[1] if len(sys.argv) > 1 else OUT_DIR
    os.makedirs(out_dir, exist_ok=True)
    report = []
    def report_tune(name: str, tune: np.ndarray) -> None:
        seam = abs(tune[0] - tune[-1])
        typical = float(np.percentile(np.abs(np.diff(tune)), 95))
        report.append(f'{name}  {len(tune) / SR:.2f}s  peak {np.max(np.abs(tune)):.2f}  '
                      f'rms {np.sqrt(np.mean(tune ** 2)):.3f}  seam step {seam:.4f} '
                      f'(95th pct step {typical:.4f})')

    round_tune = render_theme()
    write_wav(os.path.join(out_dir, 'blitz-round.wav'), round_tune, SR)
    report_tune('blitz-round.wav', round_tune)
    # The hornpipe that used to be the lobby tune. It is no longer written, but it still has to
    # be rendered here: every sound below draws from the same random stream, and skipping it
    # would change the bytes of all of them.
    render_lobby()
    tap, tap_sr = render_tap()
    write_wav(os.path.join(out_dir, 'tap.wav'), tap, tap_sr)
    # Rendered after the tunes, so adding or changing a stinger leaves their bytes alone
    for name, render in (('victory', render_victory), ('defeat', render_defeat),
                         ('draw', render_draw)):
        sting = render()
        write_wav(os.path.join(out_dir, f'result-{name}.wav'), sting, SR)
        report.append(f'result-{name}.wav  {len(sting) / SR:.2f}s  '
                      f'peak {np.max(np.abs(sting)):.2f}  rms {np.sqrt(np.mean(sting ** 2)):.3f}')
    # Later additions, also after everything above for the same reason
    login = render_login()
    write_wav(os.path.join(out_dir, 'login-theme.wav'), login, SR)
    report.append(f'login-theme.wav  {len(login) / SR:.2f}s  peak {np.max(np.abs(login)):.2f}  '
                  f'rms {np.sqrt(np.mean(login ** 2)):.3f}  seam step {abs(login[0] - login[-1]):.4f}')
    for name, render in (('roll', render_intro_roll), ('crown', render_intro_crown),
                         ('plunge', render_intro_plunge), ('wave', render_intro_wave)):
        cue = render()
        write_wav(os.path.join(out_dir, f'intro-{name}.wav'), cue, SR)
        report.append(f'intro-{name}.wav  {len(cue) / SR:.2f}s  peak {np.max(np.abs(cue)):.2f}  '
                      f'rms {np.sqrt(np.mean(cue ** 2)):.3f}')
    # Last, so that reworking this tune changes no other file
    sea = render_sea()
    write_wav(os.path.join(out_dir, 'lobby-theme.wav'), sea, SR)
    report_tune('lobby-theme.wav', sea)
    print('\n'.join(report))
    print(f'tap.wav          {len(tap) / tap_sr * 1000:.0f}ms  peak {np.max(np.abs(tap)):.2f}')


if __name__ == '__main__':
    main()
