#!/usr/bin/env python3
"""Renders RugRush's pirate audio from scratch (numpy only, fixed seed, same bytes every run).

    python3 scripts/make_pirate_audio.py            # writes into assets/audio/

Outputs
  blitz-round.wav  "Fair Wind for the Bounty": an original 6/8 sea-jig in D minor, 32 bars. Plays
                   while a Blitz call is live.
  lobby-theme.wav  "All Hands, Easy Water": an original hornpipe in E minor with a lift into
                   G major, 16 bars of swung 4/4: concertina lead doubled by a soft chip pulse,
                   whistle and low brass on the lift, walking bass, strummed chords, frame drum
                   and tambourine. Plays everywhere else in the app.
  tap.wav          the button press: a short knock on a wooden hull.

Both tunes are rendered circularly (note tails and reverb wrap round), so they loop with no seam.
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
    for name, tune in (('blitz-round.wav', render_theme()), ('lobby-theme.wav', render_lobby())):
        write_wav(os.path.join(out_dir, name), tune, SR)
        seam = abs(tune[0] - tune[-1])
        typical = float(np.percentile(np.abs(np.diff(tune)), 95))
        report.append(f'{name}  {len(tune) / SR:.2f}s  peak {np.max(np.abs(tune)):.2f}  '
                      f'rms {np.sqrt(np.mean(tune ** 2)):.3f}  seam step {seam:.4f} '
                      f'(95th pct step {typical:.4f})')
    tap, tap_sr = render_tap()
    write_wav(os.path.join(out_dir, 'tap.wav'), tap, tap_sr)
    print('\n'.join(report))
    print(f'tap.wav          {len(tap) / tap_sr * 1000:.0f}ms  peak {np.max(np.abs(tap)):.2f}')


if __name__ == '__main__':
    main()
