/* Slow Telemetry FM: procedural music engine.
 *
 * Every sound is synthesised in the browser from oscillators and noise with the
 * Web Audio API. No samples, no stock tracks, no AI-generated audio.
 * Public data steers it through getParams(): tempo, key, mood, drums, tone,
 * melody density, pad brightness and "air" (hi-hat ghosts, tape hiss).
 *
 * Styles: each track is played in one of seven lofi styles (STYLES below): lofi hip hop,
 * jazz, chillhop, synthwave, vaporwave, sleep/ambient and lofi piano (called "rainy day", with a
 * rain bed). tv/tv.js picks the style per song from the song's city: piano only when that
 * city's NWS sky reports rain, sleep/ambient only from 8 pm to 6 am local time there. The style sets the tempo range,
 * swing, keys, bass line, drum kit and lead sound; the data still sets where in that
 * range the tempo sits (the song city's weather, plus a small solar-wind nudge), the key, the
 * mood (one of four, sunrise, day, dusk or night, from the time of day in that city: tv/moods.js) and the tone. Space weather adds two quiet layers:
 * a high shimmer that brightens with the solar wind, and an aurora pad only when Kp is 5 or more.
 *
 * Structure: tracks of 2 to 4 minutes (intro, A, [A], B, A, outro). Each track
 * has its own chord progressions, composed for it by rules of harmony in tv/harmony.js
 * (one loop for A, another for B, cadences at the joins, home at the end), a two-bar melody
 * hook that returns in every A, and a lead timbre. It fades out, a few seconds of
 * needle crackle play, then the next track starts. Data is read once per track,
 * so tempo, key, mood and tone never change mid-song.
 */
