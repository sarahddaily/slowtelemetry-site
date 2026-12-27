/* Slow Telemetry: chord progressions written live by rules of harmony (Dec 14).
 *
 * Until now every song picked one of 19 hand-written progressions, so songs could feel alike.
 * This file composes a fresh progression for each song instead, from rules a jazz or lofi
 * player would recognise, so nothing comes out wonky:
 *
 *  - Functional harmony. Every chord has a job: tonic (home), predominant (leaving home) or
 *    dominant (pulling home). Chords move by a table of good next chords, built on that cycle.
 *  - Lofi and jazz vocabulary: 7ths, 9ths, 11ths and 13ths (rootless voicings), ii-V-I,
 *    backdoor (iv-bVII7-I) and tritone substitutes (bII7-I), borrowed chords from the parallel
 *    minor (iv, bVI, bVII, bIII, ii half-diminished), secondary dominants (V7/ii, V7/vi ...),
 *    deceptive cadences (V-vi, V-bVI), lydian colour (I-II, IVmaj7#11), dorian IV7 in minor.
 *  - Every dominant chord resolves: its root falls a fifth (or a half step for a tritone sub),
 *    or it is a named deceptive or backdoor move.
 *  - Loops end on a cadence back to their first chord, so every return home is prepared.
 *  - The loop fits the form: 4 or 8 bars, so it tiles the 8- and 16-bar sections. An 8-bar A is a
 *    period: bars 5-6 repeat bars 1-2 (where the hook plays), only the cadence differs.
 *  - Section joins are checked too: if A's last chord can't lead to B's first, a setup chord
 *    (a secondary dominant or a cadence chord) takes its last bar. The song ends on the tonic.
 *  - Smooth voice leading: each chord is voiced, from all its inversions, as close as possible
 *    to the one before (the loop as a circle, so the repeat is smooth too). No semitone rubs
 *    inside a voicing, no muddy low intervals, no voice leaping more than a fourth.
 *
 * The data leans on it between songs only: rain favours darker borrowed chords, a clear sky
 * lydian brightness, the wind sets the harmonic rhythm (how often the chords change), and each
 * style has its own vocabulary (jazz: ii-Vs and substitutions; synthwave: plain aeolian moves;
 * vaporwave: city-pop secondary dominants; sleep: two or three slow chords, no strong pulls).
 * It runs once per song and costs nothing noticeable. validate() is the same rules written
 * independently, used by tools/sim-harmony.mjs on thousands of songs.
 * Passing these simulations checks that the chord rules hold; it is not a listening test.
 */