(function () {
  'use strict';
  // Thunder rumble: peak gain into the compressor and the low-pass ceiling (Hz). Kept under the music.
  const WIND_LEVEL = 1.0;   // storm wind bed at full gale (hurricane force), tuned by test render to sit well under the music
  const THUNDER_LEVEL = 1.0, THUNDER_LP = 560;  // Dec 15: a close strike's rumble about 10 dB under the music (measured in a test render), more low-mid so small speakers carry it

  const mtof = (m) => 440 * Math.pow(2, (m - 69) / 12);
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  function makeRng(seed) {
    let s = (seed >>> 0) || 0x9e3779b9;
    return () => { s ^= s << 13; s >>>= 0; s ^= s >>> 17; s ^= s << 5; s >>>= 0; return s / 4294967296; };
  }

  // Chords come from tv/harmony.js (loaded first): voicings, and a progression written for each song by rules of
  // harmony. The 19 hand-written progressions from PR 4 live there too, as the fallback (STHarmony.SEEDS).
  const H = window.STHarmony;
  const VOICING = H.VOICING;
  const mod12 = (x) => ((x % 12) + 12) % 12;
  // A non-chord tone a semitone or a tritone from any note of the chord.
  function clashes(m, ch) {
    if (!ch) return false;
    const pc = mod12(m);
    if (ch.pcs.includes(pc)) return false;
    return ch.pcs.some((c) => { const d = mod12(c - pc); return d === 1 || d === 11 || d === 6; });
  }
  // Root, third and fifth (fourth for a suspended chord): the notes a phrase can rest on.
  function stableTones(ch) {
    const iv = VOICING[ch.type].map(mod12);
    const third = iv.includes(3) ? 3 : iv.includes(4) ? 4 : 5;
    const fifth = ch.type === 'm7b5' ? 6 : 7;
    return [0, third, fifth].map((v) => mod12(ch.rootPc + v));
  }
  function nearest(m, pcs, lo = 60, hi = 90) {
    let best = m, bd = Infinity;
    for (let n = lo; n <= hi; n++) if (pcs.includes(mod12(n))) {
      const d = Math.abs(n - m);
      if (d < bd) { best = n; bd = d; }
    }
    return best;
  }
  // How fast held sounds let go when the chord changes. The pads used
  // to fade over 2.6 s while the next chord faded in over 2.4 s, so the old chord sounded over the new one for
  // a second or more, a semitone off whenever the chords moved chromatically. Now they cross in under a second.
  // pad: how long a pad rings past its chord (s), padLead: how early it starts to let go; padIn: longest pad fade-in; ep, piano, vep: release time constants.
  const REL = { pad: 0.4, padLead: 0.3, padIn: 0.9, ep: 0.14, piano: 0.2, vep: 0.35, shimmer: 0.8, aurora: 1.0 };

  // The seven styles. bpm: the range the song city's weather moves the tempo through (widened Dec 13 so
  // songs differ more, still lofi); solar wind then nudges it by -1 to +3 BPM. 
  const STYLES = {
    hiphop: { name: 'LOFI HIP HOP', bpm: [68, 92], swing: 0.28, keys: 'ep', lead: ['flute', 'vibes'], drums: 'boombap', bass: 'hiphop' },
    jazz: { name: 'JAZZ LOFI', bpm: [60, 84], swing: 0.34, keys: 'ep', lead: ['vibes', 'flute'], drums: 'brush', bass: 'walk' },
    chillhop: { name: 'CHILLHOP', bpm: [80, 100], swing: 0.16, keys: 'ep', lead: ['pluck', 'vibes'], drums: 'chill', bass: 'hiphop' },
    synthwave: { name: 'SYNTHWAVE', bpm: [82, 108], swing: 0, keys: 'arp', lead: ['synth', 'synth'], drums: 'gated', bass: 'pulse', padLift: 1.8 },
    // Vaporwave (Dec 14): slow, dreamy and warped, the opposite of synthwave's drive. A detuned, chorused
    // electric piano that wobbles in pitch like a slowed tape, a wide "empty mall" reverb, a round bass and
    // soft half-time drums with a short gated snare. All synthesised: no samples, unlike the real genre.
    vaporwave: { name: 'VAPORWAVE', bpm: [60, 80], swing: 0.06, keys: 'vapor', lead: ['vapor', 'vibes'], drums: 'vapor', bass: 'vapor', padLift: 1.2 },
    ambient: { name: 'SLEEP / AMBIENT', bpm: [52, 66], swing: 0, keys: 'swell', lead: ['vibes', 'vibes'], drums: 'none', bass: 'drone', padLift: 0.8 },
    piano: { name: 'LOFI PIANO', bpm: [58, 78], swing: 0.22, keys: 'piano', lead: ['piano', 'piano'], drums: 'brush', bass: 'hiphop' },
  };
  const STYLE_ORDER = ['hiphop', 'jazz', 'chillhop', 'synthwave', 'vaporwave', 'ambient', 'piano'];

  // ---------- rhythm and meter ----------
  // Most songs are in 4/4. About one in six is not: jazz as a 3/4 waltz, and rainy-day piano and
  // sleep/ambient in a rolling 12/8. tv/tv.js chooses (p.meter); a meter a style doesn't take falls back to 4/4.
  // spb: steps per bar. beat: steps per beat. beats: beats per bar. The beat is a quarter note in 4/4 and 3/4
  // (a step is a 16th) and a dotted quarter in 12/8 (a step is half a triplet eighth), so a 12/8 bar lasts as
  // long as a 4/4 bar at the same BPM and a 3/4 bar three quarters of that.
  const METERS = {
    '4/4': { id: '4/4', spb: 16, beat: 4, beats: 4 },
    '3/4': { id: '3/4', spb: 12, beat: 4, beats: 3 },
    '12/8': { id: '12/8', spb: 24, beat: 6, beats: 4 },
  };
  const METER_STYLES = { '3/4': ['jazz'], '12/8': ['piano', 'ambient'] };
  const meterFor = (id, style) => (METER_STYLES[id] && METER_STYLES[id].includes(style) ? METERS[id] : METERS['4/4']);

  // Drum grooves, one character per step. Kick (k), snare (s, brushes in the brush kit) and hats (h, the
  // ride in the brush kit): X full, x softer, o a ghost that plays 40% of the time, g a rarer, quieter
  // ghost (15%), - a hat ghost that follows the wind (air), . rest. Each song draws its own A groove, a
  // different one for its repeat (A2) and a B groove, usually half-time. Several per kit so songs in the
  // same style stop sounding like the same drummer.
  const GROOVES = {
    '4/4': {
      boombap: {
        A: [
          { name: 'classic', k: 'X......o..x.....', s: '....X.......X..g', h: 'X-x-X-x-X-x-X-x-' },
          { name: 'skip', k: 'X.....x...X.o...', s: '....X.......X...', h: 'X-x-X-x-X-x-X-xx' },
          { name: 'lazy two', k: 'X.........X..x..', s: '....X..g....X...', h: 'X.x.X.x.X.x.X.x.' },
          { name: 'sparse', k: 'X.....X.X.......', s: '....X.......X.g.', h: 'X...x...X...x...' },
          { name: 'push', k: 'X..o......X.x...', s: '....X.......X..g', h: 'X-x-X-xxX-x-X-x-' },
        ],
        B: [
          { name: 'half-time', half: true, hv: 0.8, k: 'X..........o....', s: '........X.......', h: 'X.x.X.x.X.x.X.x.' },
          { name: 'half-time, open', half: true, hv: 0.8, k: 'X.......X..o....', s: '........X......g', h: 'X...x...X...x...' },
        ],
      },
      brush: {
        A: [
          { name: 'spang', k: 'X.........o.....', s: '....X.......X...', h: 'X...X.x.X...X.x.' },
          { name: 'feathered', k: 'x...x...x...x...', s: '....X.......X...', h: 'X...X.x.X...X.x.' },
          { name: 'two feel', k: 'X.......x.......', s: '....X.......X..g', h: 'X...X...X...X.x.' },
        ],
        B: [
          { name: 'half-time', half: true, k: 'X...............', s: '........x.......', h: 'X...X.x.X...X.x.' },
        ],
      },
      gated: {
        A: [
          { name: 'drive', k: 'X.......X.....o.', s: '....X.......X...', h: 'x.X.x.X.x.X.x.X.' },
          { name: 'four on the floor', k: 'X...X...X...X...', s: '....X.......X...', h: '..X...X...X...X.' },
          { name: 'run', k: 'X.....X.X.......', s: '....X.......X...', h: 'x.Xxx.X.x.Xxx.X.' },
        ],
        B: [
          { name: 'half-time', half: true, k: 'X...............', s: '........X.......', h: 'x.X.x.X.x.X.x.X.' },
        ],
      },
      // Vaporwave (PR 33): soft half-time with a short gated snare on three and quiet quarter-note hats.
      // Its B part drops the snare to every other bar (alt).
      vapor: {
        A: [
          { name: 'mall', k: 'X.....o.........', s: '........X.......', h: 'X...X...x...X...' },
          { name: 'mall, drift', k: 'X.........o.....', s: '........X.....g.', h: 'X...X...x...X...' },
        ],
        B: [
          { name: 'mall, sparse', half: true, alt: true, k: 'X...............', s: '........X.......', h: 'X...X...x...X...' },
        ],
      },
    },
    '3/4': {
      brush: {
        A: [
          { name: 'waltz', k: 'X...........', s: '....x...x...', h: 'X...X.x.X...' },
          { name: 'waltz, lean', k: 'X.......o...', s: '....X.......', h: 'X...X.x.X.x.' },
          { name: 'waltz, lift', k: 'X...x.......', s: '........X...', h: 'X.x.X...X.x.' },
        ],
        B: [
          { name: 'half-time waltz', half: true, k: 'X...........', s: '........x...', h: 'X.......X...' },
        ],
      },
    },
    '12/8': {
      brush: {
        A: [
          { name: 'rolling', k: 'X...........x...........', s: '......X...........X.....', h: 'X.x.x.X.x.x.X.x.x.X.x.x.' },
          { name: 'rolling, lean', k: 'X.........o.x...........', s: '......x...........X.....', h: 'X...x.X...x.X...x.X...x.' },
        ],
        B: [
          { name: 'half-time roll', half: true, k: 'X.......................', s: '............x...........', h: 'X.....X.....X.....X.....' },
        ],
      },
    },
  };
  GROOVES['4/4'].chill = GROOVES['4/4'].boombap;
  // Row levels per kit (hat row: the ride in the brush kit).
  const KIT_LEVEL = { vapor: { k: 0.6, s: 0.7, h: 0.22 }, boombap: { k: 1, s: 0.8, h: 0.55 }, chill: { k: 1, s: 0.8, h: 0.55 }, brush: { k: 0.6, s: 0.8, h: 0.5 }, gated: { k: 1, s: 1, h: 0.55 } };
  const HIT = { X: 1, x: 0.7, o: 0.5, g: 0.3 };

  // Keys comping per meter: step -> velocity, length in steps. A: the two patterns an A part can use,
  // B: the B part, hold: one sustained chord (intros, outros and songs without drums).
  const COMP_SETS = {
    '4/4': { A: [[[0, 0.9, 10], [10, 0.5, 6]], [[0, 0.85, 6], [6, 0.45, 5], [12, 0.55, 4]]], B: [[0, 0.7, 6], [8, 0.4, 6]], hold: [[0, 0.8, 16]] },
    '3/4': { A: [[[0, 0.85, 4], [4, 0.45, 3], [8, 0.45, 3]], [[0, 0.8, 6], [6, 0.5, 5]]], B: [[0, 0.7, 6], [8, 0.4, 4]], hold: [[0, 0.75, 12]] },
    '12/8': { A: [[[0, 0.8, 12], [12, 0.55, 12]], [[0, 0.8, 6], [10, 0.45, 2], [12, 0.6, 10]]], B: [[0, 0.7, 18], [18, 0.4, 6]], hold: [[0, 0.75, 24]] },
  };
  // The rolling 12/8 broken chord: which chord tone plays on each triplet eighth of a beat.
  const ROLL = [0, 1, 2, 3, 2, 1];

  // How far each style's player leans off the grid (Dilla-style microtiming). 1 = hip hop's lazy
  // late snare; synthwave stays close to the machine. Each song then picks its own amount within that.
  const LOOSE = { vaporwave: 0.5, hiphop: 1, jazz: 0.7, chillhop: 0.75, piano: 0.55, synthwave: 0.12, ambient: 0.4 };

  // ---------- bass lines ----------
  // One character per 16th step of a 4/4 bar, read against the chord playing at that step:
  //   R root, r a softer root, 5 the chord's fifth (a flat fifth on half-diminished, the octave on 7b9),
  //   3 its third (a fourth on sus chords), 7 its seventh (the major seventh on maj7 chords, the sixth on 6/9),
  //   8 the octave, g a ghost note (a soft, muted, short octave or root, played only some of the time),
  //   a an approach note into the next chord's root (or back into this one), ~ hold the note before, . rest.
  // A chord that arrives on a rest or a non-root step always gets its root. Each song draws its own line for A,
  // another for its repeat, and a sparser half-time line for B. Waltzes and 12/8 keep their own lines, and
  // sleep/ambient its drone. Every note is a chord tone or a passing note that clears the chord (sim-clash).
  const BASSLINES = {
    hiphop: {
      A: [
        { name: 'lazy root', l: 'R~~~~~~~..5.R~..' },
        { name: 'knock', l: 'R~~~~~.gR~~...8.' },
        { name: 'walk-up', l: 'R~~~~~~~~~5~.3a.' },
        { name: 'two and', l: 'R~~.....R~~~5~a.' },
        { name: 'push', l: 'R~~~~~~~~g..R~5.' },
      ],
      B: [
        { name: 'half-time', l: 'R~~~~~~~~~~~~~..' },
        { name: 'half-time, fifth', l: 'R~~~~~~~5~~~~~..' },
        { name: 'half-time, octave', l: 'R~~~~~~~~~..8~a.' },
      ],
    },
    chillhop: {
      A: [
        { name: 'octave pop', l: 'R~~.8.R~..R~8.5.' },
        { name: 'bounce', l: 'R~~~.8..R~~.8~a.' },
        { name: 'skippy', l: 'R.8.R~~.5~.8R~..' },
        { name: 'long and pop', l: 'R~~~~~8.R~~~5.8.' },
        { name: 'ghosted', l: 'R~g.8~g.R~g.5~a.' },
      ],
      B: [
        { name: 'half-time', l: 'R~~~~~~~8~~~5~..' },
        { name: 'half-time, lift', l: 'R~~~~~~~~~~~8.a.' },
      ],
    },
    piano: {
      A: [
        { name: 'soft root', l: 'R~~~~~~~5~~~~~..' },
        { name: 'answer', l: 'R~~~~~~~~~~.5~a.' },
        { name: 'two roots', l: 'R~~~~~5~~~R~~~..' },
        { name: 'climb', l: 'R~~~~~~~3~~~5~a.' },
      ],
      B: [
        { name: 'held', l: 'R~~~~~~~~~~~~~~.' },
        { name: 'held, fifth', l: 'R~~~~~~~5~~~~~~.' },
      ],
    },
    vaporwave: {
      A: [
        { name: 'mall', l: 'R~~~~~~~~~~.5~~.' },
        { name: 'escalator', l: 'R~~~~~~~R~~.5~..' },
        { name: 'slow tide', l: 'R~~~~~~~~~~~~~a.' },
      ],
      B: [
        { name: 'held', l: 'R~~~~~~~~~~~~~~.' },
        { name: 'held, octave', l: 'R~~~~~~~~~~~8~~.' },
      ],
    },
    synthwave: {
      A: [
        { name: 'eighths', l: 'R.R.R.R.R.R.R.R.' },
        { name: 'octave jump', l: 'R.8.R.8.R.8.R.8.' },
        { name: 'gallop', l: 'R.RgR.RgR.RgR.8.' },
        { name: 'drive', l: 'R.R.8.R.R.R.5.R.' },
      ],
      B: [
        { name: 'quarters', l: 'R~~.R~~.R~~.R~~.' },
        { name: 'slow eighths', l: 'R.R.R.R.5.5.8.a.' },
      ],
    },
    jazz: {
      // A: a two-feel (half notes) most of the time; B walks (one note a beat, below).
      A: [
        { name: 'two-feel', l: 'R~~~~~~.5~~~~~~.' },
        { name: 'two-feel, skip', l: 'R~~~~~~.5~~~.ga.' },
        { name: 'two-feel, push', l: 'R~~~~~~.3~~~~~a.' },
      ],
      B: [{ name: 'walking', walk: true }],
    },
  };
  // Phrase-end fills: the last bar of a phrase (just before the hook comes back, or a part changes), and any
  // bar where the drums drop out. Steps 0-7 keep the line; these replace steps 8-15.
  const BASS_FILLS = ['R~..8.5.3.5.8.a.', 'R~~.5~..8.7.5.a.', 'R~~~~~..3.5.8~a.', 'R~~~..5.8.5.3.a.', 'R~~~~~~~..5.8.a.'];
  // Each style's bass sounds (weights) and how it plays: leg = how much of each written length it holds
  // (low: punchy, high: smooth), ghost/slide/fill = chances, per song drawn from these ranges.
  const BASS_FEEL = {
    hiphop: { tone: { sub: 5, upright: 3, synth: 2 }, leg: [0.7, 1], ghost: [0.25, 0.6], slide: [0, 0.3], fill: [0.3, 0.6] },
    chillhop: { tone: { sub: 4, synth: 3, upright: 3 }, leg: [0.45, 0.8], ghost: [0.3, 0.7], slide: [0, 0.25], fill: [0.35, 0.65] },
    piano: { tone: { upright: 6, sub: 4 }, leg: [0.8, 1], ghost: [0.1, 0.3], slide: [0, 0.15], fill: [0.2, 0.45] },
    vaporwave: { tone: { sub: 7, synth: 3 }, leg: [0.9, 1], ghost: [0, 0.2], slide: [0.15, 0.45], fill: [0.15, 0.35] },
    synthwave: { tone: { synth: 8, sub: 2 }, leg: [0.6, 0.9], ghost: [0.3, 0.6], slide: [0, 0.1], fill: [0.3, 0.55] },
    jazz: { tone: { upright: 8, sub: 2 }, leg: [0.8, 1], ghost: [0.3, 0.6], slide: [0, 0.1], fill: [0.3, 0.6], walkA2: 0.5 },
    ambient: { tone: { sub: 1 }, leg: [1, 1], ghost: [0, 0], slide: [0, 0], fill: [0, 0] },
  };

  // Song forms, shortest first. A track picks one of the forms that lands between
  // TRACK_MIN and TRACK_MAX seconds at its tempo, so slow styles (sleep/ambient at
  // 56-64 BPM) get the shorter forms and fast ones (chillhop, synthwave) the longer ones.
  // Every form keeps the intro, a 16-bar opening A with the hook at bars 1-2 and 9-10,
  // a B, a closing A and an 8-bar outro that fades over its last four bars.
  const FORMS = [
    [['intro', 4], ['A', 16], ['B', 8], ['A', 8], ['outro', 8]],
    [['intro', 4], ['A', 16], ['B', 8], ['A', 16], ['outro', 8]],
    [['intro', 4], ['A', 16], ['B', 16], ['A', 16], ['outro', 8]],
    [['intro', 4], ['A', 16], ['A2', 8], ['B', 16], ['A', 16], ['outro', 8]],
    [['intro', 4], ['A', 16], ['A2', 16], ['B', 16], ['A', 16], ['outro', 8]],
    [['intro', 4], ['A', 16], ['A2', 16], ['B', 24], ['A', 16], ['outro', 8]],
  ];
  const TRACK_MIN = 125, TRACK_MAX = 235;
  const formBars = (f) => f.reduce((a, x) => a + x[1], 0);
  // target (seconds, optional): the Play your data page's length setting. When it is given, the form
  // whose length at this tempo is nearest to it is used; the stream never passes one.
  function pickPlan(bpm, u, meter, target) {
    const bar = (meter ? meter.beats : 4) * 60 / bpm;
    if (target > 0) return FORMS.reduce((a, f) => (Math.abs(formBars(f) * bar - target) < Math.abs(formBars(a) * bar - target) ? f : a));
    let fit = FORMS.filter((f) => { const s = formBars(f) * bar; return s >= TRACK_MIN && s <= TRACK_MAX; });
    if (!fit.length) fit = [FORMS.reduce((a, f) => (Math.abs(formBars(f) * bar - 180) < Math.abs(formBars(a) * bar - 180) ? f : a))];
    return fit[Math.floor(u * fit.length)];
  }

  const WORD_A = ['Harbour', 'Sodium', 'Overpass', 'Late', 'Slow', 'Quiet', 'Long', 'Tidewater', 'Pale', 'Window', 'Relay', 'Porch', 'Carrier', 'Low', 'Second', 'Parking-lot'];
  const WORD_B = ['Lamps', 'Front', 'Signal', 'Drift', 'Hours', 'Bus', 'Weather', 'Light', 'Room', 'Hum', 'Line', 'Glow', 'Current', 'Reading', 'Air', 'Swell'];

  class Engine {
    constructor(getParams) {
      this.getParams = getParams;
      this.listeners = {};
      this.started = false;
      this.muted = false;
      this.level = 0.8;
    }

    on(ev, fn) { (this.listeners[ev] = this.listeners[ev] || []).push(fn); }
    emit(ev, d) { (this.listeners[ev] || []).forEach((f) => { try { f(d); } catch (e) { console.error(e); } }); }
    emitAt(t, ev, d) { setTimeout(() => this.emit(ev, d), Math.max(0, (t - this.ctx.currentTime) * 1000)); }

    start() {
      if (this.started) return this.ctx.resume();
      const AC = window.AudioContext || window.webkitAudioContext;
      this.ctx = new AC({ latencyHint: 'playback' });
      this.started = true;
      this.buildGraph();
      this.step = 0; this.bar = 0; this.trackBar = 0; this.section = -1;
      this.mel = { idx: 6, left: 0, rest: 2 };
      this.nextTime = this.ctx.currentTime + 0.2;
      this.params = this.getParams(0);
      this.newTrack();
      this.timer = setInterval(() => this.tick(), 40);
      return this.ctx.resume();
    }

    setMuted(m) {
      this.muted = m;
      if (this.ctx) this.out.gain.setTargetAtTime(m ? 0 : this.level, this.ctx.currentTime, 0.3);
    }

    // ---------- graph ----------
    buildGraph() {
      const c = this.ctx;
      const len = c.sampleRate * 2;
      this.noise = c.createBuffer(1, len, c.sampleRate);
      const nd = this.noise.getChannelData(0);
      for (let i = 0; i < len; i++) nd[i] = Math.random() * 2 - 1;

      this.analyser = c.createAnalyser();
      this.analyser.fftSize = 2048;
      this.analyser.smoothingTimeConstant = 0.82;

      this.out = c.createGain();
      this.out.gain.value = 0;
      this.out.gain.setTargetAtTime(this.level, c.currentTime + 0.1, 1.2);

      this.comp = c.createDynamicsCompressor();
      this.comp.threshold.value = -20; this.comp.knee.value = 14; this.comp.ratio.value = 3;
      this.comp.attack.value = 0.02; this.comp.release.value = 0.35;

      this.sat = c.createWaveShaper();
      const curve = new Float32Array(1024);
      for (let i = 0; i < 1024; i++) { const x = i / 511.5 - 1; curve[i] = Math.tanh(1.5 * x) / Math.tanh(1.5); }
      this.sat.curve = curve; this.sat.oversample = '2x';

      this.tone = c.createBiquadFilter();
      this.tone.type = 'lowpass'; this.tone.frequency.value = 3000; this.tone.Q.value = 0.4;

      this.bus = c.createGain();
      this.fade = c.createGain();
      this.bus.connect(this.fade); this.fade.connect(this.tone); this.tone.connect(this.sat); this.sat.connect(this.comp);
      this.comp.connect(this.out); this.out.connect(this.analyser); this.analyser.connect(c.destination);
      // Per-channel analysers for the vectorscope and VU needles (fed through a silent gain so they keep running).
      const split = c.createChannelSplitter(2), hush = c.createGain(); hush.gain.value = 0;
      this.anL = c.createAnalyser(); this.anR = c.createAnalyser(); this.anL.fftSize = this.anR.fftSize = 2048;
      this.out.connect(split); split.connect(this.anL, 0); split.connect(this.anR, 1);
      this.anL.connect(hush); this.anR.connect(hush); hush.connect(c.destination);

      // Reverb: generated impulse, darkened.
      this.verbIn = c.createGain();
      const verb = c.createConvolver(); verb.buffer = this.impulse(3.6);
      const verbTone = c.createBiquadFilter(); verbTone.type = 'lowpass'; verbTone.frequency.value = 3200;
      const verbOut = c.createGain(); verbOut.gain.value = 0.6;
      this.verbIn.connect(verb); verb.connect(verbTone); verbTone.connect(verbOut); verbOut.connect(this.bus);

      // Tape-ish echo for the lead.
      this.delay = c.createDelay(2);
      this.delay.delayTime.value = 0.5625;
      const fb = this.delayFb = c.createGain(); fb.gain.value = 0.25;
      const dTone = c.createBiquadFilter(); dTone.type = 'lowpass'; dTone.frequency.value = 2000;
      const dOut = c.createGain(); dOut.gain.value = 0.45;
      this.delay.connect(dTone); dTone.connect(fb); fb.connect(this.delay);
      dTone.connect(dOut); dOut.connect(this.bus); dOut.connect(this.verbIn);

      const send = (from, to, g) => { const s = c.createGain(); s.gain.value = g; from.connect(s); s.connect(to); return s; };

      // Electric piano with tremolo.
      this.epBus = c.createGain();
      const trem = c.createGain(); trem.gain.value = 0.86;
      const tLfo = c.createOscillator(); tLfo.frequency.value = 4.1;
      const tDepth = c.createGain(); tDepth.gain.value = 0.12;
      tLfo.connect(tDepth); tDepth.connect(trem.gain); tLfo.start();
      this.epBus.connect(trem); trem.connect(this.bus); send(trem, this.verbIn, 0.32);

      this.padBus = c.createGain(); this.padBus.connect(this.bus); send(this.padBus, this.verbIn, 0.7);
      this.melBus = c.createGain(); this.melBus.connect(this.bus); send(this.melBus, this.verbIn, 0.45); // Each lead note sends its own echo (see echoSend), so clashing echoes can be reduced.
      // The bass sits under the music, not in front of it: a gentle
      // high shelf and a low-pass on its bus keep the new upright and synth sounds out of the keys' and melody's range.
      this.bassBus = c.createGain(); this.bassBus.gain.value = 0.85; // busier lines than before, so a touch lower
      const bShelf = c.createBiquadFilter(); bShelf.type = 'highshelf'; bShelf.frequency.value = 320; bShelf.gain.value = -9;
      const bLp = c.createBiquadFilter(); bLp.type = 'lowpass'; bLp.frequency.value = 700; bLp.Q.value = 0.5;
      this.bassBus.connect(bShelf); bShelf.connect(bLp); bLp.connect(this.bus);
      this.drumBus = c.createGain();
      const dLp = c.createBiquadFilter(); dLp.type = 'lowpass'; dLp.frequency.value = 4200;
      this.drumBus.connect(dLp); dLp.connect(this.bus); send(dLp, this.verbIn, 0.08);
      this.fxBus = c.createGain(); this.fxBus.gain.value = 0.6; this.fxBus.connect(this.bus); send(this.fxBus, this.verbIn, 1.0);

      // Wow and flutter: one slow LFO on every oscillator's detune.
      const wow = c.createOscillator(); wow.frequency.value = 0.31;
      this.wowG = c.createGain(); this.wowG.gain.value = 5;
      wow.connect(this.wowG); wow.start();

      // Tape hiss bed (post tone filter so it stays airy).
      const hiss = c.createBufferSource(); hiss.buffer = this.noise; hiss.loop = true;
      const hbp = c.createBiquadFilter(); hbp.type = 'bandpass'; hbp.frequency.value = 5200; hbp.Q.value = 0.5;
      this.hissG = c.createGain(); this.hissG.gain.value = 0.006;
      hiss.connect(hbp); hbp.connect(this.hissG); this.hissG.connect(this.comp); hiss.start();
      this.crackleBus = c.createGain(); this.crackleBus.connect(this.comp);

      // Acoustic-ish piano (rainy day / lofi piano) and the synth bus (synthwave arp and lead).
      this.pianoBus = c.createGain(); this.pianoBus.connect(this.bus); send(this.pianoBus, this.verbIn, 0.4);
      this.synthBus = c.createGain(); this.synthBus.gain.value = 0.8; this.synthBus.connect(this.bus); send(this.synthBus, this.verbIn, 0.35); send(this.synthBus, this.delay, 0.2);

      // Vaporwave's chorus, pitch wobble and mall reverb are built the first time a vaporwave song plays (vaporGraph).

      // Rain bed: only switched on in the rainy-day style, i.e. when the city reports rain.
      const rain = c.createBufferSource(); rain.buffer = this.noise; rain.loop = true;
      const rlp = c.createBiquadFilter(); rlp.type = 'lowpass'; rlp.frequency.value = 2600;
      const rhp = c.createBiquadFilter(); rhp.type = 'highpass'; rhp.frequency.value = 500;
      this.rainG = c.createGain(); this.rainG.gain.value = 0;
      rain.connect(rhp); rhp.connect(rlp); rlp.connect(this.rainG); this.rainG.connect(this.comp); rain.start();
    }

    // Storm wind. Built the first
    // time a song's city has wind over ~25 mph (p.gale > 0). Filtered noise whose pitch and level sway with
    // two slow, out-of-step gusts, so it breathes rather than howls. It stays well under the music.
    windGraph() {
      const c = this.ctx;
      const n = c.createBufferSource(); n.buffer = this.noise; n.loop = true;
      const bp = c.createBiquadFilter(); bp.type = 'bandpass'; bp.frequency.value = 520; bp.Q.value = 1.1;
      const lp = c.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 1500;
      const gust = c.createGain(); gust.gain.value = 0.6;
      this.windG = c.createGain(); this.windG.gain.value = 0;
      // One gust signal (two slow, out-of-step waves, about -1 to 1) drives the wind sound and, scaled by how
      // strong the wind is, the music itself: the whole mix's tone opens and closes with each gust, and the
      // pads swell and ebb, as if the weather were blowing through the room.
      this.gust = c.createGain(); this.gust.gain.value = 1;
      for (const [hz, a] of [[0.071, 0.62], [0.163, 0.38]]) { const o = c.createOscillator(); o.frequency.value = hz; const g = c.createGain(); g.gain.value = a; o.connect(g); g.connect(this.gust); o.start(); }
      const to = (depth, param) => { const g = c.createGain(); g.gain.value = depth; this.gust.connect(g); g.connect(param); return g; };
      to(0.4, gust.gain); to(220, bp.frequency);
      this.gustTone = to(0, this.tone.frequency);
      this.gustPad = to(0, this.padBus.gain);
      n.connect(bp); bp.connect(lp); lp.connect(gust); gust.connect(this.windG); this.windG.connect(this.comp); n.start();
    }

    // Vaporwave bus: a two-voice chorus (short delays swept by slow LFOs), and a long, dark "empty mall"
    // reverb of its own. One slow LFO also wobbles the pitch of every vaporwave voice, like a stretched tape.
    vaporGraph() {
      if (this.vaporBus) return;
      const c = this.ctx;
      this.vaporBus = c.createGain(); this.vaporBus.gain.value = 0.9;
      const dry = c.createGain(); dry.gain.value = 0.55;
      this.vaporBus.connect(dry); dry.connect(this.bus);
      [[0.013, 0.23, -0.6], [0.019, 0.37, 0.6]].forEach(([base, rate, pan]) => {
        const d = c.createDelay(0.05); d.delayTime.value = base;
        const lfo = c.createOscillator(); lfo.frequency.value = rate;
        const depth = c.createGain(); depth.gain.value = 0.0035;
        lfo.connect(depth); depth.connect(d.delayTime); lfo.start();
        const g = c.createGain(); g.gain.value = 0.42; const p = c.createStereoPanner(); p.pan.value = pan;
        this.vaporBus.connect(d); d.connect(g); g.connect(p); p.connect(this.bus); p.connect(this.verbIn);
      });
      this.mallIn = c.createGain();
      const mall = c.createConvolver(); mall.buffer = this.impulse(5.5, 0.06);
      const mTone = c.createBiquadFilter(); mTone.type = 'lowpass'; mTone.frequency.value = 2400;
      const mOut = c.createGain(); mOut.gain.value = 0.7;
      this.mallIn.connect(mall); mall.connect(mTone); mTone.connect(mOut); mOut.connect(this.bus);
      const send = c.createGain(); send.gain.value = 0.8; this.vaporBus.connect(send); send.connect(this.mallIn);
      const wob = c.createOscillator(); wob.frequency.value = 0.19;
      this.vaporWob = c.createGain(); this.vaporWob.gain.value = 14;
      wob.connect(this.vaporWob); wob.start();
    }

    impulse(sec, preSec = 0.02) {
      const c = this.ctx, len = Math.floor(c.sampleRate * sec), pre = Math.floor(c.sampleRate * preSec);
      const b = c.createBuffer(2, len, c.sampleRate);
      for (let ch = 0; ch < 2; ch++) {
        const d = b.getChannelData(ch);
        for (let i = pre; i < len; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, 2.6);
      }
      return b;
    }

    // ---------- clock ----------
    // Music is organised in tracks of 2 to 4 minutes: intro, A, (A again), B, A, outro.
    // Data is read once per track, so tempo, key, mood and tone never change mid-song.
    tick() {
      const ahead = document.hidden ? 1.5 : 0.3;
      while (this.nextTime < this.ctx.currentTime + ahead) {
        if (this.step === 0) this.startBar(this.nextTime);
        this.playStep(this.step, this.nextTime);
        this.nextTime += this.dur16;
        this.step++;
        if (this.step === this.meter.spb) {
          this.step = 0; this.bar++; this.trackBar++;
          if (this.trackBar >= this.sec.totalBars) this.endTrack();
        }
      }
    }

    partAt(bar) {
      for (const pt of this.sec.parts) if (bar >= pt.start && bar < pt.start + pt.bars) return pt;
      return this.sec.parts[this.sec.parts.length - 1];
    }

    startBar(t) {
      const pt = this.part = this.partAt(this.trackBar);
      this.partBar = this.trackBar - pt.start;
      if (this.partBar === 0) {
        this.mel = { idx: 6, left: 0, rest: pt.name === 'B' ? 2 : 0 };
        this.emitAt(t, 'part', { name: pt.name, bars: pt.bars, track: this.sec.index });
      }
      // Fade the music over the last four bars of the outro.
      if (pt.name === 'outro' && this.partBar === pt.bars - 4) {
        this.fade.gain.setValueAtTime(1, t);
        this.fade.gain.linearRampToValueAtTime(0.0001, t + 4 * this.barSec);
      }
    }

    endTrack() {
      // A few seconds of needle crackle between tracks, then the next one.
      const t = this.nextTime, gap = 3.2;
      for (let k = 0; k < 16; k++) this.crackle(t + Math.random() * gap, 1.8);
      this.hissG.gain.setTargetAtTime(0.012, t, 0.4);
      this.hissG.gain.setTargetAtTime(0.004 + this.params.air * 0.006, t + gap, 0.6);
      this.emitAt(t, 'gap', { seconds: gap });
      this.nextTime += gap;
      this.newTrack();
    }

    newTrack() {
      this.section++;
      this.trackBar = 0; this.step = 0;
      const p = this.params = this.getParams(this.section);
      const r = this.rng = makeRng((p.seed || 1) + this.section * 7919);
      const st = STYLES[p.style] || STYLES.hiphop;
      const M = this.meter = meterFor(p.meter, p.style);
      // dur16: one step. barSec: one bar. q: a 16th note at this tempo, the unit the microtiming is measured in.
      this.dur16 = 60 / p.bpm / M.beat;
      this.barSec = M.beats * 60 / p.bpm;
      const q = 60 / p.bpm / 4;
      const plan = pickPlan(p.bpm, r(), M, p.lengthSec);
      // p.avoid (optional): the loops to steer clear of, for a page replaying one song out of its run.
      // The chords: composed for this song (tv/harmony.js). The song city's sky leans the colour (rain: darker
      // borrowed chords, clear: lydian), its wind the harmonic rhythm, the style the vocabulary. Never the
      // same pair of loops as the last song.
      const F = p.feel || {};
      // p.harmSky (optional): a mood's own lean on the chord colour, in place of the sky (sunrise: bright lydian).
      const harm = H.songFor({ mood: p.mood, style: p.style, meter: M.id, key: p.key, plan, r, sky: p.harmSky != null ? p.harmSky : p.rain ? 0 : F.sky, breeze: F.breeze, rain: !!p.rain,
        avoid: p.avoid || (this.sec && this.sec.harm ? this.sec.harm.sigs : []) });
      let start = 0;
      const parts = plan.map(([name, bars], i) => {
        const hp = harm.parts[i], tl = [];
        hp.chords.forEach((c, ci) => { for (let h = 0; h < c.halves; h++) tl.push(ci); });
        const pt = { name, bars, start, chords: hp.chords, tl };
        start += bars; return pt;
      });
      // The chord after each part's last one: the next part's first (the outro's last chord rings on).
      parts.forEach((pt, i) => { pt.after = parts[i + 1] ? parts[i + 1].chords[0] : pt.chords[pt.chords.length - 1]; });
      const timbre = r() < 0.55 ? st.lead[0] : st.lead[1];
      this.sec = {
        index: this.section, harm, parts, totalBars: start, bpm: p.bpm, key: p.key, keyName: p.keyName, mood: p.mood, tod: p.tod,
        drums: p.drums, drumReason: p.drumReason,
        // The page can name the song from its data (p.title); the word pair is the fallback. Both words
        // are still drawn so the chords that follow come out of the same random sequence.
        title: ((w) => p.title || w)(WORD_A[Math.floor(r() * WORD_A.length)] + ' ' + WORD_B[Math.floor(r() * WORD_B.length)]),
        timbreA: timbre, timbreB: timbre === st.lead[0] ? st.lead[1] : st.lead[0],
        style: p.style, styleName: p.rain ? 'RAINY DAY' : st.name, st, rain: !!p.rain,
        compA: Math.floor(r() * 2),
        hook: this.makeHook(r),
        startTime: this.nextTime,
        meter: M.id,
      };
      const sec = this.sec;
      sec.hookM = this.mapHook(sec.hook, M);
      // The groove: this song's drum patterns, how far each player leans off the grid, and where the drums drop out.
      const kits = GROOVES[M.id], kit = kits[st.drums] ? st.drums : Object.keys(kits)[0], G = kits[kit];
      const others = (g) => G.A.filter((x) => x !== g);
      const gA = G.A[Math.floor(r() * G.A.length)];
      const oth = others(gA), gA2 = r() < 0.3 ? G.B[Math.floor(r() * G.B.length)] : oth.length ? oth[Math.floor(r() * oth.length)] : gA;
      // B is half-time in most songs (hip hop and chillhop: 80%, the others: half the time); otherwise it gets another straight groove.
      const halfB = r() < (kit === 'boombap' || kit === 'chill' ? 0.8 : 0.5);
      const gB = halfB || !oth.length ? G.B[Math.floor(r() * G.B.length)] : oth[Math.floor(r() * oth.length)];
      sec.kit = kit; sec.groove = { A: gA, A2: gA2, B: gB, outro: gA };
      sec.grooveName = gA.name;
      // Dilla-style feel: kick a touch early, snare late, hats loose, bass and keys lazy behind the beat.
      // In seconds. The amount is the style's looseness times this song's own lean (0.45 to 1.1).
      const lean = (LOOSE[p.style] != null ? LOOSE[p.style] : 0.6) * (0.45 + 0.65 * r());
      sec.mt = {
        kick: -(0.02 + 0.08 * r()) * lean * q,
        snare: (0.06 + 0.16 * r()) * lean * q,
        hat: (-0.03 + 0.1 * r()) * lean * q,
        jitter: 0.05 * lean * q,
        bass: 0.12 * r() * lean * q,
        keys: (0.02 + 0.1 * r()) * lean * q,
      };
      // Swing: the style's amount, warmer cities a little looser (p.swingScale), and each song its own (x0.75 to x1.25).
      // 12/8 already rolls in triplets, so it plays straight on its own grid.
      sec.swing = M.id === '12/8' ? 0 : st.swing * (p.swingScale || 1) * (0.75 + 0.5 * r());
      // Drop the drums for a bar or two at a phrase end now and then: zero, one or two times a song.
      sec.drops = this.makeDrops(parts, r, p.drums && st.drums !== 'none');
      // The rolling broken chord in 12/8: rainy-day piano most of the time, and very softly under sleep/ambient.
      sec.roll = M.id === '12/8' && (st.keys === 'swell' || r() < 0.65);
      // The bass player: this song's lines, sound and touch.
      sec.bassP = this.makeBass(p.style, r, M.id);
      sec.feelText = (p.drums && st.drums !== 'none' ? `${gA.name} groove, snare ${Math.round(sec.mt.snare * 1000)} ms late` : 'no drums')
        + (sec.swing > 0 ? ` · swing ${Math.round(sec.swing * 100)}%` : '')
        + (st.bass !== 'drone' ? ` · bass: ${M.id === '4/4' && sec.bassP.A ? `${sec.bassP.A.name} line, ` : ''}${sec.bassP.tone}${sec.bassP.slide > 0.15 ? ', slides' : ''}` : '');
      const t = this.nextTime;
      // A dotted-eighth echo, following this song's tempo. The gap between songs lets the previous echo fade.
      this.delaySec = Math.min(2, 0.75 * 60 / p.bpm);
      this.delay.delayTime.setValueAtTime(this.delaySec, t);
      this.delayFb.gain.setValueAtTime(p.mood === 'dark' ? 0.22 : 0.26, t);
      this.verbIn.gain.setTargetAtTime(1, t, 0.1);
      if (this.mallIn) this.mallIn.gain.setTargetAtTime(1, t, 0.1);
      this.lastLead = null;
      this.fade.gain.cancelScheduledValues(t);
      this.fade.gain.setValueAtTime(0.0001, t);
      this.fade.gain.linearRampToValueAtTime(1, t + 1.5);
      if (p.style === 'vaporwave') this.vaporGraph();
      // Synthwave opens the tone up; vaporwave closes it a little, like a slowed-down tape.
      this.toneHz = p.style === 'synthwave' ? Math.min(6000, p.toneHz * 1.3) : p.style === 'vaporwave' ? Math.max(1100, p.toneHz * 0.75) : p.toneHz;
      this.tone.frequency.setTargetAtTime(this.toneHz, t, 1.5);
      // Heavier rain and storm-strength wind sit a little louder in the rain bed.
      this.rainG.gain.setTargetAtTime(p.rain ? 0.05 * (1 + (p.heavy ? 0.3 : 0) + 0.5 * (p.gale || 0)) : 0, t, 2);
      if (p.gale > 0 && !this.windG) this.windGraph();
      const gale = p.gale || 0;
      if (this.windG) {
        this.windG.gain.setTargetAtTime(WIND_LEVEL * Math.pow(gale, 0.7), t, 3);
        this.gustTone.gain.setTargetAtTime(this.toneHz * 0.35 * gale, t, 3);  // tone sways up to about ±35% in a hurricane
        this.gustPad.gain.setTargetAtTime(0.45 * gale, t, 3);                // pads swell and ebb with the gusts
      }
      // Tape wow deepens with storm wind: the instruments waver a little more, never out of tune enough to sour.
      this.wowG.gain.setTargetAtTime(5 + 9 * gale, t, 3);
      clearTimeout(this.snowTimer); if (p.snow) this.snowTimer = setTimeout(() => this.snowTick(), Math.max(2000, (t - this.ctx.currentTime) * 1000 + 4000));
      this.emitAt(t, 'track', Object.assign({}, this.sec, {
        progName: harm.name, form: plan.map((x) => x[0].replace('A2', 'A')).join(' '),
        seconds: start * this.barSec,
      }));
    }

    // This song's bass player: an A line, a different one for the repeat (jazz may walk it), a B line, the
    // sound (round sub, plucked upright or warm synth) and its brightness, and how it plays.
    makeBass(style, r, meter) {
      const F = BASS_FEEL[style] || BASS_FEEL.hiphop, L = BASSLINES[style];
      const span = (x) => x[0] + (x[1] - x[0]) * r();
      let tw = 0; for (const k in F.tone) tw += F.tone[k];
      let u = r() * tw, tone = 'sub';
      for (const k in F.tone) { u -= F.tone[k]; if (u <= 0) { tone = k; break; } }
      const b = { tone, bright: 0.8 + 0.5 * r(), leg: span(F.leg), ghost: span(F.ghost), slide: span(F.slide), fill: span(F.fill) };
      if (!L || meter !== '4/4') return b;
      const pick = (arr, not) => { const c = arr.filter((x) => x !== not); return (c.length ? c : arr)[Math.floor(r() * (c.length ? c.length : arr.length))]; };
      b.A = pick(L.A);
      b.A2 = F.walkA2 && r() < F.walkA2 ? L.B[0] : pick(L.A, b.A);
      b.B = pick(L.B);
      b.outro = b.A;
      return b;
    }

    // One step of a written bass line. Returns true if it handled the step.
    bassLine(s, t, tt, onset, toNext, line, ctxB) {
      const { bn, third, fifth, sev, approachTo, busy, ghostOK } = ctxB;
      const bp = this.sec.bassP, d16 = this.dur16, r = this.rng;
      let ch = line[s];
      const forced = onset && ch !== 'R' && ch !== 'r';
      if (forced) ch = 'R'; // a new chord always gets its root, held until the line's next note
      if (ch === '.' || ch === '~') return;
      // Written length: this step plus the holds after it, never past the next chord.
      let len = 1; while (s + len < line.length && (line[s + len] === '~' || (forced && line[s + len] === '.'))) len++;
      len = Math.min(len * bp.leg, toNext - 0.3);
      if (len <= 0.2) return;
      const at = ch === 'R' || ch === 'r' ? t : tt;
      if (ch === 'g') {
        if (!ghostOK || r() >= bp.ghost) return;
        this.bass(at, r() < 0.6 ? bn + 12 : bn, Math.min(0.6, len) * d16, 0.28, true);
        return;
      }
      const n = ch === 'R' || ch === 'r' ? bn : ch === '5' ? bn + fifth : ch === '3' ? bn + third : ch === '7' ? bn + sev : ch === '8' ? bn + 12 : ch === 'a' ? approachTo : bn;
      // Roots lead; octaves, fifths, approach and fill notes sit back so the line moves without shouting.
      const v = (ch === 'R' ? 0.9 : ch === 'r' ? 0.65 : ch === '8' ? 0.5 : ch === 'a' ? 0.5 : 0.56) * (this.bassFill && s >= 8 ? 0.85 : 1);
      const slide = (ch === 'R' && onset && r() < bp.slide) ? -1 - (r() < 0.3 ? 1 : 0) : 0;
      this.bass(at, n, len * d16, v * (busy ? 1 : 0.75), false, slide);
    }

    // Drum dropouts: candidates are bars 7-8 of a 16-bar A (just before the hook comes back) and the
    // last bar or two of any A or A2. Returns a Set of track bars where the drums rest.
    makeDrops(parts, r, drums) {
      const drops = new Set();
      if (!drums) return drops;
      const cand = [];
      for (const pt of parts) {
        if (pt.name !== 'A' && pt.name !== 'A2') continue;
        if (pt.bars >= 16) cand.push(r() < 0.5 ? [pt.start + 6, pt.start + 7] : [pt.start + 7]);
        cand.push(r() < 0.4 ? [pt.start + pt.bars - 2, pt.start + pt.bars - 1] : [pt.start + pt.bars - 1]);
      }
      const n = r() < 0.25 ? 0 : r() < 0.6 ? 1 : 2;
      for (let i = 0; i < n && cand.length; i++) cand.splice(Math.floor(r() * cand.length), 1)[0].forEach((b) => drops.add(b));
      return drops;
    }

    // The hook is written on the 4/4 grid (two bars of 16 steps); in 3/4 and 12/8 it is stretched onto the
    // meter's grid and snapped to eighth notes (triplet eighths in 12/8). Two notes landing together keep the later one.
    mapHook(hook, M) {
      if (M.spb === 16) return hook;
      const f = M.spb / 16, out = [];
      for (const h of hook) {
        const s = Math.round((h.s * f) / 2) * 2;
        if (s >= 2 * M.spb) continue;
        const n = { s, len: Math.max(2, Math.round((h.len * f) / 2) * 2), deg: h.deg };
        if (out.length && out[out.length - 1].s === s) out[out.length - 1] = n; else out.push(n);
      }
      return out;
    }

    // A two-bar melody hook for the whole track: a hand-made rhythm plus a stepwise contour on the pentatonic scale.
    makeHook(r) {
      const RHYTHMS = [
        [[0, 3], [3, 3], [6, 2], [8, 8], [20, 4], [24, 8]],
        [[0, 2], [2, 2], [4, 4], [10, 2], [12, 12]],
        [[2, 2], [4, 2], [6, 6], [16, 2], [18, 2], [20, 10]],
        [[0, 6], [6, 2], [8, 2], [10, 6], [24, 8]],
        [[0, 4], [4, 4], [8, 2], [10, 2], [12, 4], [16, 12]],
      ];
      const rhythm = RHYTHMS[Math.floor(r() * RHYTHMS.length)];
      let deg = 3 + Math.floor(r() * 3);
      const moves = [-1, 1, -1, 1, 2, -2, 0];
      const notes = rhythm.map(([s, len], i) => {
        if (i > 0) deg = clamp(deg + moves[Math.floor(r() * moves.length)], 0, 8);
        if (i === rhythm.length - 1) deg = [0, 2, 3, 5, 7, 8].reduce((a, b) => (Math.abs(b - deg) < Math.abs(a - deg) ? b : a));
        return { s, len, deg };
      });
      // Occasionally the second bar answers the first with a mirrored contour.
      if (r() < 0.35) {
        const first = notes.filter((n) => n.s < 16), second = notes.filter((n) => n.s >= 16);
        const rising = first.length < 2 || first[first.length - 1].deg >= first[0].deg;
        const span = second.length;
        second.forEach((n, i) => {
          const k = span > 1 ? i / (span - 1) : 1;
          n.deg = clamp(Math.round(rising ? 6 - 4 * k : 2 + 4 * k), 0, 8);
        });
        notes.mirrored = true;
      }
      return notes;
    }

    scaleTones() {
      const sec = this.sec;
      const sc = sec.mood === 'dark' ? (H.MINOR_SCALES[sec.harm.scale] || H.MINOR_SCALES.aeolian) : [0, 2, 4, 5, 7, 9, 11];
      return sc.map((v) => mod12(sec.key + v));
    }

    hookMidi(deg, strong = false) {
      const pent = this.sec.mood === 'dark' ? [0, 3, 5, 7, 10] : [0, 2, 4, 7, 9];
      let base = 60 + this.sec.key; if (base < 64) base += 12;
      let m = base + 12 * Math.floor(deg / 5) + pent[deg % 5];
      const ch = this.chord;
      if (!ch) return m;
      if (strong) return nearest(m, stableTones(ch));
      // Move a note that rubs a semitone or forms a tritone against the current chord to the nearest fitting note.
      if (clashes(m, ch)) {
        const fits = [];
        for (let n = m - 6; n <= m + 6; n++) if (ch.pcs.includes(mod12(n))) fits.push(n);
        if (fits.length) m = fits.reduce((a, b) => (Math.abs(b - m) < Math.abs(a - m) ? b : a));
      }
      return m;
    }

    // The chord sounding a number of steps after the current step.
    chordAhead(steps) {
      const sec = this.sec, spb = this.meter.spb;
      const abs = (this.part.start + this.partBar) * spb + (this.curStep || 0) + Math.max(0, steps);
      const bar = Math.floor(abs / spb);
      if (bar >= sec.totalBars) return null;
      const pt = this.partAt(bar);
      const half = Math.floor((abs - pt.start * spb) / (spb / 2));
      return pt.chords[pt.tl[Math.min(half, pt.tl.length - 1)]];
    }

    // A melody note that would still be sounding when the chord changes is cut at the change if it would rub
    // a semitone or form a tritone against the next chord. Long extensions also stop at a change unless they
    // are stable notes of the next chord. len and toNext in steps.
    fitLen(m, len, toNext, ci) {
      if (len <= toNext) return len;
      const pt = this.part, nx = pt.chords[ci + 1] || pt.after;
      const rub = clashes(m, nx);
      const tension = len >= 4 && !stableTones(nx).includes(mod12(m));
      return rub || tension ? Math.max(0.5, toNext - 0.5) : len;
    }

    // Resolve a tension from the previous melody note by moving to a nearby stable note.
    resolveNote(prev, ch, lo = 64, hi = 88) {
      const stable = stableTones(ch);
      let best = nearest(prev, stable, lo, hi), bd = Infinity;
      for (let n = lo; n <= hi; n++) {
        if (!stable.includes(mod12(n))) continue;
        const d = Math.abs(n - prev);
        // Prefer a step down or up by one or two semitones.
        const cost = d === 0 ? 1.5 : d + (d > 2 ? 3 : 0);
        if (cost < bd) { best = n; bd = cost; }
      }
      return best;
    }

    playStep(s, t) {
      const sec = this.sec, p = this.params, r = this.rng, d16 = this.dur16;
      const pt = this.part, pb = this.partBar, name = pt.name, st = sec.st;
      const M = this.meter, spb = M.spb, mt = sec.mt;
      // Where we are in this part's chords. Chords last whole bars or, at a busy turnaround, half a bar.
      const hs = spb / 2, ci = pt.tl[Math.min(pb * 2 + (s >= hs ? 1 : 0), pt.tl.length - 1)], ch = pt.chords[ci];
      const chStep = ch.start * hs, nowStep = pb * spb + s;
      const onset = nowStep === chStep; // a new chord starts on this step
      const pbars = ch.halves / 2; // this chord's length in bars
      const barOfChord = pb - Math.floor(ch.start / 2);
      const toNext = chStep + ch.halves * hs - nowStep; // steps until the next chord
      const nextRootPc = (pt.chords[ci + 1] || pt.after).rootPc;
      const type = ch.type, rootPc = ch.rootPc;
      const isA = name === 'A' || name === 'A2', isB = name === 'B';
      const outroTail = name === 'outro' && pb >= 4;
      const swing = s % 4 === 2 ? d16 * sec.swing : 0;
      const tt = t + swing;
      const bar = pbars * this.barSec; // one chord's length in seconds
      this.curStep = s;

      if (onset) {
        // Voiced ahead of time by tv/harmony.js: each chord as close as it can sit to the one before.
        const notes = ch.notes;
        this.chord = { rootPc, type, notes, pcs: ch.pcs };
        const nx = pt.chords[ci + 1] || pt.after;
        const cadence = nx !== ch && nx.off === 0 && (H.DOM.has(type) || ci === pt.chords.length - 1 || name === 'outro');
        this.cadence = cadence;
        this.pad(t, notes, bar, p.padHz * (isB ? 1.25 : 1) * (st.padLift || 1), st.drums === 'none' ? 1.6 : 1);
        // Send less into the reverb just before a cadence, so the arriving home chord is clear.
        if (cadence) {
          const at = t + Math.max(0, bar - Math.min(this.barSec, bar * 0.5));
          this.verbIn.gain.setTargetAtTime(0.65, at, 0.15);
        } else {
          this.verbIn.gain.setTargetAtTime(1, t + 0.1, 0.4);
        }
        if (this.mallIn) {
          if (cadence) this.mallIn.gain.setTargetAtTime(0.7, t + Math.max(0, bar - Math.min(this.barSec, bar * 0.5)), 0.15);
          else this.mallIn.gain.setTargetAtTime(1, t + 0.1, 0.4);
        }
        this.emitAt(t, 'chord', { rootPc, type });
        // Space weather in a supporting role: a high shimmer that brightens with the solar wind,
        // and, only during a geomagnetic storm (Kp 5+), an aurora pad that swells in over the song.
        const cdur = bar, body = name !== 'intro' && !outroTail;
        if (body && p.shimmer > 0) this.solarShimmer(t, this.chord.pcs, cdur, p.shimmer);
        if (p.aurora > 0 && !outroTail) this.auroraPad(t, rootPc, cdur, p.aurora * clamp((this.trackBar + 1) / 16, 0.15, 1));
      }

      // Keys: electric piano (hip hop, jazz, chillhop), piano, a synth arpeggio (synthwave), a wobbly chorused
      // electric piano held long like a slowed loop (vaporwave) or one soft swell per chord (ambient).
      if (st.keys === 'vapor') {
        if (!outroTail || (s === 0 && pb === 4)) {
          const vel = (name === 'intro' ? 0.75 : 1) * (isB ? 0.85 : 1);
          if (onset) this.chord.notes.forEach((n, i) => this.vep(t + i * 0.03, n, 0.9 * vel, Math.min(pbars, 2) * this.barSec * 0.9));
          else if (s === 0) this.chord.notes.forEach((n, i) => this.vep(t + i * 0.03, n, 0.5 * vel, Math.min(12, toNext) * d16));
          // The loop's little echo: a soft restrike of the top two notes on the "and" of three.
          if (s === 10 && isA && toNext > 2 && r() < 0.5) this.chord.notes.slice(-2).forEach((n, i) => this.vep(tt + i * 0.03, n, 0.35 * vel, Math.min(5, toNext) * d16));
        }
      } else if (st.keys === 'arp') {
        if (!(name === 'intro' && pb < 2) && !outroTail) {
          const ns = this.chord.notes, up = ns.concat(ns.map((n) => n + 12));
          const n = up[(s + (barOfChord % 2) * 3) % up.length];
          this.synth(t, n, 1.6 * d16, s % 4 === 0 ? 0.7 : 0.45, true);
        }
      } else if (st.keys === 'swell') {
        if (onset) this.chord.notes.forEach((n, i) => this.ep(t + i * 0.09, n, 0.32, bar * 0.6));
        // 12/8 sleep songs: a very soft broken chord on every other triplet eighth, under the swell.
        if (sec.roll && s % 4 === 0 && name !== 'intro' && !outroTail) {
          const ns = this.chord.notes;
          this.ep(t + mt.keys, ns[ROLL[(s / 2) % 6] % ns.length] + 12, s % M.beat === 0 ? 0.16 : 0.11, Math.min(8, toNext) * d16);
        }
      } else if (sec.roll && (isA || isB)) {
        // Rolling 12/8 piano: the chord broken up and down on every triplet eighth, leaning on each beat.
        if (s % 2 === 0) {
          const ns = this.chord.notes;
          const vel = (s % M.beat === 0 ? 0.62 : 0.42) * (0.85 + r() * 0.25) * (isB ? 0.85 : 1);
          this.piano(t + mt.keys + r() * 0.008, ns[ROLL[(s / 2) % 6] % ns.length], vel, Math.min(5, toNext) * d16);
        }
      } else {
        const CS = COMP_SETS[M.id];
        const comp = name === 'intro' || name === 'outro' || !sec.drums ? CS.hold : isB ? CS.B : CS.A[sec.compA];
        // A chord that arrives mid-bar gets its own stab if the pattern has none there; no stab rings into the next chord.
        const hits = comp.filter((x) => x[0] === s);
        if (onset && s !== 0 && !hits.length) hits.push([s, 0.6, Math.min(8, toNext)]);
        for (const [cs, v, l0] of hits) {
          if (barOfChord > 0 && cs === 0 && comp === CS.hold) continue;
          const l = l0 >= toNext ? toNext - 0.6 : l0; // let go just before the next chord
          const vel = v * (0.85 + r() * 0.25) * (name === 'intro' ? 0.8 : 1);
          const kt = tt + mt.keys;
          if (st.keys === 'piano') this.chord.notes.forEach((n, i) => this.piano(kt + i * 0.02 + r() * 0.01, n, vel * 0.8, l * d16));
          else this.chord.notes.forEach((n, i) => this.ep(kt + i * 0.014 + r() * 0.008, n, vel, l * d16));
        }
      }

      // Bass: enters in the third bar of the intro. A soft root continues under the final tonic and fades out.
      if (outroTail && pb === 4 && s === 0) {
        let bn = 36 + rootPc; if (bn > 45) bn -= 12;
        this.finalBass(t, bn, (pt.bars - 4) * this.barSec);
      }
      if (!(name === 'intro' && pb < 2) && !outroTail) {
        let bn = 36 + rootPc; if (bn > 45) bn -= 12;
        const busy = sec.drums && name !== 'intro';
        const bt = (x) => x + mt.bass; // the bass sits a little behind the beat
        const rootLen = (n) => Math.min(n, toNext - 1) * d16; // a held root stops before the next chord
        let nb = 36 + nextRootPc; if (nb > 45) nb -= 12;
        // The approach into the next chord's root: a half step from below or above, a whole step, or its fifth,
        // whichever first sits clear of the chord still playing (no semitone rub against it).
        const cur = this.chord ? this.chord.pcs : [];
        const scale = sec.mood === 'dark' ? this.scaleTones() : null;
        const inScale = (m) => !scale || scale.includes(mod12(m));
        const fits = (m) => { const pc = m % 12; return inScale(m) && (cur.includes(pc) || !cur.some((c) => (c - pc + 12) % 12 === 1 || (pc - c + 12) % 12 === 1)); };
        const approach = [nb > bn ? nb - 1 : nb + 1, nb > bn ? nb + 1 : nb - 1, nb - 2, nb + 2, nb + 7 > 50 ? nb - 5 : nb + 7].find(fits) || bn;
        // The chord's own third and fifth: a sus chord has a fourth, a half-diminished chord a flat fifth, and a
        // 7b9 chord's voicing carries a flat 13 that a plain fifth would rub against (the bass plays the octave).
        const iv = VOICING[type].map(mod12);
        const third = iv.includes(3) ? 3 : iv.includes(4) ? 4 : 5;
        const fifth = type === 'm7b5' ? 6 : type === '7b9' ? 12 : 7;
        let sev = type === 'maj9' || type === 'maj7#11' ? 11 : type === '69' || type === 'm6' || type === 'add9' || type === 'madd9' ? 9 : 10;
        if (type === 'm' || type === 'm9r') sev = 12; // chords without a seventh: the bass uses the octave
        if (!inScale(rootPc + sev)) sev = 12;
        const bp = sec.bassP;
        // A written line (4/4): this part's line, a fill at a phrase end or under a drum dropout.
        let line = bp && bp[name] && !bp[name].walk ? bp[name].l : null;
        const walkHere = bp && bp[name] && bp[name].walk;
        if (line && busy && (isA || isB)) {
          const phraseEnd = pb === pt.bars - 1 || (name === 'A' && pb === 7) || (name === 'A2' && pb === Math.floor(pt.bars / 2) - 1);
          const dropped = sec.drops.has(this.trackBar);
          if (s === 0) this.bassFill = (dropped || phraseEnd) && this.rng() < (dropped ? Math.max(0.6, bp.fill) : bp.fill) ? BASS_FILLS[Math.floor(this.rng() * BASS_FILLS.length)] : null;
          if (this.bassFill && s >= 8) line = this.bassFill;
        }
        // Where the next chord is a beat or less away, 'a' leans into it; otherwise back into this chord's root.
        const approachTo = toNext <= 4 ? approach : ([bn - 1, bn + 1, bn - 2, bn + 2].find(fits) || bn + fifth);
        if (line && M.id === '4/4' && st.bass !== 'drone' && !(st.bass === 'walk' && walkHere)) {
          this.bassLine(s, bt(t), bt(tt), onset, toNext, line, { bn, third, fifth, sev, approachTo, busy, ghostOK: busy && !isB });
        } else if (st.bass === 'drone') {
          if (onset) this.bass(t, bn, bar, 0.6);
        } else if (st.bass === 'walk' && busy && (M.id === '3/4' || M.id === '4/4')) {
          // Walking bass, one note a beat: the root when a chord arrives, then chord tones (4/4: third, fifth,
          // seventh or octave; 3/4: third or fifth, then fifth), and an approach into the next chord on its last beat.
          // Now and then a soft ghost on the "and" before a beat, like a skip.
          if (s % 4 === 0) {
            const beat = (nowStep - chStep) / 4;
            const tones = M.id === '3/4' ? [bn, r() < 0.5 ? bn + third : bn + fifth, bn + fifth] : [bn, bn + third, bn + fifth, bn + (r() < 0.5 ? sev : 12)];
            const n = onset ? bn : toNext === 4 ? approach : tones[beat % tones.length];
            this.bass(bt(onset ? t : tt), n, 3.6 * d16 * (bp ? bp.leg : 1), onset ? 0.85 : M.id === '3/4' ? 0.6 : 0.65);
          } else if (s % 4 === 3 && M.id === '4/4' && bp && toNext > 1 && r() < bp.ghost * 0.4) {
            this.bass(bt(tt), bn + 12, 0.5 * d16, 0.25, true);
          }
        } else if (M.id !== '4/4') {
          // 3/4 and 12/8 roots: long on one (and wherever a chord arrives), an answer halfway through the bar now and then.
          const half = spb / 2;
          if (s === 0 || onset) this.bass(bt(t), bn, rootLen(busy ? half - 2 : spb - 1), 0.9, false, onset && bp && r() < bp.slide && sec.mood !== 'dark' ? -1 : 0);
          else if (s === half && busy && !isB && r() < 0.6) this.bass(bt(tt), r() < 0.6 ? bn + fifth : bn + 12, (half - 2) * d16, 0.55);
          if (M.id === '12/8' && s === 18 && toNext > 5 && busy && isB && r() < 0.4) this.bass(bt(t), bn + fifth, 5 * d16, 0.5);
        } else {
          // Intros and songs without drums: the root, held.
          if (s === 0 || onset) this.bass(bt(t), bn, rootLen(busy ? 9 : 15), 0.9);
        }
      }

      // Drums: this song's grooves (straight in A, usually half-time in B), gone for the intro, the outro
      // tail and the odd dropout bar, each voice leaning off the grid by its own amount.
      if (sec.drums && st.drums !== 'none' && (isA || isB || (name === 'outro' && pb < 4)) && !sec.drops.has(this.trackBar)) {
        this.drumStep(s, s % 4 === 2 ? tt : t, sec.groove[name] || sec.groove.A, isB);
      }

      // The hook: bars 1-2 and 9-10 of each A (only the middle two bars of the repeat), and once, softly, to open the outro.
      // hookAt: the bar the hook starts on, or -1. A 16-bar repeat hears it at bar 9, an 8-bar one at bar 5.
      const a2Hook = Math.floor(pt.bars / 2);
      const hookAt = name === 'A' ? (pb < 2 ? 0 : pb >= 8 && pb < 10 ? 8 : -1)
        : name === 'A2' ? (pb >= a2Hook && pb < a2Hook + 2 ? a2Hook : -1)
        : name === 'outro' && pb < 2 ? 0 : -1;
      if (hookAt >= 0) {
        const pos = (pb - hookAt) * spb + s;
        for (let hi = 0; hi < sec.hookM.length; hi++) {
          const h = sec.hookM[hi];
          if (h.s !== pos) continue;
          // Some repeated hooks answer the original with an inverted contour.
          let deg = h.deg;
          const answer = sec.hookM.mirrored || sec.hook.mirrored;
          if (answer && (name === 'A2' || (name === 'A' && hookAt === 8))) deg = clamp(2 * sec.hookM[0].deg - h.deg, 0, 8);
          const lastHook = hi === sec.hookM.length - 1;
          const strong = lastHook || (s % M.beat === 0 && h.len >= M.beat);
          let m = this.hookMidi(deg, strong);
          const prev = this.lastLead;
          if (prev && prev.tension && Math.abs(m - prev.m) > 2 && lastHook) m = this.resolveNote(prev.m, ch);
          this.playLead(tt, m, this.fitLen(m, h.len, toNext, ci) * d16, name === 'outro' ? 0.6 : 0.85, sec.timbreA);
          this.emitAt(tt, 'note', { midi: m, hook: true });
        }
        return;
      }

      // The closing phrase: two soft notes over the final tonic, ending on its root.
      if (outroTail) {
        if (pb === 4 && (s === 0 || s === M.beat * 2)) {
          const stable = stableTones(ch);
          const ref = this.lastLead ? this.lastLead.m : 72;
          const m = s === 0 ? nearest(ref, [stable[1], stable[2]], 64, 84) : nearest(ref, [stable[0]], 64, 84);
          this.playLead(t, m, (s === 0 ? M.beat * 2 - 0.5 : M.spb) * d16, 0.55, sec.timbreA);
          this.emitAt(t, 'note', { midi: m });
        }
        return;
      }
      // Let the hook breathe for two bars after it plays.
      const afterHook = (name === 'A' && ((pb >= 2 && pb < 4) || (pb >= 10 && pb < 12))) || (name === 'A2' && pb >= a2Hook + 2 && pb < a2Hook + 4);
      if (name === 'intro' || name === 'outro' || afterHook) return;

      // Improvised lead in between: short phrases on chord tones, with rests.
      if (s % 2 === 0) {
        if (s === 0 && this.mel.rest > 0) this.mel.rest--;
        if (this.mel.rest === 0) {
          if (this.mel.left === 0 && s === 0 && r() < 0.6) {
            this.mel.left = 3 + Math.floor(r() * 5);
            this.mel.count = 0;
            this.mel.mirror = r() < 0.3;
            this.mel.dir = r() < 0.7 ? 1 : -1;
          }
          const endOfPart = pb === pt.bars - 1 && s >= spb - 4;
          if (this.mel.left > 0 && (r() < 0.3 + p.density * 0.55 || endOfPart)) {
            const last = this.mel.left === 1 || endOfPart;
            const len = last ? 8 + Math.floor(r() * 6) : 2 + Math.floor(r() * 3);
            const ch = this.chord;
            const prev = this.lastLead ? this.lastLead.m : 76;
            const stable = stableTones(ch);
            const strong = last || (s % M.beat === 0 && len >= M.beat);
            let cand = [];
            const scale = this.scaleTones();
            for (let m = 67; m <= 86; m++) {
              const pc = mod12(m);
              if (strong) { if (stable.includes(pc)) cand.push(m); }
              else if (ch.pcs.includes(pc)) cand.push(m);
              else if (len <= 2 && scale.includes(pc) && !clashes(m, ch)) cand.push(m);
            }
            if (!cand.length) cand = [nearest(prev, stable, 67, 86)];
            let dir = r() < 0.5 ? -1 : 1;
            if (this.mel.mirror) {
              // The first half moves one way; the second half turns back.
              const total = (this.mel.count || 0) + this.mel.left;
              dir = (this.mel.count || 0) < Math.ceil(total / 2) ? this.mel.dir : -this.mel.dir;
            }
            const distance = [1, 2, 2, 3, 3, 4, 5][Math.floor(r() * 7)];
            let target = prev + dir * distance;
            if (target > 84 || target < 69) target = prev - dir * distance;
            let note = cand.reduce((a, b) => (Math.abs(b - target) < Math.abs(a - target) ? b : a));
            if (this.lastLead && this.lastLead.tension) note = this.resolveNote(prev, ch, 67, 86);
            // Avoid a melodic tritone between successive notes.
            if (Math.abs(note - prev) % 12 === 6) {
              const alt = cand.filter((m) => Math.abs(m - prev) % 12 !== 6);
              if (alt.length) note = alt.reduce((a, b) => (Math.abs(b - prev) < Math.abs(a - prev) ? b : a));
            }
            this.playLead(tt, note, this.fitLen(note, len, toNext, ci) * d16, 0.6 + r() * 0.3, isB ? sec.timbreB : sec.timbreA);
            this.emitAt(tt, 'note', { midi: note });
            this.mel.count = (this.mel.count || 0) + 1;
            this.mel.left = last ? 0 : this.mel.left - 1;
            if (this.mel.left === 0) this.mel.rest = 1 + Math.floor(r() * 3);
          }
        }
      }

      if (Math.random() < 0.05 + p.air * 0.05) this.crackle(t + Math.random() * d16);
      if (sec.rain && Math.random() < 0.5) this.crackle(t + Math.random() * d16, 0.35);
    }

    // One step of a groove. t already carries the swing; the kit decides which voices play the rows.
    drumStep(s, t, g, isB) {
      const sec = this.sec, mt = sec.mt, r = this.rng, kit = sec.kit, L = KIT_LEVEL[kit] || KIT_LEVEL.boombap;
      const hit = (ch) => (ch === 'o' ? (r() < 0.4 ? HIT.o : 0) : ch === 'g' ? (r() < 0.15 ? HIT.g : 0) : HIT[ch] || 0);
      const k = hit(g.k[s]), sn = hit(g.s[s]), hc = g.h[s];
      if (k) this.kick(t + mt.kick, k * L.k * (isB ? 0.9 : 1));
      if (sn) {
        if (g.alt && this.partBar % 2 === 0) { /* every other bar */ } else if (kit === 'brush') this.brush(t + mt.snare, sn * L.s * (isB ? 0.8 : 1));
        else if (kit === 'vapor') this.gsnare(t + mt.snare, sn * L.s);
        else this.snare(t + mt.snare, sn * L.s * (isB ? 1.06 : 1), kit === 'gated');
      }
      const ht = t + mt.hat + (Math.random() * 2 - 1) * mt.jitter;
      if (hc === '-') {
        if (r() < this.params.air * 0.45 + (this.params.gale || 0) * 0.25 + (kit === 'chill' ? 0.4 : 0)) this.hat(ht, 0.16);  // storm wind: more ghost hats
      } else {
        const hv = hit(hc) * L.h * (g.hv || 1);
        if (hv) { if (kit === 'brush') this.ride(ht, hv); else this.hat(ht, hv); }
      }
    }

    // ---------- voices ----------
    osc(type, f, t) {
      const o = this.ctx.createOscillator();
      o.type = type; o.frequency.setValueAtTime(f, t);
      this.wowG.connect(o.detune);
      return o;
    }
    done(oscs, nodes) {
      oscs.forEach((o) => { try { this.wowG.disconnect(o.detune); } catch (e) { /* already gone */ } o.disconnect(); });
      nodes.forEach((n) => n.disconnect());
    }
    src(t, dur) {
      const s = this.ctx.createBufferSource(); s.buffer = this.noise;
      s.start(t, Math.random() * 1.5, dur);
      return s;
    }

    ep(t, m, v, dur) {
      const c = this.ctx, f = mtof(m);
      const car = this.osc('sine', f, t), mod = this.osc('sine', f, t), tine = this.osc('sine', f * 4, t);
      const mg = c.createGain();
      mg.gain.setValueAtTime(f * 1.4 * v, t); mg.gain.setTargetAtTime(f * 0.2, t, 0.3);
      mod.connect(mg); mg.connect(car.frequency);
      const g = c.createGain();
      g.gain.setValueAtTime(0.0001, t);
      g.gain.linearRampToValueAtTime(0.07 * v, t + 0.006);
      g.gain.setTargetAtTime(0.022 * v, t + 0.01, 0.9);
      g.gain.setTargetAtTime(0.0001, t + dur, REL.ep);
      const tg = c.createGain();
      tg.gain.setValueAtTime(0.0001, t); tg.gain.linearRampToValueAtTime(0.012 * v, t + 0.004); tg.gain.setTargetAtTime(0, t + 0.006, 0.07);
      const pan = c.createStereoPanner(); pan.pan.value = (m - 66) / 30;
      car.connect(g); tine.connect(tg); g.connect(pan); tg.connect(pan); pan.connect(this.epBus);
      const end = t + dur + 1;
      [car, mod, tine].forEach((o) => { o.start(t); o.stop(end); });
      car.onended = () => this.done([car, mod, tine], [mg, g, tg, pan]);
    }

    pad(t, notes, dur, cut, lift = 1) {
      const c = this.ctx;
      const minor = this.chord && H.MINOR_T.has(this.chord.type);
      // Minor chords beat less with narrower detuning; the pad sits a little lower under the keys.
      const cents = minor ? 4 : 8;
      if (minor) lift *= 0.85;
      const release = this.cadence ? REL.pad * 0.6 : REL.pad;
      const lp = c.createBiquadFilter(); lp.type = 'lowpass'; lp.Q.value = 0.6;
      lp.frequency.setValueAtTime(cut * 0.7, t); lp.frequency.linearRampToValueAtTime(cut * 1.25, t + dur);
      const g = c.createGain();
      g.gain.setValueAtTime(0.0001, t); g.gain.linearRampToValueAtTime(1, t + Math.min(REL.padIn, dur * 0.4));
      g.gain.setValueAtTime(1, t + dur - REL.padLead); g.gain.linearRampToValueAtTime(0.0001, t + dur + release);
      lp.connect(g); g.connect(this.padBus);
      const oscs = [], gs = [];
      notes.forEach((m) => {
        [-cents, cents].forEach((cents) => {
          const o = this.osc('sawtooth', mtof(m), t); o.detune.setValueAtTime(cents, t);
          const og = c.createGain(); og.gain.value = 0.011 * lift;
          o.connect(og); og.connect(lp); o.start(t); o.stop(t + dur + release + 0.1);
          oscs.push(o); gs.push(og);
        });
      });
      oscs[0].onended = () => this.done(oscs, gs.concat([lp, g]));
    }

    // Solar shimmer: one to three very quiet sine tones high above the chord, slow in and slow out,
    // mostly reverb. amt 0..1 follows the solar wind speed: more voices and a little more level when it's fast.
    solarShimmer(t, pcs, dur, amt) {
      const c = this.ctx, cand = [];
      for (let m = 84; m <= 96; m++) if (pcs.includes(m % 12)) cand.push(m);
      if (!cand.length) return;
      const n = amt > 0.66 ? 3 : amt > 0.33 ? 2 : 1, g = c.createGain(), pan = c.createStereoPanner();
      g.gain.setValueAtTime(0.0001, t); g.gain.linearRampToValueAtTime(0.0035 + 0.006 * amt, t + Math.min(3, dur * 0.5));
      g.gain.setValueAtTime(0.0035 + 0.006 * amt, t + dur - 0.05); g.gain.linearRampToValueAtTime(0.0001, t + dur + REL.shimmer);
      pan.pan.value = (Math.random() - 0.5) * 1.2;
      g.connect(pan); pan.connect(this.fxBus);
      const oscs = [];
      for (let k = 0; k < n; k++) {
        const o = this.osc('sine', mtof(cand[(k * 2 + Math.floor(Math.random() * cand.length)) % cand.length]), t);
        o.detune.setValueAtTime((k - 1) * 4, t); o.connect(g); o.start(t); o.stop(t + dur + REL.shimmer + 0.1); oscs.push(o);
      }
      oscs[0].onended = () => this.done(oscs, [g, pan]);
    }

    // Aurora pad (Kp 5 and up only): root and fifth an octave up, soft detuned triangles through a
    // band-pass that slowly opens and closes across the chord, like a curtain of light. lvl 0..1.
    auroraPad(t, rootPc, dur, lvl) {
      const c = this.ctx, bp = c.createBiquadFilter(), g = c.createGain();
      bp.type = 'bandpass'; bp.Q.value = 1.2;
      bp.frequency.setValueAtTime(500, t); bp.frequency.linearRampToValueAtTime(1900, t + dur * 0.55); bp.frequency.linearRampToValueAtTime(700, t + dur + 2.5);
      g.gain.setValueAtTime(0.0001, t); g.gain.linearRampToValueAtTime(lvl, t + Math.min(3, dur * 0.6));
      g.gain.setValueAtTime(lvl, t + dur - 0.05); g.gain.linearRampToValueAtTime(0.0001, t + dur + REL.aurora);
      bp.connect(g); g.connect(this.padBus);
      const base = 60 + rootPc, oscs = [], gs = [];
      [base, base + 7, base + 12].forEach((m, i) => {
        const o = this.osc('triangle', mtof(m), t); o.detune.setValueAtTime(i % 2 ? 6 : -6, t);
        const og = c.createGain(); og.gain.value = 0.035;
        o.connect(og); og.connect(bp); o.start(t); o.stop(t + dur + REL.aurora + 0.1); oscs.push(o); gs.push(og);
      });
      oscs[0].onended = () => this.done(oscs, gs.concat([bp, g]));
    }

    // The bass voice. The song picks its sound: sub (round triangle and sine, the old bass), upright (plucked:
    // a quick filter sweep and a shorter body) or synth (a warm saw through a resonant filter that closes).
    // ghost: a soft, muted, very short note. slide: start this many semitones below and glide up (about 70 ms).
    bass(t, m, dur, v, ghost = false, slide = 0) {
      if (this.sec && this.sec.mood === 'dark') slide = 0;
      const c = this.ctx, f = mtof(m), bp = (this.sec && this.sec.bassP) || { tone: 'sub', bright: 1 };
      const tone = bp.tone, br = bp.bright;
      const a = this.osc(tone === 'synth' ? 'square' : 'triangle', f, t), b = this.osc('sine', f, t);
      if (slide) [a, b].forEach((o) => { o.frequency.setValueAtTime(f * Math.pow(2, slide / 12), t); o.frequency.exponentialRampToValueAtTime(f, t + 0.07); });
      const lp = c.createBiquadFilter(); lp.type = 'lowpass';
      const g = c.createGain();
      const lvl = ghost ? 0.5 : 1;
      if (tone === 'upright') {
        lp.Q.value = 0.8; lp.frequency.setValueAtTime(700 * br, t); lp.frequency.setTargetAtTime(240 * br, t, 0.05);
        g.gain.setValueAtTime(0.0001, t); g.gain.linearRampToValueAtTime(0.24 * v * lvl, t + 0.008);
        g.gain.setTargetAtTime(0.1 * v * lvl, t + 0.02, 0.25); g.gain.setTargetAtTime(0.0001, t + dur, 0.06);
      } else if (tone === 'synth') {
        lp.Q.value = 2.5; lp.frequency.setValueAtTime(150 * br, t); lp.frequency.linearRampToValueAtTime(320 * br * (ghost ? 0.6 : 1), t + 0.012); lp.frequency.setTargetAtTime(160 * br, t + 0.015, 0.09);
        g.gain.setValueAtTime(0.0001, t); g.gain.linearRampToValueAtTime(0.1 * v * lvl, t + 0.01);
        g.gain.setTargetAtTime(0.07 * v * lvl, t + 0.02, 0.4); g.gain.setTargetAtTime(0.0001, t + dur, 0.05);
      } else {
        lp.frequency.value = (ghost ? 220 : 340) * br;
        g.gain.setValueAtTime(0.0001, t); g.gain.linearRampToValueAtTime(0.2 * v * lvl, t + 0.015);
        g.gain.setTargetAtTime(0.12 * v * lvl, t + 0.02, 0.45); g.gain.setTargetAtTime(0.0001, t + dur, 0.08);
      }
      a.connect(lp); b.connect(lp); lp.connect(g); g.connect(this.bassBus);
      [a, b].forEach((o) => { o.start(t); o.stop(t + dur + 0.6); });
      a.onended = () => this.done([a, b], [lp, g]);
    }

    // A sustained, soft root for the final chord. The track's fade takes it down with everything else.
    finalBass(t, m, dur) {
      const c = this.ctx, f = mtof(m);
      const a = this.osc('sine', f, t), b = this.osc('triangle', f, t);
      const lp = c.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 300;
      const g = c.createGain(), bg = c.createGain(); bg.gain.value = 0.3;
      g.gain.setValueAtTime(0.0001, t);
      g.gain.linearRampToValueAtTime(0.065, t + 0.25);
      g.gain.setValueAtTime(0.065, t + Math.max(0.25, dur - 0.3));
      g.gain.linearRampToValueAtTime(0.0001, t + dur);
      a.connect(lp); b.connect(bg); bg.connect(lp); lp.connect(g); g.connect(this.bassBus);
      [a, b].forEach((o) => { o.start(t); o.stop(t + dur + 0.1); });
      a.onended = () => this.done([a, b], [lp, g, bg]);
    }

    // Play a melody note and decide how much of it goes into the echo, looking at the chords under its repeats.
    playLead(t, m, dur, v, timbre) {
      let amount = 1;
      const steps = (this.delaySec || 0.5625) / this.dur16;
      for (let k = 1; k <= 2; k++) {
        for (const off of [k * steps, k * steps + Math.min(dur / this.dur16, steps) * 0.5]) {
          const ch = this.chordAhead(off);
          if (!ch) { amount = Math.min(amount, 0.3); continue; }
          if (clashes(m, ch)) amount = Math.min(amount, 0.15);
          else if (!ch.pcs.includes(mod12(m))) amount = Math.min(amount, 0.5);
        }
      }
      this.echoAmount = amount;
      try { this.lead(t, m, dur, v, timbre); } finally { this.echoAmount = null; }
      this.lastLead = { m, tension: !stableTones(this.chord).includes(mod12(m)) };
    }

    echoSend(node, base) {
      const amount = this.echoAmount == null ? 1 : this.echoAmount;
      const e = this.ctx.createGain(); e.gain.value = base * amount;
      node.connect(e); e.connect(this.delay);
      return e;
    }

    lead(t, m, dur, v, timbre) {
      const c = this.ctx, f = mtof(m);
      const g = c.createGain();
      const pan = c.createStereoPanner(); pan.pan.value = (Math.random() - 0.5) * 0.6;
      g.connect(pan); pan.connect(this.melBus);
      if (timbre === 'piano') { g.disconnect(); pan.disconnect(); this.piano(t, m, v * 1.1, dur); return; }
      if (timbre === 'synth') { g.disconnect(); pan.disconnect(); this.synth(t, m, dur, v, false); return; }
      if (timbre === 'vapor') { g.disconnect(); pan.disconnect(); this.vlead(t, m, dur, v); return; }
      let oscs, nodes;
      if (timbre === 'pluck') {
        const a = this.osc('triangle', f, t), b = this.osc('sine', f * 2, t);
        const bg = c.createGain(); bg.gain.value = 0.3; b.connect(bg); bg.connect(g); a.connect(g);
        g.gain.setValueAtTime(0.0001, t); g.gain.linearRampToValueAtTime(0.06 * v, t + 0.004);
        g.gain.setTargetAtTime(0.0001, t + 0.01, 0.22);
        oscs = [a, b]; nodes = [bg, g, pan];
      } else if (timbre === 'vibes') {
        const a = this.osc('sine', f, t), b = this.osc('sine', f * 4, t);
        const bg = c.createGain(); bg.gain.setValueAtTime(0.25, t); bg.gain.setTargetAtTime(0, t, 0.12);
        b.connect(bg); bg.connect(g); a.connect(g);
        g.gain.setValueAtTime(0.0001, t); g.gain.linearRampToValueAtTime(0.05 * v, t + 0.004);
        g.gain.setTargetAtTime(0.0001, t + 0.01, 0.9);
        g.gain.setTargetAtTime(0.0001, t + dur, 0.18); // damped when its time is up, so it never rings into the next chord
        oscs = [a, b]; nodes = [bg, g, pan];
      } else {
        const a = this.osc('sine', f, t), b = this.osc('triangle', f, t);
        const bg = c.createGain(); bg.gain.value = 0.22; b.connect(bg); bg.connect(g); a.connect(g);
        const vib = c.createOscillator(); vib.frequency.value = 4.8;
        const vg = c.createGain(); vg.gain.setValueAtTime(0, t); vg.gain.linearRampToValueAtTime(f * 0.006, t + 0.4);
        vib.connect(vg); vg.connect(a.frequency); vg.connect(b.frequency); vib.start(t); vib.stop(t + dur + 1);
        g.gain.setValueAtTime(0.0001, t); g.gain.linearRampToValueAtTime(0.045 * v, t + 0.06);
        g.gain.setTargetAtTime(0.0001, t + dur, 0.18);
        oscs = [a, b]; nodes = [bg, vg, vib, g, pan];
      }
      nodes.push(this.echoSend(pan, 0.32));
      oscs.forEach((o) => { o.start(t); o.stop(t + dur + 3); });
      oscs[0].onended = () => this.done(oscs, nodes);
    }

    // Piano: a few decaying partials with a soft hammer. Higher notes die away faster.
    piano(t, m, v, dur) {
      const c = this.ctx, f = mtof(m), k = clamp(1.4 - (m - 60) / 40, 0.6, 1.6);
      const g = c.createGain(); const pan = c.createStereoPanner(); pan.pan.value = (m - 64) / 34;
      g.gain.setValueAtTime(0.0001, t); g.gain.linearRampToValueAtTime(0.05 * v, t + 0.005);
      g.gain.setTargetAtTime(0.0001, t + Math.max(dur, 0.25), REL.piano);
      g.connect(pan); pan.connect(this.pianoBus);
      const oscs = [], gs = [];
      [[1, 1, 2.2], [2, 0.45, 1.1], [3, 0.2, 0.6], [4.01, 0.1, 0.35]].forEach(([mul, amp, dec]) => {
        const o = this.osc('sine', f * mul, t), og = c.createGain();
        og.gain.setValueAtTime(amp, t); og.gain.setTargetAtTime(0.0001, t + 0.01, dec * k * 0.5);
        o.connect(og); og.connect(g); o.start(t); o.stop(t + dur + 2.2); oscs.push(o); gs.push(og);
      });
      oscs[0].onended = () => this.done(oscs, gs.concat([g, pan]));
    }
    // Synthwave voice: two detuned saws through a lowpass. arp=true gives a short pluck.
    synth(t, m, dur, v, arp) {
      const c = this.ctx, f = mtof(m);
      const a = this.osc('sawtooth', f, t), b = this.osc('sawtooth', f, t); b.detune.setValueAtTime(9, t);
      const lp = c.createBiquadFilter(); lp.type = 'lowpass'; lp.Q.value = 3;
      lp.frequency.setValueAtTime(arp ? 2600 : 1800, t); lp.frequency.setTargetAtTime(arp ? 700 : 1200, t, arp ? 0.08 : 0.5);
      const g = c.createGain(); const pan = c.createStereoPanner(); pan.pan.value = arp ? ((m % 5) - 2) * 0.18 : 0;
      g.gain.setValueAtTime(0.0001, t); g.gain.linearRampToValueAtTime((arp ? 0.018 : 0.026) * v, t + (arp ? 0.004 : 0.08));
      g.gain.setTargetAtTime(0.0001, t + dur, arp ? 0.05 : 0.25);
      a.connect(lp); b.connect(lp); lp.connect(g); g.connect(pan);
      let echo = null;
      if (arp) pan.connect(this.synthBus);
      else {
        // The synth lead sends its own echo; the arpeggio keeps the shared send.
        pan.connect(this.synthDry());
        echo = this.echoSend(pan, 0.2 * 0.8);
        pan.connect(this.synthVerb);
      }
      [a, b].forEach((o) => { o.start(t); o.stop(t + dur + 1.5); });
      a.onended = () => this.done([a, b], [lp, g, pan].concat(echo ? [echo] : []));
    }
    // Synth lead output: the same dry level and reverb as synthBus, without that bus's shared echo.
    synthDry() {
      if (!this._synthDry) {
        const c = this.ctx;
        this._synthDry = c.createGain(); this._synthDry.gain.value = 0.8;
        this._synthDry.connect(this.bus);
        this.synthVerb = c.createGain(); this.synthVerb.gain.value = 0.8 * 0.35;
        this.synthVerb.connect(this.verbIn);
      }
      return this._synthDry;
    }
    // Vaporwave electric piano: the FM electric piano doubled 12 cents apart, wobbling with the tape LFO,
    // a softer attack and a longer ring, into the chorus and the mall reverb.
    vep(t, m, v, dur) {
      const c = this.ctx, f = mtof(m), oscs = [], nodes = [];
      const g = c.createGain();
      g.gain.setValueAtTime(0.0001, t);
      g.gain.linearRampToValueAtTime(0.05 * v, t + 0.02);
      g.gain.setTargetAtTime(0.02 * v, t + 0.03, 1.4);
      g.gain.setTargetAtTime(0.0001, t + dur, REL.vep);
      const pan = c.createStereoPanner(); pan.pan.value = (m - 66) / 40;
      g.connect(pan); pan.connect(this.vaporBus);
      const minor = (this.sec && this.sec.mood === 'dark') || (this.chord && H.MINOR_T.has(this.chord.type));
      const spread = minor ? 7 : 12;
      [-spread, spread].forEach((cents) => {
        const car = this.osc('sine', f, t), mod = this.osc('sine', f, t);
        car.detune.setValueAtTime(cents, t); this.vaporWob.connect(car.detune);
        const mg = c.createGain(); mg.gain.setValueAtTime(f * 0.9 * v, t); mg.gain.setTargetAtTime(f * 0.12, t, 0.4);
        mod.connect(mg); mg.connect(car.frequency); car.connect(g);
        oscs.push(car, mod); nodes.push(mg);
      });
      const end = t + dur + 3;
      oscs.forEach((o) => { o.start(t); o.stop(end); });
      oscs[0].onended = () => {
        oscs.forEach((o, i) => { if (i % 2 === 0) { try { this.vaporWob.disconnect(o.detune); } catch (e) { /* gone */ } } });
        this.done(oscs, nodes.concat([g, pan]));
      };
    }
    // Vaporwave lead: a soft, breathy triangle-and-sine voice that scoops up into each note and wobbles
    // with the tape, like a slowed-down sax on a mall PA.
    vlead(t, m, dur, v) {
      const c = this.ctx, f = mtof(m);
      const a = this.osc('triangle', f, t), b = this.osc('sine', f * 2, t);
      [a, b].forEach((o) => { o.detune.setValueAtTime(-45, t); o.detune.linearRampToValueAtTime(0, t + 0.12); this.vaporWob.connect(o.detune); });
      const bg = c.createGain(); bg.gain.value = 0.18; b.connect(bg);
      const lp = c.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 1700; lp.Q.value = 0.5;
      const g = c.createGain();
      g.gain.setValueAtTime(0.0001, t); g.gain.linearRampToValueAtTime(0.04 * v, t + 0.09);
      g.gain.setTargetAtTime(0.0001, t + dur, 0.3);
      const pan = c.createStereoPanner(); pan.pan.value = (Math.random() - 0.5) * 0.4;
      a.connect(lp); bg.connect(lp); lp.connect(g); g.connect(pan);       pan.connect(this.vaporBus); const echo = this.echoSend(pan, 1);
      [a, b].forEach((o) => { o.start(t); o.stop(t + dur + 2); });
      a.onended = () => { [a, b].forEach((o) => { try { this.vaporWob.disconnect(o.detune); } catch (e) { /* gone */ } }); this.done([a, b], [bg, lp, g, pan, echo]); };
    }
    // Gated snare: a burst of filtered noise that rings flat for a moment then cuts off, sent hard into
    // the mall reverb. Kept soft so it reads as a thud in a big room, not a crack.
    gsnare(t, v) {
      const c = this.ctx, n = this.src(t, 0.32), bp = c.createBiquadFilter(), lp = c.createBiquadFilter(), g = c.createGain();
      bp.type = 'bandpass'; bp.frequency.value = 1500; bp.Q.value = 0.6;
      lp.type = 'lowpass'; lp.frequency.value = 3200;
      g.gain.setValueAtTime(0.0001, t); g.gain.linearRampToValueAtTime(0.075 * v, t + 0.01);
      g.gain.linearRampToValueAtTime(0.05 * v, t + 0.2); g.gain.linearRampToValueAtTime(0.0001, t + 0.26);
      n.connect(bp); bp.connect(lp); lp.connect(g); g.connect(this.drumBus);
      const s = c.createGain(); s.gain.value = 0.6; g.connect(s); s.connect(this.mallIn || this.verbIn);
      n.onended = () => { n.disconnect(); bp.disconnect(); lp.disconnect(); g.disconnect(); s.disconnect(); };
    }
    brush(t, v) {
      const c = this.ctx, n = this.src(t, 0.35), bp = c.createBiquadFilter(), g = c.createGain();
      bp.type = 'bandpass'; bp.frequency.value = 3200; bp.Q.value = 0.5;
      g.gain.setValueAtTime(0.0001, t); g.gain.linearRampToValueAtTime(0.05 * v, t + 0.04);
      g.gain.exponentialRampToValueAtTime(0.0001, t + 0.3);
      n.connect(bp); bp.connect(g); g.connect(this.drumBus);
      n.onended = () => { n.disconnect(); bp.disconnect(); g.disconnect(); };
    }
    ride(t, v) {
      const c = this.ctx, n = this.src(t, 0.4), hp = c.createBiquadFilter(), g = c.createGain();
      hp.type = 'bandpass'; hp.frequency.value = 6500; hp.Q.value = 1.2;
      g.gain.setValueAtTime(0.03 * v, t); g.gain.exponentialRampToValueAtTime(0.0001, t + 0.35);
      n.connect(hp); hp.connect(g); g.connect(this.drumBus);
      n.onended = () => { n.disconnect(); hp.disconnect(); g.disconnect(); };
    }

    kick(t, v) {
      const c = this.ctx, o = c.createOscillator(), g = c.createGain();
      o.frequency.setValueAtTime(115, t); o.frequency.exponentialRampToValueAtTime(42, t + 0.14);
      g.gain.setValueAtTime(0.0001, t); g.gain.linearRampToValueAtTime(0.42 * v, t + 0.004);
      g.gain.exponentialRampToValueAtTime(0.0001, t + 0.45);
      o.connect(g); g.connect(this.drumBus); o.start(t); o.stop(t + 0.5);
      o.onended = () => { o.disconnect(); g.disconnect(); };
    }
    snare(t, v, big) {
      const c = this.ctx, n = this.src(t, 0.3), bp = c.createBiquadFilter(), g = c.createGain();
      if (big) { const s = c.createGain(); s.gain.value = 0.9; g.connect(s); s.connect(this.verbIn); setTimeout(() => s.disconnect(), 2000 + (t - c.currentTime) * 1000); }
      bp.type = 'bandpass'; bp.frequency.value = 2100; bp.Q.value = 0.7;
      g.gain.setValueAtTime(0.0001, t); g.gain.linearRampToValueAtTime(0.11 * v, t + 0.008);
      g.gain.exponentialRampToValueAtTime(0.0001, t + 0.26);
      n.connect(bp); bp.connect(g); g.connect(this.drumBus);
      n.onended = () => { n.disconnect(); bp.disconnect(); g.disconnect(); };
    }
    hat(t, v) {
      const c = this.ctx, n = this.src(t, 0.08), hp = c.createBiquadFilter(), g = c.createGain();
      hp.type = 'highpass'; hp.frequency.value = 7200;
      g.gain.setValueAtTime(0.045 * v, t); g.gain.exponentialRampToValueAtTime(0.0001, t + 0.05);
      n.connect(hp); hp.connect(g); g.connect(this.drumBus);
      n.onended = () => { n.disconnect(); hp.disconnect(); g.disconnect(); };
    }
    crackle(t, loud = 1) {
      const c = this.ctx, n = this.src(t, 0.004), hp = c.createBiquadFilter(), g = c.createGain();
      hp.type = 'highpass'; hp.frequency.value = 1800; g.gain.value = (0.02 + Math.random() * 0.05) * loud;
      n.connect(hp); hp.connect(g); g.connect(this.crackleBus);
      n.onended = () => { n.disconnect(); hp.disconnect(); g.disconnect(); };
    }

    // A quiet bell for each replayed earthquake, pitched to the current chord.
    bell(mag) {
      if (!this.started || !this.chord) return;
      const c = this.ctx, t = c.currentTime + 0.05;
      const cand = [];
      for (let m = 79; m <= 91; m++) if (this.chord.pcs.includes(m % 12)) cand.push(m);
      const f = mtof(cand[Math.floor(Math.random() * cand.length)]);
      const car = this.osc('sine', f, t), mod = this.osc('sine', f * 3.5, t);
      const mg = c.createGain(); mg.gain.setValueAtTime(f * 1.2, t); mg.gain.setTargetAtTime(f * 0.05, t, 0.6);
      mod.connect(mg); mg.connect(car.frequency);
      const g = c.createGain();
      g.gain.setValueAtTime(0.0001, t); g.gain.linearRampToValueAtTime(clamp(0.02 + mag * 0.01, 0.02, 0.07), t + 0.004);
      g.gain.setTargetAtTime(0.0001, t + 0.01, 2.2);
      const pan = c.createStereoPanner(); pan.pan.value = (Math.random() - 0.5) * 1.2;
      car.connect(g); g.connect(pan); pan.connect(this.fxBus);
      [car, mod].forEach((o) => { o.start(t); o.stop(t + 10); });
      car.onended = () => this.done([car, mod], [mg, g, pan]);
    }

    // Distant thunder after a lightning flash (the page calls it for a real strike near the song's
    // city, or when that city reports a thunderstorm): low filtered noise, kept under the music, shaped
    // like real thunder. A quick onset, then
    // two to four rolling swells that each come back a little softer, then a long tail that dies away
    // to nothing while the tone darkens. k (0 to 1) is how close: nearer strikes start sharper and
    // brighter and are a little louder; farther ones swell in gently and roll on longer.
    thunder(k = 1) {
      if (!this.started) return;
      k = Math.min(1, Math.max(0.2, k || 1));
      const c = this.ctx, t = c.currentTime + 0.05, dur = 7 + (1 - k) * 5;
      // Its own looping noise source: the shared noise buffer is shorter than a rumble, and a one-shot
      // source would stop dead when the buffer ran out (that was cutting the old rumble short).
      const n = c.createBufferSource(); n.buffer = this.noise; n.loop = true;
      n.start(t, Math.random() * 1.5); n.stop(t + dur + 0.2);
      const lp = c.createBiquadFilter(), lp2 = c.createBiquadFilter(), g = c.createGain();
      lp.type = 'lowpass'; lp.frequency.setValueAtTime(THUNDER_LP * (0.55 + 0.35 * k), t); lp.frequency.exponentialRampToValueAtTime(55, t + dur);
      lp2.type = 'lowpass'; lp2.frequency.value = THUNDER_LP * 0.7;
      // The envelope, drawn as a curve: rolls are soft bumps at random times, each weaker than the last,
      // under an overall decay, then a cosine fade so it reaches silence smoothly before the noise ends.
      const N = 240, env = new Float32Array(N), att = 0.14 + (1 - k) * 0.4;  // no hard onset: a fast attack on filtered noise reads as a crackle
      const rolls = 2 + Math.floor(Math.random() * 3), bumps = [];
      let at = att;
      for (let i = 0; i < rolls; i++) { bumps.push([at, Math.pow(0.68, i) * (0.75 + Math.random() * 0.3), 0.35 + Math.random() * 0.5]); at += 0.6 + Math.random() * 1.3; }
      for (let i = 0; i < N; i++) {
        const x = (i / (N - 1)) * dur;
        let v = 0;
        for (const [bt, amp, w] of bumps) v = Math.max(v, amp * Math.exp(-Math.pow((x - bt) / w, 2)) + (x > bt ? amp * 0.55 * Math.exp(-(x - bt) / (1.4 + (1 - k) * 1.2)) : 0));
        const onset = Math.min(1, x / att), fadeFrom = dur * 0.55, fade = x < fadeFrom ? 1 : 0.5 + 0.5 * Math.cos(Math.PI * (x - fadeFrom) / (dur - fadeFrom));
        env[i] = Math.max(0, THUNDER_LEVEL * k * v * onset * fade);
      }
      let pk = 0; for (let i = 0; i < N; i++) pk = Math.max(pk, env[i]);
      if (pk > 0) for (let i = 0; i < N; i++) env[i] *= THUNDER_LEVEL * k / pk;  // the loudest swell sits at the set level
      env[0] = 0; env[N - 1] = 0;
      g.gain.setValueAtTime(0, t);
      g.gain.setValueCurveAtTime(env, t + 0.001, dur);
      n.connect(lp); lp.connect(lp2); lp2.connect(g); g.connect(this.comp);
      n.onended = () => { n.disconnect(); lp.disconnect(); lp2.disconnect(); g.disconnect(); };
    }

    // Snow: now and then a few quiet, high glints from the current chord, like light on falling snow.
    shimmer() {
      if (!this.started || !this.chord) return;
      const c = this.ctx, t0 = c.currentTime + 0.05;
      const cand = [];
      for (let m = 84; m <= 98; m++) if (this.chord.pcs.includes(m % 12)) cand.push(m);
      const n = 3 + Math.floor(Math.random() * 3), pan = c.createStereoPanner(), g = c.createGain();
      pan.pan.value = (Math.random() - 0.5) * 1.4; g.gain.value = 1;
      g.connect(pan); pan.connect(this.fxBus);
      const oscs = [], gains = [];
      for (let k = 0; k < n; k++) {
        const t = t0 + k * (0.09 + Math.random() * 0.06), o = this.osc('sine', mtof(cand[Math.floor(Math.random() * cand.length)]), t), e = c.createGain();
        e.gain.setValueAtTime(0.0001, t); e.gain.linearRampToValueAtTime(0.008 + Math.random() * 0.006, t + 0.006);
        e.gain.setTargetAtTime(0.0001, t + 0.01, 0.5);
        o.connect(e); e.connect(g); o.start(t); o.stop(t + 3); oscs.push(o); gains.push(e);
      }
      oscs[oscs.length - 1].onended = () => this.done(oscs, gains.concat([g, pan]));
    }
    snowTick() {
      clearTimeout(this.snowTimer);
      if (!this.params || !this.params.snow) return;
      this.shimmer();
      this.snowTimer = setTimeout(() => this.snowTick(), 3500 + Math.random() * 5000);
    }

    // Channel-change static: a short filtered noise sweep and a dip in the music's tone.
    staticBurst(dur) {
      if (!this.started) return;
      const c = this.ctx, t = c.currentTime;
      const n = this.src(t, dur + 0.1), bp = c.createBiquadFilter(), g = c.createGain();
      bp.type = 'bandpass'; bp.Q.value = 0.4;
      bp.frequency.setValueAtTime(3400, t); bp.frequency.exponentialRampToValueAtTime(1200, t + dur);
      g.gain.setValueAtTime(0.0001, t); g.gain.linearRampToValueAtTime(0.05, t + 0.03);
      g.gain.setValueAtTime(0.05, t + dur * 0.7); g.gain.linearRampToValueAtTime(0.0001, t + dur);
      n.connect(bp); bp.connect(g); g.connect(this.comp);
      n.onended = () => { n.disconnect(); bp.disconnect(); g.disconnect(); };
      // Back to this song's own tone after the flip, synthwave's brighter and vaporwave's darker one included.
      const base = this.toneHz || (this.params ? this.params.toneHz : 3000);
      this.tone.frequency.cancelScheduledValues(t);
      this.tone.frequency.setTargetAtTime(650, t, 0.05);
      this.tone.frequency.setTargetAtTime(base, t + dur, 0.35);
    }
  }

  window.STMusic = { Engine, REL, BASSLINES, BASS_FILLS, PROGS: H.SEEDS, STYLES, STYLE_ORDER, METERS, METER_STYLES, GROOVES };
})();