(function (root) {
  'use strict';

  // Voicings: semitones above the chord root. Mostly rootless (the bass plays the root).
  const VOICING = {
    maj9: [4, 7, 11, 14],
    m9: [3, 7, 10, 14],
    m7: [3, 7, 10, 12],
    m11: [3, 10, 14, 17],
    '13': [4, 10, 14, 21],
    'maj7#11': [4, 7, 11, 18],
    '69': [4, 7, 9, 14],
    sus13: [5, 10, 14, 21],
    m7b5: [3, 6, 10, 14],
    '7b9': [4, 10, 13, 20],
    m6: [3, 7, 9, 14],
    add9: [4, 7, 12, 14],
    madd9: [3, 7, 12, 14],
    // Soft minor colours. m11q: the quartal "so what"
    // minor eleven (4th, b7, b3, 5th): every note a minor-pentatonic tone, no semitone or tritone anywhere,
    // the floaty lofi minor. sus9: a dominant with a 4th for its third and a plain 9th (no 13th), so a
    // minor song's V or secondary dominant leans home without the leading tone and the out-of-key notes.
    m11q: [5, 10, 15, 19],
    sus9: [5, 10, 14, 19],
    // Rooted minor chords: the upper voices state the root, third and fifth, even when the bass rests.
    m: [0, 7, 12, 15],
    m7r: [0, 7, 10, 15],
    m9r: [0, 3, 7, 14],
    // A suspended dominant without a ninth, for natural minor (G-C-F-D in C minor).
    sus7: [5, 7, 10, 12],
  };
  const ROOTED = new Set(['m', 'm7r', 'm9r']);
  // Chord types with a major third and a minor seventh (or the sus version): they pull, and must resolve.
  const DOM = new Set(['13', '7b9', 'sus13', 'sus9', 'sus7']);
  const MINOR_T = new Set(['m9', 'm7', 'm11', 'm7b5', 'm6', 'madd9', 'm11q', 'm', 'm7r', 'm9r']);
  // Each minor song keeps to one scale. Natural minor is the usual choice; Dorian is the brighter alternative.
  const MINOR_SCALES = { aeolian: [0, 2, 3, 5, 7, 8, 10], dorian: [0, 2, 3, 5, 7, 9, 10] };
  let minorScale = 'aeolian', sectionName = 'A', jazzSong = false;
  function fitsMinor(off, type, scale = minorScale) {
    if (!VOICING[type]) return false;
    const sc = MINOR_SCALES[scale] || MINOR_SCALES.aeolian;
    return [0].concat(VOICING[type]).every((v) => sc.includes((((off + v) % 12) + 12) % 12));
  }
  function chooseScale(o) {
    if (o.mood !== 'dark') return null;
    if (o.scale && MINOR_SCALES[o.scale]) return o.scale;
    const sky = o.sky == null ? 0.5 : o.sky;
    const p = o.rain ? 0.1 : sky > 0.8 ? 0.4 : 0.25;
    // Mix the draw: some seeded generators start small seeds with very small first values.
    let x = Math.floor(o.r() * 4294967296) >>> 0;
    x = Math.imul(x ^ (x >>> 16), 0x45d9f3b) >>> 0;
    x = Math.imul(x ^ (x >>> 16), 0x45d9f3b) >>> 0;
    x = (x ^ (x >>> 16)) >>> 0;
    return x / 4294967296 < p ? 'dorian' : 'aeolian';
  }

  // The 19 hand-written progressions from PR 4, kept as a fallback if the generator ever fails its own checks.
  const SEEDS = [
    { name: 'two-five home', mood: 'bright', bars: 1, ch: [[2, 'm9'], [7, '13'], [0, 'maj9'], [9, 'm9']] },
    { name: 'lydian drift', mood: 'bright', bars: 2, ch: [[0, 'maj9'], [5, 'maj7#11']] },
    { name: 'porch light', mood: 'bright', bars: 1, ch: [[5, 'maj9'], [4, 'm7'], [9, 'm9'], [0, '69']] },
    { name: 'borrowed seventh', mood: 'bright', bars: 2, ch: [[0, 'maj9'], [10, 'maj9'], [5, 'maj7#11'], [7, 'sus13']] },
    { name: 'undertow', mood: 'dark', bars: 2, ch: [[0, 'm9'], [5, 'm9']] },
    { name: 'night bus', mood: 'dark', bars: 1, ch: [[0, 'm9'], [8, 'maj7#11'], [5, 'm9'], [7, 'sus9']] },
    { name: 'low cloud', mood: 'dark', bars: 1, ch: [[0, 'm11'], [3, 'maj9'], [8, 'maj9'], [7, 'sus9']] },
    { name: 'long wave', mood: 'dark', bars: 2, ch: [[0, 'm9'], [8, 'maj9'], [3, 'maj9'], [10, 'sus13']] },
    { name: 'city lights', mood: 'bright', bars: 1, ch: [[5, 'maj9'], [7, '13'], [4, 'm7'], [9, 'm9']] },
    { name: 'sunday paper', mood: 'bright', bars: 1, ch: [[0, 'maj9'], [9, 'm9'], [2, 'm9'], [7, '13']] },
    { name: 'minor four', mood: 'bright', bars: 2, ch: [[5, 'maj9'], [5, 'm9'], [0, 'maj9'], [9, 'm9']] },
    { name: 'slow climb', mood: 'bright', bars: 1, ch: [[2, 'm9'], [4, 'm7'], [5, 'maj9'], [7, 'sus13']] },
    { name: 'tritone tuck', mood: 'bright', bars: 1, ch: [[2, 'm9'], [1, 'maj7#11'], [0, 'maj9'], [0, '69']] },
    { name: 'coastline', mood: 'bright', bars: 1, ch: [[0, 'maj9'], [4, 'm7'], [5, 'maj9'], [5, 'm9']] },
    { name: 'dorian porch', mood: 'dark', bars: 2, ch: [[0, 'm9'], [5, '13']] },
    { name: 'rain on glass', mood: 'dark', bars: 1, ch: [[0, 'm9'], [10, '13'], [8, 'maj7#11'], [7, 'sus13']] },
    { name: 'minor two-five', mood: 'dark', bars: 1, ch: [[2, 'm11'], [7, 'sus9'], [0, 'm9'], [0, 'm11']] },
    { name: 'tide pool', mood: 'dark', bars: 1, ch: [[0, 'm9'], [3, 'maj9'], [5, 'm9'], [10, 'sus13']] },
    { name: 'neon rain', mood: 'dark', bars: 1, ch: [[8, 'maj9'], [10, '13'], [0, 'm9'], [0, 'm11']] },
  ];

  // ---------- the vocabulary ----------
  // Each chord: off (semitones above the key), fn (T tonic, P predominant, D dominant), types (voicing
  // weights), tag (dia diatonic, bor borrowed, lyd lydian, dor dorian, sub tritone substitute), label.
  const MAJOR = {
    I: { off: 0, fn: 'T', types: { maj9: 3, '69': 2, 'maj7#11': 0.3 }, tag: 'dia', label: 'I' },
    iii: { off: 4, fn: 'T', types: { m7r: 2, m: 1 }, tag: 'dia', label: 'iii' },
    vi: { off: 9, fn: 'T', types: { m7r: 3, m9r: 2, m9: 0.5 }, tag: 'dia', label: 'vi' },
    ii: { off: 2, fn: 'P', types: { m7r: 3, m9r: 2, m9: 0.5 }, tag: 'dia', label: 'ii' },
    IV: { off: 5, fn: 'P', types: { maj9: 3, 'maj7#11': 1, '69': 1 }, tag: 'dia', label: 'IV' },
    V: { off: 7, fn: 'D', types: { '13': 3, sus13: 2 }, tag: 'dia', label: 'V7' },
    iv: { off: 5, fn: 'P', types: { m9r: 2, m7r: 2 }, tag: 'bor', label: 'iv' },
    bVI: { off: 8, fn: 'P', types: { 'maj7#11': 2, maj9: 1 }, tag: 'bor', label: '♭VI' },
    iio: { off: 2, fn: 'P', types: { m7b5: 1 }, tag: 'bor', label: 'iiø' },
    bVII: { off: 10, fn: 'D', types: { '13': 2, sus13: 1 }, tag: 'bor', label: '♭VII7' },
    bIII: { off: 3, fn: 'T', types: { maj9: 1 }, tag: 'bor', label: '♭III' },
    bII: { off: 1, fn: 'D', types: { 'maj7#11': 2, '13': 1 }, tag: 'sub', label: '♭II' },
    II: { off: 2, fn: 'T', types: { '69': 1 }, tag: 'lyd', label: 'II' },
  };
  // Minor is soft lofi minor: rooted triads, sevenths and added ninths at home, with quartal m11 and m9
  // as occasional colours. Each song uses either natural minor or Dorian throughout.
  const MINOR = {
    i: { off: 0, fn: 'T', types: { m9r: 3, m7r: 3, m: 1, m11q: 0.35, m9: 0.35 }, tag: 'dia', label: 'i' },
    bIII: { off: 3, fn: 'T', types: { maj9: 2, '69': 2, add9: 1 }, tag: 'dia', label: '♭III' },
    iv: { off: 5, fn: 'P', types: { m7r: 3, m9r: 2, m9: 0.5, m11q: 0.5 }, tag: 'dia', label: 'iv' },
    bVI: { off: 8, fn: 'P', types: { maj9: 3, '69': 2 }, tag: 'dia', label: '♭VI' },
    iio: { off: 2, fn: 'P', types: { m7b5: 1 }, tag: 'dia', label: 'iiø' },
    v: { off: 7, fn: 'D', types: { m7r: 2, m: 1, m11q: 0.5, m9: 0.5 }, tag: 'dia', label: 'v' },
    bVII: { off: 10, fn: 'D', types: { sus13: 2, '13': 0.5, maj9: 1, add9: 2 }, tag: 'dia', label: '♭VII' },
    V: { off: 7, fn: 'D', types: { sus7: 1, sus9: 1 }, tag: 'bor', label: 'V7sus' },
    IV: { off: 5, fn: 'P', types: { add9: 2, '69': 2, '13': 0.5 }, tag: 'dor', label: 'IV' },
    bII: { off: 1, fn: 'P', types: { 'maj7#11': 1 }, tag: 'sub', label: '♭II' },
  };
  // Good next chords, weighted: functional motion (T -> P -> D -> T), plagal returns, deceptive moves,
  // backdoor and borrowed colour. Secondary dominants and ii-V splits are added afterwards.
  const NEXT = {
    bright: {
      I: { iii: 1, vi: 3, ii: 2, IV: 3, iv: 0.5, bVI: 0.6, V: 1, II: 1, bIII: 0.4 },
      iii: { vi: 3, IV: 1.5, ii: 1 },
      vi: { ii: 3, IV: 2, iii: 0.6, V: 0.8, iv: 0.5 },
      ii: { V: 4, bII: 1.2, iii: 0.7 },
      IV: { V: 2, iii: 2, ii: 0.8, iv: 1.5, I: 1.5, bVII: 1, bVI: 0.4 },
      iv: { I: 3, IV: 1 },
      bVI: { bVII: 2.5, V: 1, I: 1, iv: 0.5 },
      iio: { V: 3, bII: 1 },
      V: { I: 5, vi: 1, bVI: 0.4 },
      bVII: { I: 4 },
      bII: { I: 4 },
      II: { I: 4 },
      bIII: { IV: 2, bVI: 1, ii: 0.5 },
    },
    dark: {
      i: { bIII: 2, iv: 3, IV: 2, bVI: 2.5, iio: 0.3, v: 1.4, bVII: 2, bII: 0.1, V: 0.4 },
      bIII: { bVI: 2, iv: 2, bVII: 1.5, iio: 0.6 },
      iv: { bVII: 2.5, V: 0.7, v: 1.6, i: 1.8, bVI: 0.6, iio: 0.2 },
      IV: { i: 4 },
      bVI: { bVII: 3, V: 0.7, iv: 1, bIII: 0.6, i: 1, bII: 0.1, iio: 0.15 },
      iio: { V: 4, bII: 0.3 },
      bII: { i: 3, V: 1 },
      V: { i: 5, bVI: 1 },
      v: { i: 3, bVI: 1.5, iv: 1 },
      bVII: { i: 3, bIII: 1.5, bVI: 1.5 },
    },
  };
  // Dorian has a major IV and no flat VI; its other chords stay within the same seven notes.
  const DORIAN_NEXT = {
    i: { bIII: 2.5, IV: 3, v: 1.4, bVII: 2, V: 0.6 },
    bIII: { IV: 2.5, bVII: 1.5, v: 1 },
    IV: { i: 4, bVII: 1.2, v: 0.6, bIII: 0.5 },
    v: { i: 3, bIII: 0.8 },
    bVII: { i: 3, bIII: 1.5 },
    V: { i: 5 },
  };
  function transitions(mood) { return mood === 'dark' && minorScale === 'dorian' ? DORIAN_NEXT : NEXT[mood]; }
  const TONIC = { bright: 'I', dark: 'i' };
  // Where a B section may start: away from home.
  const B_START = { bright: { IV: 3, vi: 2, ii: 1.5, iii: 1, bVI: 1, iv: 0.6 }, dark: { bVI: 3, iv: 2.5, bIII: 2, bVII: 0.8 } };

  // Each style's leaning, as multipliers on chords and moves. sec: secondary dominants, tt: tritone subs,
  // split: ii-V in one bar, period: an 8-bar A, rh: harmonic-rhythm leaning (slow, even, busy), types.
  const STYLE = {
    hiphop: { w: { iv: 1.2, bVI: 1.2, IV: 1.1 }, sec: 0.25, tt: 0.15, split: 0.25, rh: { slow: 1, even: 2, busy: 0.6 } },
    jazz: { w: { ii: 1.5, V: 1.4, iio: 1.5, bII: 1.4, vi: 1.2 }, sec: 0.5, tt: 0.4, split: 0.6, rh: { slow: 0.4, even: 1.6, busy: 1.6 } },
    chillhop: { w: { IV: 1.4, iii: 1.5, II: 1.3, vi: 1.2 }, sec: 0.3, tt: 0.15, split: 0.35, rh: { slow: 0.7, even: 2, busy: 1 } },
    synthwave: { w: { bVI: 1.7, bVII: 1.7, bIII: 1.5, IV: 1.2, V: 0.7, iio: 0, bII: 0, ii: 0.6, iii: 0.5 }, sec: 0, tt: 0, split: 0, rh: { slow: 1.6, even: 1.4, busy: 0.2 }, plain: true },
    vaporwave: { w: { IV: 1.6, iii: 1.3, bIII: 1.6, bVI: 1.4, ii: 1.2 }, sec: 0.55, tt: 0.15, split: 0.2, rh: { slow: 2, even: 1, busy: 0.2 } },
    ambient: { w: { V: 0.15, iio: 0, bII: 0.3, iii: 0.3, ii: 0.6, v: 1.5, II: 1.5 }, sec: 0, tt: 0, split: 0, rh: { slow: 1, even: 0, busy: 0 }, sleep: true },
    piano: { w: { iv: 1.5, bVI: 1.3, vi: 1.2 }, sec: 0.35, tt: 0.15, split: 0.3, rh: { slow: 0.8, even: 2, busy: 0.5 } },
  };

  // Harmonic rhythm: chord lengths in half-bars for a 4-bar phrase (8 halves). Ambient uses 8 bars.
  const RHYTHMS = {
    slow: [[4, 4]],
    even: [[2, 2, 2, 2], [4, 2, 2], [2, 2, 4]],
    busy: [[2, 2, 2, 1, 1], [4, 2, 1, 1], [2, 1, 1, 2, 2]],
    sleep: [[8, 8], [8, 4, 4], [4, 4, 4, 4]],
  };

  // ---------- small helpers ----------
  const wpick = (obj, r) => {
    let tot = 0; for (const k in obj) tot += Math.max(0, obj[k]);
    if (tot <= 0) return null;
    let u = r() * tot;
    for (const k in obj) { u -= Math.max(0, obj[k]); if (u <= 0) return k; }
    return Object.keys(obj).pop();
  };
  const mod12 = (x) => ((x % 12) + 12) % 12;
  const LABEL_OF_OFF = { bright: { 0: 'I', 2: 'ii', 4: 'iii', 5: 'IV', 7: 'V', 9: 'vi', 8: '♭VI', 3: '♭III' }, dark: { 0: 'i', 3: '♭III', 5: 'iv', 7: 'v', 8: '♭VI', 10: '♭VII', 2: 'iiø' } };

  // Weather leaning: rain and heavy skies pull toward darker borrowed chords; a clear sky toward lydian.
  function weatherWeights(o) {
    const w = {};
    const sky = o.sky == null ? 0.5 : o.sky;
    const grey = o.rain ? 1 : Math.max(0, (0.35 - sky) / 0.35);
    const clear = Math.max(0, (sky - 0.8) / 0.2);
    if (grey > 0) { for (const k of ['iv', 'bVI', 'bVII', 'iio', 'bII', 'bIII']) w[k] = 1 + 1.2 * grey; w.II = 1 - 0.8 * grey; }
    if (clear > 0) { w.II = (w.II || 1) * (1 + 2.5 * clear); w.IV = 1 + 0.4 * clear; for (const k of ['iv', 'bVI', 'iio']) w[k] = (w[k] || 1) * (1 - 0.5 * clear); }
    if (o.mood === 'bright' && grey > 0) w.iv = 1 - 0.5 * grey; // rain: fewer borrowed minor iv chords in major
    if (o.mood === 'dark' && clear > 0) { w.bIII = 1 + 1.2 * clear; w.bVI = 1 + 0.4 * clear; }
    return { w, grey, clear };
  }

  // ---------- generator ----------
  function chordOf(mood, id) { return (mood === 'bright' ? MAJOR : MINOR)[id]; }

  // Can chord a move to chord b? Table moves, plus: a secondary dominant (V7/x) must go to x; any chord that
  // isn't itself a pulling dominant may move to a secondary dominant or to a related ii (the "ii" of a ii-V).
  function canMove(mood, a, b) {
    if (a.sec) return b.off === mod12(a.off + 5) && !b.relii;
    if (a.relii) return (b.sec && b.off === mod12(a.off + 5)) || (b.id === 'V' && a.off === mod12(b.off + 7));
    if (b.sec || b.relii) return !pulls(mood, a) && !(mood === 'bright' && a.id === 'iv');
    const t = transitions(mood)[a.id];
    return !!(t && t[b.id]);
  }
  function pulls(mood, c) { return c.sec || c.relii || chordOf(mood, c.id) && chordOf(mood, c.id).fn === 'D'; }

  // One loop of len4 bars (4 or 8), starting on `first`, ending on a chord that leads back to it.
  function walk(mood, first, rhythm, r, W) {
    const N = rhythm.length;
    const T = transitions(mood);
    for (let attempt = 0; attempt < 40; attempt++) {
      const ids = [first];
      let ok = true;
      for (let i = 1; i < N; i++) {
        const prev = ids[i - 1];
        const opts = {};
        for (const k in T[prev]) {
          if (k === ids[i - 1]) continue;
          let w = T[prev][k] * (W[k] == null ? 1 : W[k]);
          if (i === N - 1 && !(T[k] && T[k][first])) w = 0; // the last chord must lead back to the first
          if (i < N - 1 && k === first && N > 2) w *= 0.25; // don't fall home too early
          if (ids.includes(k)) w *= 0.45; // prefer new colours inside one loop
          opts[k] = w;
        }
        const k = wpick(opts, r);
        if (!k) { ok = false; break; }
        ids.push(k);
      }
      if (!ok) continue;
      if (N === 1 || (T[ids[N - 1]] && T[ids[N - 1]][first])) return ids;
    }
    return null;
  }

  function typeFor(mood, id, next, r, S, Wx, styleName) {
    const c = chordOf(mood, id);
    const tw = Object.assign({}, c.types);
    // A dominant-sounding bVII only where it resolves (to i or bIII).
    if (mood === 'dark' && id === 'bVII') { if (next === 'bVI' || next === 'iv') { delete tw['13']; delete tw.sus13; } }
    if (mood === 'bright' && Wx.clear > 0 && (id === 'I' || id === 'IV')) tw['maj7#11'] = (tw['maj7#11'] || 0) + 3 * Wx.clear;
    if (Wx.grey > 0 && id === 'i') tw.m7r = (tw.m7r || 0) + 1.5 * Wx.grey; // rain: the darker, rounder rooted m7
    if (S.sleep && tw.sus13) { tw.sus13 *= 3; if (tw['13']) tw['13'] *= 0.3; if (tw['7b9']) tw['7b9'] = 0; }
    if (mood === 'dark') {
      // Keep extended colours for the B section; the A section stays close to home.
      if (sectionName === 'A' && (id === 'i' || id === 'iv' || id === 'v')) { delete tw.m11q; delete tw.m9; delete tw.m11; }
      else if (sectionName === 'B' && (id === 'i' || id === 'iv')) { tw.m11q = 1.5; tw.m9 = 1.5; }
      for (const k of Object.keys(tw)) if (!fitsMinor(c.off, k)) delete tw[k];
    } else if (jazzSong && ['ii', 'vi'].includes(id)) {
      tw.m9 = (tw.m9 || 0) + 2;
    } else if (jazzSong && id === 'iv') {
      tw.m9 = 1;
    }
    let t = wpick(tw, r);
    // Synthwave: plainer, triad-like add9 chords most of the time.
    if (S.plain && r() < 0.65) {
      if (t === 'maj9' || t === '69') t = 'add9';
      else if (t === 'm9' || t === 'm11' || t === 'm7r') {
        const ninthFits = mood === 'dark' ? fitsMinor(c.off, 'm9r') : [0, 2, 4, 5, 7, 9, 11].concat(id === 'iv' ? [3, 8] : []).includes(mod12(c.off + 2));
        if (ninthFits) t = 'm9r';
      }
    }
    return t;
  }

  // Build a full loop object from ids and a rhythm (half-bars per chord), then add colour: secondary
  // dominants, tritone subs and ii-V splits, each only where the rules still hold.
  function makeLoop(mood, ids, rhythm, r, S, Wx, meter) {
    const chords = ids.map((id, i) => ({ id, off: chordOf(mood, id).off, halves: rhythm[i], label: chordOf(mood, id).label }));
    const n = chords.length;
    // Tritone substitute: V7 -> I becomes bII7 -> I.
    for (let i = 0; i < n; i++) {
      const c = chords[i], nx = chords[(i + 1) % n];
      if (c.id === 'V' && nx.id === TONIC[mood] && mood !== 'dark' && r() < S.tt) Object.assign(c, { id: 'bII', off: 1, label: '♭II7', forceType: '13' });
    }
    // Secondary dominant: a chord (not the first, not after a pulling chord) becomes V7 of the next one.
    const SEC_TARGETS = mood === 'bright' ? ['ii', 'iii', 'IV', 'V', 'vi'] : ['iv', 'bVI', 'bIII'];
    for (let i = 1; i < n; i++) {
      const c = chords[i], nx = chords[(i + 1) % n], pv = chords[i - 1];
      if (!SEC_TARGETS.includes(nx.id) || pulls(mood, pv) || c.sec || (i + 1) % n === 0 && nx.id === TONIC[mood]) continue;
      if (chordOf(mood, c.id).fn === 'D') continue;
      if (mood === 'bright' && pv.id === 'iv') continue;
      if (r() < S.sec * (mood === 'dark' ? 0.25 : 0.6)) {
        const off = mod12(nx.off + 7);
        const minorTarget = ['ii', 'iii', 'vi', 'iv'].includes(nx.id);
        const secType = mood === 'dark' ? (fitsMinor(off, 'sus9') ? 'sus9' : 'sus7') : minorTarget && r() < 0.6 ? '7b9' : '13';
        if (mood !== 'dark' || fitsMinor(off, secType)) Object.assign(c, { id: 'sec', sec: true, off, label: `V7/${chordOf(mood, nx.id).label.replace(/7$/, '')}`, forceType: secType });
      }
    }
    // ii-V split: a one-bar dominant (or two-bar one) shares its time with its own ii. Not in 3/4 (no half bars).
    for (let i = 0; i < chords.length; i++) {
      const c = chords[i];
      const isDomV = c.id === 'V' || c.sec;
      if (!isDomV || chords.length >= 7) continue;
      const pv = chords[(i - 1 + chords.length) % chords.length];
      if (i === 0 || pulls(mood, pv) || (mood === 'bright' && pv.id === 'iv')) continue;
      const half = c.halves / 2;
      if (c.halves < 2 || (meter === '3/4' && half % 2)) continue;
      if (![0, 2, 3, 4, 5, 7, 8, 9, 10, 11].includes(mod12(c.off + 7))) continue; // its ii would sit outside the key
      if (r() >= S.split) continue;
      // In a minor song the ii of a ii-V is a plain dorian m7, not half-diminished (softer, Dec 18).
      const tgtMinor = mood !== 'dark' && (c.sec ? c.forceType === '7b9' : false);
      const iiOff = mod12(c.off + 7);
      const iiType = mood === 'dark' ? 'm7r' : tgtMinor ? 'm7b5' : jazzSong ? 'm9' : 'm7r';
      if (mood === 'dark' && !fitsMinor(iiOff, iiType)) continue;
      const ii = { id: 'relii', relii: true, off: iiOff, halves: half, label: c.sec ? `ii/${c.label.slice(3)}` : (tgtMinor ? 'iiø' : 'ii'), forceType: iiType };
      c.halves = half;
      chords.splice(i, 0, ii);
      i++;
    }
    for (let i = 0; i < chords.length; i++) {
      const c = chords[i], nx = chords[(i + 1) % chords.length];
      c.type = c.forceType || typeFor(mood, c.id, nx.id, r, S, Wx);
      delete c.forceType;
    }
    return { chords, halves: chords.reduce((a, c) => a + c.halves, 0) };
  }

  // One section's loop. A: starts at home. B: starts away. Returns { chords, halves }.
  function makeSectionLoop(o, which, r, S, Wx, rhName, needShort) {
    const mood = o.mood;
    const W = Object.assign({}, S.w);
    for (const k in Wx.w) W[k] = (W[k] == null ? 1 : W[k]) * Wx.w[k];
    if (mood === 'bright') W.II = (W.II == null ? 1 : W.II) * (Wx.clear > 0 ? 1 : 0.35);
    sectionName = which;
    if (mood === 'dark') {
      W.iio = 0; W.bII = 0;
      if (minorScale === 'aeolian') W.IV = 0;
      if (which === 'A') {
        // The A section stays with the core minor chords; other colours mostly wait for B.
        for (const k of ['v', 'V']) W[k] = (W[k] == null ? 1 : W[k]) * 0.5;
      }
    }
    let first = TONIC[mood];
    if (which === 'B') {
      const bs = {};
      const starts = mood === 'dark' && minorScale === 'dorian' ? { IV: 3, bIII: 2, bVII: 1 } : B_START[mood];
      for (const k in starts) bs[k] = starts[k] * (W[k] == null ? 1 : W[k]);
      first = wpick(bs, r) || first;
    }
    // Sleep: two to four slow chords over 8 bars (4 bars when a short A2 needs the hook chords again at bar 5).
    const pool = S.sleep ? (needShort && which === 'A' ? [[4, 4], [4, 2, 2]] : RHYTHMS.sleep) : RHYTHMS[rhName];
    let rhythm = pool[Math.floor(r() * pool.length)].slice();
    if (o.meter === '3/4' && rhythm.some((h) => h % 2)) rhythm = [2, 2, 2, 2];
    const sleepBars = S.sleep;
    // Most loops are 4 bars; an 8-bar loop is either a period (A) or one long phrase (B, or slow rhythms).
    const ids = walk(mood, first, rhythm, r, W);
    if (!ids) return null;
    let loop = makeLoop(mood, ids, rhythm, r, S, Wx, o.meter);
    if (sleepBars) return loop; // already 8 bars
    const long = r() < (rhName === 'slow' ? 0.75 : 0.45);
    if (!long) return loop;
    if (which === 'A') {
      // A period: the same opening, a new ending. Regenerate the chords that start in the second half
      // of the phrase so bars 5-6 repeat bars 1-2 (the hook bars) and the cadence changes.
      const keep = [];
      let h = 0;
      for (const c of loop.chords) { if (h >= 4) break; keep.push(c); h += c.halves; }
      const rest = 8 - h;
      if (rest <= 0) return { chords: loop.chords.concat(loop.chords.map((c) => Object.assign({}, c))), halves: 16 };
      for (let tries = 0; tries < 12; tries++) {
        const restRh = rest === 4 ? (r() < 0.5 ? [2, 2] : [4]) : rest === 2 ? [2] : [rest];
        if (o.meter === '3/4' && restRh.some((x) => x % 2)) continue;
        const prev = keep[keep.length - 1];
        // A small walk from the kept chords back to the loop's first chord.
        const tail = [];
        let cur = prev, ok = true;
        for (let i = 0; i < restRh.length; i++) {
          const opts = {};
          const TT = transitions(mood), T = TT[cur.id] || {};
          for (const k in T) {
            if (k === cur.id) continue;
            let w = T[k] * (W[k] == null ? 1 : W[k]);
            if (i === restRh.length - 1 && !(TT[k] && TT[k][first])) w = 0;
            opts[k] = w;
          }
          if (cur.sec || cur.relii) { ok = false; break; }
          const k = wpick(opts, r);
          if (!k) { ok = false; break; }
          const c = { id: k, off: chordOf(mood, k).off, halves: restRh[i], label: chordOf(mood, k).label };
          tail.push(c); cur = c;
        }
        if (!ok) continue;
        const ending = loop.chords.slice(keep.length).map((c) => c.id).join();
        if (tail.map((c) => c.id).join() === ending && tries < 11) continue; // the second ending should differ
        tail.forEach((c, i) => { c.type = typeFor(mood, c.id, (tail[i + 1] || { id: first }).id, r, S, Wx); });
        const chords = loop.chords.concat(keep.map((c) => Object.assign({}, c)), tail);
        return { chords, halves: 16, period: true };
      }
      return loop;
    }
    // B: one longer phrase with eight chord slots.
    const rh8 = rhythm.concat(pool[Math.floor(r() * pool.length)]);
    if (o.meter === '3/4' && rh8.some((h) => h % 2)) return loop;
    const ids8 = walk(mood, first, rh8, r, W);
    return ids8 ? makeLoop(mood, ids8, rh8, r, S, Wx, o.meter) : loop;
  }

  // A chord that can sit between prev and target: a table chord, else V7 of the target.
  function bridgeChord(mood, prev, target, r, S, Wx, halves) {
    const opts = {};
    const TT = transitions(mood), T = TT[prev.id];
    if (T && !prev.sec && !prev.relii) for (const k in T) {
      if (k === prev.id || k === target.id) continue;
      if (mood === 'dark' && (k === 'iio' || k === 'bII')) continue;
      if (mood === 'dark' && !Object.keys(chordOf(mood, k).types).some((ty) => fitsMinor(chordOf(mood, k).off, ty))) continue;
      if (TT[k] && TT[k][target.id]) opts[k] = T[k] * (chordOf(mood, k).fn === 'D' ? 2 : 1);
    }
    const k = wpick(opts, r);
    if (k) return { id: k, off: chordOf(mood, k).off, halves, label: chordOf(mood, k).label, type: typeFor(mood, k, target.id, r, S, Wx), bridge: true };
    if (pulls(mood, prev)) return null;
    const off = mod12(target.off + 7);
    if (off === prev.off) return null;
    if (target.id === 'V' || target.id === TONIC[mood]) {
      const v = chordOf(mood, 'V');
      if (target.id === TONIC[mood]) return { id: 'V', off: 7, halves, label: v.label, type: mood === 'dark' ? 'sus7' : '13', bridge: true };
    }
    const minorT = MINOR_T.has(target.type);
    const type = mood === 'dark' ? (fitsMinor(off, 'sus9') ? 'sus9' : 'sus7') : minorT ? '7b9' : '13';
    if (mood === 'dark' && !fitsMinor(off, type)) return null;
    return { id: 'sec', sec: true, off, halves, label: `V7/${target.label.replace(/7$/, '')}`, type, bridge: true };
  }

  // ---------- voicing and voice leading ----------
  // Minor songs are voiced softer (Dec 18): no two voices a minor ninth apart (the m9 chord's ninth a ninth
  // below its minor third is the classic crunch), except in a 7b9 chord whose whole point is that interval.
  let softVoicing = false;
  function candidates(key, c) {
    const rootPc = mod12(key + c.off), iv = VOICING[c.type];
    const pcs = [...new Set(iv.map((v) => mod12(rootPc + v)))];
    const out = [], seen = new Set();
    const add = (n) => {
      n = n.slice().sort((a, b) => a - b);
      if (n[0] < 50 || n[n.length - 1] > 79) return;
      for (let i = 1; i < n.length; i++) if (n[i] - n[i - 1] === 1 || n[i] === n[i - 1]) return;
      if (n[0] < 55 && n[1] - n[0] < 3) return; // no muddy low seconds
      if (softVoicing && c.type !== '7b9') for (let i = 0; i < n.length; i++) for (let j = i + 1; j < n.length; j++) if ((n[j] - n[i]) % 12 === 1) return;
      const k = n.join();
      if (!seen.has(k)) { seen.add(k); out.push(n); }
    };
    for (let base = 36; base <= 72; base += 12) add(iv.map((v) => base + rootPc + v));
    // Additional open voicings keep the root, third and fifth while giving the voices room to move smoothly.
    const open = { m: [[0, 3, 7, 12], [0, 3, 12, 19]], m7r: [[0, 3, 7, 10], [0, 10, 15, 19]], m9r: [[0, 7, 15, 26]] }[c.type] || [];
    for (const o of open) {
      if (o.some((v) => !pcs.includes(mod12(rootPc + v)))) continue;
      for (let base = 36; base <= 72; base += 12) add(o.map((v) => base + rootPc + v));
    }
    for (let k = 0; k < pcs.length; k++) {
      for (let low = 50; low <= 64; low++) {
        if (mod12(low) !== pcs[k]) continue;
        const n = [low];
        for (let j = 1; j < pcs.length; j++) { let m = n[j - 1] + 1; while (mod12(m) !== pcs[(k + j) % pcs.length]) m++; n.push(m); }
        add(n);
        // Drop-2: the second voice from the top an octave lower, for a wider, softer spread.
        if (n.length === 4) add([n[0], n[1], n[2] - 12, n[3]]);
      }
    }
    return out;
  }
  const motion = (a, b) => {
    if (!a || !b || a.length !== b.length) return { cost: a && b ? Math.abs(a[a.length - 1] - b[b.length - 1]) + 4 : 0, leap: 0 };
    let cost = 0, leap = 0;
    let held = 0;
    for (let i = 0; i < a.length; i++) { const d = Math.abs(a[i] - b[i]); cost += d; leap = Math.max(leap, d); if (d === 0) held++; }
    return { cost: cost + (leap > 5 ? 20 * (leap - 5) : 0) + Math.abs(a[a.length - 1] - b[b.length - 1]) * 0.5 - 0.3 * held, leap };
  };
  const centre = (n) => Math.abs(n.reduce((a, x) => a + x, 0) / n.length - 65) * 0.2;
  // Voice a loop as a circle: try each voicing of the first chord, lead every chord to the nearest next, and
  // count the step back round to the start, so the repeat is as smooth as the inside of the loop.
  function voiceLoop(key, chords, near) {
    const cands = chords.map((c) => candidates(key, c));
    let best = null;
    for (const start of cands[0]) {
      const seq = [start];
      let cost = centre(start) + (near ? motion(near, start).cost * 0.5 : 0);
      for (let i = 1; i < chords.length; i++) {
        let b = null, bc = Infinity;
        for (const n of cands[i]) { const m = motion(seq[i - 1], n).cost + centre(n); if (m < bc) { bc = m; b = n; } }
        seq.push(b); cost += bc;
      }
      if (chords.length > 1) cost += motion(seq[seq.length - 1], start).cost;
      if (!best || cost < best.cost) best = { cost, seq };
    }
    chords.forEach((c, i) => { c.notes = best.seq[i]; });
  }
  function voiceBetween(key, c, prev, next) {
    let b = null, bc = Infinity;
    for (const n of candidates(key, c)) {
      const m = (prev ? motion(prev, n).cost : 0) + (next ? motion(n, next).cost : 0) + centre(n);
      if (m < bc) { bc = m; b = n; }
    }
    c.notes = b;
  }

  // ---------- a whole song ----------
  // o: { mood: 'bright'|'dark', style, meter, key (0-11), plan: [[part, bars]...], r: rng, sky 0..1, breeze 0..1,
  //      rain, avoid: [signature...] }. Returns { parts: [{ name, bars, chords: [{ off, type, label, start, halves, notes, pcs }] }],
  //      A, B, name, colour, rhythm, sigs }.
  function song(o) {
    softVoicing = o.mood === 'dark';
    minorScale = chooseScale(o) || 'aeolian';
    jazzSong = o.style === 'jazz';
    const r = o.r, S = STYLE[o.style] || STYLE.hiphop, Wx = weatherWeights(o);
    const b = o.breeze == null ? 0.3 : o.breeze;
    // Wind sets the harmonic rhythm: still air holds chords for two bars, a breeze changes every bar,
    // a strong wind adds quick changes (two chords in a bar) at the turnarounds.
    const rhw = { slow: S.rh.slow * 3 * Math.pow(Math.max(0, 1 - b / 0.6), 2), even: S.rh.even * (0.3 + 0.7 * Math.max(0, 1 - Math.abs(b - 0.45) * 2)), busy: S.rh.busy * 3 * Math.pow(Math.max(0, (b - 0.3) / 0.7), 2) };
    if (o.meter === '3/4') rhw.busy = 0;
    const rhName = S.sleep ? 'sleep' : wpick(rhw, r) || 'even';
    const plan = o.plan;
    const a2Short = plan.some(([n, bars]) => n === 'A2' && bars === 8);
    let A = null, B = null;
    for (let tries = 0; tries < 30 && !(A && B); tries++) {
      const a = A || makeSectionLoop(o, 'A', r, S, Wx, rhName, a2Short);
      if (a && (!o.avoid || !o.avoid.includes(sig(a)) || tries > 20)) A = a;
      const bb = makeSectionLoop(o, 'B', r, S, Wx, rhName, false);
      if (bb && A && sig(bb) !== sig(A) && (!o.avoid || !o.avoid.includes(sig(bb)) || tries > 20)) B = bb;
    }
    if (!A || !B) return null;
    if (o.mood === 'dark') {
      // Every return to A starts on a rooted minor chord. Keep suspended dominants for phrase endings.
      for (const L of [A, B]) {
        L.chords.forEach((c, i) => {
          const nx = L.chords[(i + 1) % L.chords.length];
          if (L === A && c.id === 'i' && !ROOTED.has(c.type)) c.type = 'm7r';
          const phraseEnd = i === L.chords.length - 1;
          if (!phraseEnd && c.id === 'bVII' && DOM.has(c.type)) c.type = 'add9';
          if (!phraseEnd && c.id === 'IV' && c.type === '13') c.type = 'add9';
          // After a tense chord, the chord that resolves it is a simple one.
          const pv = L.chords[(i + L.chords.length - 1) % L.chords.length];
          if (DOM.has(pv.type) && MINOR_T.has(c.type) && !ROOTED.has(c.type)) c.type = 'm7r';
          if (c.id === 'bVII' && DOM.has(c.type) && nx.id !== 'i' && nx.id !== 'bIII') c.type = 'add9';
        });
      }
    }
    voiceLoop(o.key, A.chords);
    voiceLoop(o.key, B.chords, A.chords[A.chords.length - 1].notes);

    // Lay the loops end to end across each part, then fix each join.
    const parts = plan.map(([name, bars]) => {
      const chords = [];
      if (name === 'outro') {
        // The outro: the hook bars as in A, a cadence, then home for the fade.
        let h = 0;
        for (const c of A.chords) {
          if (h >= 4) break;
          const x = Object.assign({}, c, { start: h, halves: Math.min(c.halves, 4 - h) });
          chords.push(x); h += x.halves;
        }
        const prev = chords[chords.length - 1];
        const tonic = Object.assign({}, A.chords[0], { start: 0, halves: 8, label: A.chords[0].label, notes: A.chords[0].notes });
        const T = transitions(o.mood)[prev.id];
        if (o.mood === 'dark' && !prev.sec && !prev.relii && !pulls(o.mood, prev) && prev.off !== 7 && r() < 0.3) {
          // An occasional suspended dominant prepares the final minor tonic.
          const cad = { id: 'V', off: 7, start: 4, halves: 4, label: 'V7sus', type: 'sus7', bridge: true };
          voiceBetween(o.key, cad, prev.notes, tonic.notes); chords.push(cad);
        } else if (T && T[TONIC[o.mood]] && !prev.sec && !prev.relii && chordOf(o.mood, prev.id).fn !== 'T') prev.halves += 4;
        else {
          const cad = bridgeChord(o.mood, prev, tonic, r, S, Wx, 4);
          if (cad) { cad.start = 4; voiceBetween(o.key, cad, prev.notes, tonic.notes); chords.push(cad); } else prev.halves += 4;
        }
        tonic.start = 8; chords.push(tonic);
        let s = 0; for (const c of chords) { c.start = s; s += c.halves; }
        return { name, bars, chords };
      }
      const loop = name === 'B' ? B : A;
      let h = 0, i = 0;
      while (h < bars * 2) {
        const c = loop.chords[i % loop.chords.length];
        const halves = Math.min(c.halves, bars * 2 - h);
        chords.push(Object.assign({}, c, { start: h, halves }));
        h += halves; i++;
      }
      return { name, bars, chords };
    });
    for (let p = 0; p < parts.length - 1; p++) {
      const cs = parts[p].chords, last = cs[cs.length - 1], target = parts[p + 1].chords[0];
      if (canMove(o.mood, last, target) && cadenceOK(o.mood, last, target)) continue;
      let prev, halves, at;
      if (last.halves > 2) { last.halves -= 2; prev = last; halves = 2; at = last.start + last.halves; }
      else { cs.pop(); prev = cs[cs.length - 1]; halves = last.halves; at = last.start; }
      let br = bridgeChord(o.mood, prev, target, r, S, Wx, halves);
      if (!br) { // prev pulls somewhere else: let it ring on through the bar instead.
        prev.halves += halves; continue;
      }
      br.start = at; cs.push(br);
      voiceBetween(o.key, br, prev.notes, target.notes);
    }
    for (const pt of parts) for (const c of pt.chords) {
      if (!c.notes) voiceBetween(o.key, c, null, null);
      const rootPc = mod12(o.key + c.off);
      c.rootPc = rootPc;
      c.pcs = [rootPc].concat(VOICING[c.type].map((v) => mod12(rootPc + v)));
    }
    const colour = Wx.grey > 0.5 ? 'borrowed' : Wx.clear > 0.5 && o.mood === 'bright' ? 'lydian' : 'plain';
    return { parts, A, B, name: `${roman(A)} / ${roman(B)}`, colour, rhythm: rhName, sigs: [sig(A), sig(B)], scale: o.mood === 'dark' ? minorScale : 'major' };
  }
  // A cadence into a section that starts at home must be a real one (a dominant, plagal or modal return).
  function cadenceOK(mood, a, b) {
    if (b.id !== TONIC[mood]) return true;
    if (a.sec || a.relii) return false;
    return chordOf(mood, a.id).fn !== 'T' || a.id === 'II';
  }
  const sig = (L) => L.chords.map((c) => `${c.off}${c.type}${c.halves}`).join('|');
  function roman(L) {
    const out = [];
    for (const c of L.chords) { const s = c.label; if (out[out.length - 1] !== s) out.push(s); }
    return out.length > 8 ? out.slice(0, 8).join('–') + '…' : out.join('–');
  }

  // Fallback: one of the old hand-written progressions for each part, as a song in the same shape.
  function seedSong(o) {
    softVoicing = o.mood === 'dark';
    minorScale = chooseScale(o) || 'aeolian';
    const r = o.r, S = STYLE[o.style] || STYLE.hiphop;
    const pool = SEEDS.filter((x) => x.mood === o.mood && (o.mood !== 'dark' || x.ch.every(([off, type]) => fitsMinor(off, type))));
    const fallback = minorScale === 'dorian'
      ? [{ name: 'dorian porch', ch: [[0, 'm7r'], [5, 'add9']] }, { name: 'dorian light', ch: [[3, 'add9'], [5, '69'], [0, 'm'], [10, 'add9']] }]
      : [];
    const choices = pool.length ? pool : fallback;
    const pa = choices[Math.floor(r() * choices.length)];
    let pb = choices[Math.floor(r() * choices.length)]; if (pb === pa) pb = choices[(choices.indexOf(pa) + 1) % choices.length];
    const mk = (p) => ({ chords: p.ch.map(([off, type], i) => {
      let t = type;
      if (o.mood === 'dark' && off === 0 && (i === 0 || !ROOTED.has(t))) t = 'm7r';
      return { id: 'seed', off, type: t, halves: p.bars * 2 * (S.sleep ? 2 : 1), label: LABEL_OF_OFF[o.mood][off] || String(off) };
    }) });
    const A = mk(pa), B = mk(pb);
    voiceLoop(o.key, A.chords); voiceLoop(o.key, B.chords);
    const parts = o.plan.map(([name, bars]) => {
      const loop = name === 'B' ? B : A, chords = [];
      let h = 0, i = 0;
      while (h < bars * 2) { const c = loop.chords[i % loop.chords.length]; const halves = Math.min(c.halves, bars * 2 - h); chords.push(Object.assign({}, c, { start: h, halves })); h += halves; i++; }
      for (const c of chords) { c.rootPc = mod12(o.key + c.off); c.pcs = [c.rootPc].concat(VOICING[c.type].map((v) => mod12(c.rootPc + v))); }
      return { name, bars, chords };
    });
    return { parts, A, B, name: `${pa.name} / ${pb.name}`, colour: 'plain', rhythm: 'seed', sigs: [], seed: true, scale: o.mood === 'dark' ? minorScale : 'major' };
  }

  // ---------- an independent check of the rules ----------
  // Written from the theory, not from the tables above, so the generator can be tested against it.
  // Returns a list of problems (empty = fine). mood decides the key's scale.
  const SCALE = { bright: [0, 2, 4, 5, 7, 9, 11], dark: [0, 2, 3, 5, 7, 8, 10] };
  // Roots a song may use: the scale's own, plus the usual borrowed ones (bII, bIII, bVI, bVII in major; bII in minor).
  const ROOTS = { bright: [0, 1, 2, 3, 4, 5, 7, 8, 9, 10], dark: [0, 1, 2, 3, 5, 7, 8, 10] };
  function fnOf(mood, c) {
    const off = c.off, dom = DOM.has(c.type), minor = MINOR_T.has(c.type);
    if (dom) {
      if (mood === 'dark' && off === 5) return 'P'; // dorian IV7, a colour that returns to i
      return 'D';
    }
    if (mood === 'bright') {
      if (off === 0 || off === 4 || off === 9 || off === 3) return 'T';
      if (off === 2) return minor ? 'P' : 'T'; // ii, or the lydian II
      if (off === 5 || off === 8) return 'P';
      return 'D'; // 7, 10, 1
    }
    if (off === 0 || off === 3) return 'T';
    if (off === 5 || off === 8 || off === 2 || off === 1) return 'P';
    return 'D'; // 7 (v), 10 (bVII)
  }
  function moveProblem(mood, a, b) {
    if (a.off === b.off && a.type === b.type) return 'same chord twice';
    // Same root twice only as a colour change: IV-iv (major to minor), or I-I7 turning into a secondary dominant.
    if (a.off === b.off && !(a.off === 5 && MINOR_T.has(b.type) !== MINOR_T.has(a.type)) && !(DOM.has(b.type) && !DOM.has(a.type))) return 'same root twice';
    const d = mod12(b.off - a.off);
    if (DOM.has(a.type)) {
      if (d === 5 || d === 11) return null; // falls a fifth, or a half step (tritone sub)
      if (mood === 'bright' && a.off === 7 && (b.off === 9 || b.off === 8)) return null; // deceptive V-vi, V-bVI
      if (a.off === 10 && b.off === 0) return null; // backdoor bVII7-I
      if (mood === 'dark' && a.off === 7 && b.off === 8) return null; // deceptive V-bVI in minor
      if (mood === 'dark' && a.off === 5 && b.off === 0) return null; // dorian IV7-i
      return `unresolved dominant (${a.off} ${a.type} -> ${b.off})`;
    }
    const fa = fnOf(mood, a), fb = fnOf(mood, b);
    if (fa === 'D' && fb === 'P') {
      // Modal steps down are fine without a leading tone: bVII-bVI (Andalusian), v-iv.
      if (mood === 'dark' && ((a.off === 10 && b.off === 8) || (a.off === 7 && (b.off === 5 || b.off === 8)))) return null;
      return `retrogression D -> P (${a.off} -> ${b.off})`;
    }
    if (fa === 'D' && fb === 'T' && a.off === 1 && b.off !== 0) return 'bII not resolving home';
    return null;
  }
  function cadenceProblem(mood, a, b) {
    // Into home at the start of a loop or section: a dominant, a plagal predominant, or a modal return.
    if (b.off !== 0) return null;
    const fa = fnOf(mood, a);
    if (fa === 'D' || fa === 'P') return null;
    if (mood === 'bright' && a.off === 2 && !MINOR_T.has(a.type)) return null; // lydian II-I
    return `weak cadence into home (${a.off} ${a.type})`;
  }
  // Check a whole song from song(): every move, every join, every cadence home, the ending, the hook bars and
  // the voice leading. key is needed for the voicing checks.
  function validate(s, mood, key) {
    const probs = [];
    const all = [];
    for (const pt of s.parts) for (const c of pt.chords) all.push(Object.assign({ part: pt.name }, c));
    for (const c of all) {
      if (!ROOTS[mood].includes(c.off) && !SCALE[mood].includes(c.off) && !DOM.has(c.type)) probs.push(`root outside the key (${c.off})`);
      if (!VOICING[c.type]) probs.push(`unknown type ${c.type}`);
      if (mood === 'dark') {
        const scale = s.scale || 'aeolian';
        const allowed = scale === 'dorian' ? [0, 2, 3, 5, 7, 9, 10] : [0, 2, 3, 5, 7, 8, 10];
        const outside = c.pcs.concat(c.notes || []).map((p) => mod12(p - key)).filter((p) => !allowed.includes(p));
        if (outside.length) probs.push(`chord note outside ${scale} (${c.label} ${c.type}: ${[...new Set(outside)].join(',')})`);
        if (c.off === 0 && c.id !== 'seed' && c.part !== 'B' && !ROOTED.has(c.type) && c.start === 0) probs.push('opening tonic is not rooted');
      } else if (VOICING[c.type]) {
        // Major: diatonic notes, plus the notes that this chord's own borrowed or secondary function allows.
        const allowed = new Set([0, 2, 4, 5, 7, 9, 11]);
        const extra = {
          iv: [3, 8], bVI: [1, 3, 8, 10], bVII: [3, 8, 10], bIII: [3, 8, 10], iio: [8],
          bII: [1, 3, 8, 10], II: [6],
        }[c.id];
        if (extra) extra.forEach((v) => allowed.add(v));
        if ((c.id === 'I' || c.id === 'IV') && c.type === 'maj7#11') allowed.add(mod12(c.off + 6));
        if (c.sec) {
          // A secondary dominant may add its own third, seventh and extensions.
          for (const v of (c.type === '7b9' ? [0, 4, 10, 1, 8] : [0, 4, 10, 2, 9])) allowed.add(mod12(c.off + v));
        }
        if (c.relii) {
          const related = { m7b5: [0, 3, 6, 10, 2], m9: [0, 3, 7, 10, 2], m7r: [0, 3, 7, 10], m9r: [0, 3, 7, 2] }[c.type] || [];
          related.forEach((v) => allowed.add(mod12(c.off + v)));
        }
        const outside = c.pcs.concat(c.notes || []).map((p) => mod12(p - key)).filter((p) => !allowed.has(p));
        if (outside.length) probs.push(`chord note outside major (${c.label} ${c.type}: ${[...new Set(outside)].join(',')})`);
      }
      // No b9 against the bass root, except in a 7b9 chord.
      if (c.type !== '7b9' && c.pcs.slice(1).includes(mod12(c.rootPc + 1))) probs.push(`b9 against the root (${c.type})`);
      const n = c.notes;
      if (ROOTED.has(c.type) && ![0, 3, 7].every((v) => n.some((x) => mod12(x - c.rootPc) === v))) probs.push(`rooted minor chord missing its root, third or fifth (${c.type})`);
      for (let i = 1; i < n.length; i++) if (n[i] - n[i - 1] === 1) probs.push(`semitone rub inside a voicing (${c.type})`);
      if (n[0] < 50 || n[n.length - 1] > 79) probs.push('voicing out of range');
      if (n[0] < 55 && n[1] - n[0] < 3) probs.push('muddy low interval');
    }
    for (let i = 0; i < all.length - 1; i++) {
      const a = all[i], b = all[i + 1];
      if (mood === 'bright' && a.id === 'iv' && !(b.off === 0 && !MINOR_T.has(b.type)) && !(b.off === 5 && !MINOR_T.has(b.type))) probs.push(`borrowed iv does not resolve to I or IV (${b.label})`);
      const m = moveProblem(mood, a, b); if (m) probs.push(`${a.part}->${b.part}: ${m}`);
      const lp = maxLeap(a.notes, b.notes); if (lp > 5) probs.push(`voice leaps ${lp} semitones`);
    }
    // Loops wrap round: the last chord of each loop must lead back to its first.
    for (const L of [s.A, s.B]) {
      const a = L.chords[L.chords.length - 1], b = L.chords[0];
      const m = moveProblem(mood, a, b) || cadenceProblem(mood, a, b); if (m) probs.push(`loop wrap: ${m}`);
      const lp = maxLeap(a.notes, b.notes); if (lp > 5) probs.push(`voice leaps ${lp} semitones at the loop wrap`);
      if (![8, 16].includes(L.chords.reduce((x, c) => x + c.halves, 0))) probs.push('loop is not 4 or 8 bars');
    }
    // Every A section starts at home, and the chord before it cadences.
    for (let i = 1; i < all.length; i++) if (all[i].start === 0 && (all[i].part === 'A' || all[i].part === 'A2') && all[i - 1].part !== all[i].part) {
      const m = cadenceProblem(mood, all[i - 1], all[i]); if (m) probs.push(`into ${all[i].part}: ${m}`);
    }
    if (s.A.chords[0].off !== 0) probs.push('A does not start at home');
    const end = all[all.length - 1];
    if (end.off !== 0 || fnOf(mood, end) !== 'T') probs.push('song does not end at home');
    // The hook bars (A bars 1-2 and 9-10, A2's hook bars, outro bars 1-2) must carry the same chords every time.
    const at = (pt, bar) => pt.chords.filter((c) => c.start < (bar + 2) * 2 && c.start + c.halves > bar * 2).map((c) => `${c.off}${c.type}@${Math.max(c.start, bar * 2) - bar * 2}`).join(',');
    let ref = null;
    for (const pt of s.parts) {
      const bars = pt.name === 'A' ? (pt.bars >= 16 ? [0, 8] : [0]) : pt.name === 'A2' ? [Math.floor(pt.bars / 2)] : pt.name === 'outro' ? [0] : [];
      for (const bar of bars) { const x = at(pt, bar); if (ref == null) ref = x; else if (x !== ref) probs.push(`hook bars differ in ${pt.name} bar ${bar + 1}`); }
    }
    // Key clarity: at least half the chord-time is on the key's own roots.
    let inKey = 0, tot = 0;
    for (const c of all) { tot += c.halves; if (SCALE[mood].includes(c.off)) inKey += c.halves; }
    if (inKey / tot < 0.5) probs.push('key unclear (under half the time on scale roots)');
    // Parts must add up.
    for (const pt of s.parts) { const h = pt.chords.reduce((x, c) => x + c.halves, 0); if (h !== pt.bars * 2) probs.push(`${pt.name} has ${h / 2} bars of chords for ${pt.bars} bars`); }
    return probs;
  }
  function maxLeap(a, b) {
    if (!a || !b || a.length !== b.length) return 0;
    let m = 0; for (let i = 0; i < a.length; i++) m = Math.max(m, Math.abs(a[i] - b[i]));
    return m;
  }

  // The engine's entry point: a generated song, checked, with the old progressions as the last resort.
  function songFor(o) {
    // Choose once, so retries and the fallback keep the same scale.
    if (o.mood === 'dark') o = Object.assign({}, o, { scale: chooseScale(o) });
    for (let k = 0; k < 12; k++) {
      let s = null;
      try { s = song(o); } catch (e) { s = null; }
      if (s && validate(s, o.mood, o.key).length === 0) return s;
    }
    return seedSong(o);
  }

  const api = { VOICING, DOM, MINOR_T, ROOTED, MINOR_SCALES, SEEDS, MAJOR, MINOR, NEXT, STYLE, song, songFor, seedSong, validate, candidates };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  root.STHarmony = api;
})(typeof window !== 'undefined' ? window : globalThis);
