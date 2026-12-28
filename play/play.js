/* Slow Telemetry: play your data. The page around the music engine (tv/music.js):
 * load a CSV, show the detected column types, map columns to musical parts, and play.
 * The engine is the stream's own; this file only supplies getParams() from the CSV
 * instead of from the live feeds, and draws the small TV.
 */
(function () {
  'use strict';
  const $ = (s) => document.querySelector(s);
  const D = window.STPlayData, M = window.STMusic;
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const MAX_BYTES = 25 * 1024 * 1024;

  // ---------- state ----------
  let table = null;      // { headers, rows, delimiter, truncated }
  let cols = [];         // detected column info, type may be changed by the visitor
  let order = [];        // row order (sorted by the time column when there is one)
  let fileHash = 1;
  const map = { time: 'auto', tempo: null, mood: null, key: null, tone: null, melody: null, pad: null, bells: null, style: 'auto' };
  let cache = {};        // series and stats by column index, cleared when types or order change

  const TYPES = ['personal', 'number', 'date', 'category', 'boolean', 'id', 'text', 'empty'];
  const TYPE_LABEL = { personal: 'personal (hidden)', number: 'number', date: 'date / time', category: 'category', boolean: 'yes / no', id: 'ID', text: 'text', empty: 'empty' };
  const NUMERIC = ['number', 'boolean'];

  // The parts of the music a column can play. Each reads one summary of its column.
  const CONTROLS = [
    { id: 'tempo', label: 'TEMPO', types: NUMERIC, does: (s, p) => `How much it jumps row to row (${pc(s.jump)}) sets the tempo: <em>${p.bpm} BPM</em> in ${p.styleName.toLowerCase()}'s ${p.bpmRange[0]}–${p.bpmRange[1]}.` },
    { id: 'mood', label: 'MOOD', types: NUMERIC, does: (s, p) => pick.mood !== 'data' ? `The mood is set to <em>${MOODS[pick.mood].label.toLowerCase()}</em> in step 4, so this column doesn't change it. Choose “Follow your data” there to let this column set the mood again.` : `It ${s.trend > 0.1 ? 'rises' : s.trend < -0.1 ? 'falls' : 'holds level'} overall (${s.trend > 0 ? '+' : ''}${Math.round(s.trend * 100)}%), so the track is <em>${p.mood === 'dark' ? 'minor' : 'major'}</em>.${p.mood === 'dark' ? '' : ' A falling line turns it minor.'}` },
    { id: 'key', label: 'KEY', types: ['category', 'number', 'boolean', 'date', 'text', 'id'], keyed: true, does: (s, p) => `Its most common value${cols[map.key] && cols[map.key].flagged ? '' : `, “${esc(trim(p.keyFrom, 28))}”,`} picks the key on the circle of fifths: <em>${p.keyName}</em>.` },
    { id: 'tone', label: 'TONE', types: NUMERIC, does: (s, p) => `Where it ends up (${pc(s.end)} of its range) opens or closes the tone: <em>${p.toneHz.toLocaleString()} Hz</em>.` },
    { id: 'melody', label: 'MELODY', types: NUMERIC, does: (s, p) => `How spread out it is (${pc(s.spread)}) sets how busy the melody gets: <em>${pc(p.density)}</em>.` },
    { id: 'pad', label: 'PADS', types: NUMERIC, does: (s, p) => `Where its middle sits (${pc(s.level)}) sets the brightness of the pads, with higher values making them brighter: <em>filter ${p.padHz} Hz</em>.` },
    { id: 'bells', label: 'BELLS', types: NUMERIC, does: (s, p) => `${p.bellCount ? `<em>${p.bellCount} row${p.bellCount === 1 ? '' : 's'}</em> stand out from the rest and ring a bell as the line passes.` : 'No rows stand out enough to ring a bell. The track plays quietly without them.'}` },
  ];
  // The mood and length pickers in step 4. "Follow my data" and "mixed" leave the music as the columns
  // and the stream's own forms decide. A picked mood sets the colour of the chords (major or minor,
  // how grey or clear they lean, how long they hold) and leans the tone; tempo and key still come from the data.
  const MOODS = {
    data: { label: 'Follow your data' },
    night: { label: 'Late night', mood: 'dark', sky: 0.3, breeze: 0.15, tone: 0.8 },
    rain: { label: 'Rain on glass', mood: 'dark', rain: true, sky: 0, breeze: 0.3, tone: 0.85 },
    warm: { label: 'Warm morning', mood: 'bright', sky: 1, breeze: 0.5, tone: 1.1, swing: 1.15 },
  };
  const LENGTHS = {
    mixed: { label: 'Mixed, 2 to 4 minutes' },
    short: { label: 'Short, about 2 minutes', sec: 120 },
    medium: { label: 'Medium, about 3 minutes', sec: 180 },
    long: { label: 'Long, about 5 minutes', sec: 300 },
  };
  const pick = { mood: 'data', length: 'mixed' };
  const pc = (x) => Math.round(x * 100) + '%';
  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const trim = (s, n) => (s.length > n ? s.slice(0, n - 1) + '…' : s);

  // ---------- loading ----------
  const status = (msg, err) => { const el = $('#status'); el.textContent = msg; el.classList.toggle('err', !!err); };

  function loadFile(f) {
    if (!f) return;
    if (f.size > MAX_BYTES) return status(`That file is ${(f.size / 1048576).toFixed(1)} MB. The limit is 25 MB. You can choose a smaller file.`, true);
    status(`Reading ${f.name}…`);
    const r = new FileReader();
    r.onload = () => loadText(String(r.result), f.name);
    r.onerror = () => status('This file couldn\'t be read. You can try another CSV with a header row, or listen to the made-up example.', true);
    r.readAsText(f);
  }

  function loadText(text, name) {
    stop();
    if (shared) leaveShared();
    nextSection = 0; lastShare = null; $('#share').disabled = true; $('#shareUrl').hidden = true; $('#shareNote').textContent = '';
    recs = []; $('#saveNote').textContent = ''; saveButton();
    let t;
    try { t = D.parseCSV(text); } catch (e) { return status('That doesn\'t look like a CSV file. You can try another CSV with a header row, or listen to the made-up example.', true); }
    if (!t.headers.length || t.rows.length < 2) return status('This file needs a header row and at least two rows of data. You can try another CSV, or listen to the made-up example.', true);
    table = t;
    cols = D.detectAll(t);
    fileHash = D.hash(text.length > 2e6 ? text.slice(0, 1e6) + text.slice(-1e6) : text);
    autoMap();
    const nNum = cols.filter((c) => NUMERIC.includes(c.type)).length;
    const delim = { ',': 'commas', ';': 'semicolons', '\t': 'tabs', '|': 'pipes' }[t.delimiter];
    status(`${name}: ${t.rows.length.toLocaleString()} rows${t.truncated ? ` (the first ${D.MAX_ROWS.toLocaleString()})` : ''}, ${t.headers.length} columns split by ${delim}.` +
      (nNum ? '' : ' No number columns were found in your file, so the music will use its defaults unless you change a type.'), !nNum);
    renderCols(); reorder(); renderScore();
    $('#play').disabled = false;
    const pii = cols.filter((c) => c.flagged);
    const note = $('#pii');
    note.hidden = !pii.length;
    note.textContent = pii.length ? `${pii.length === 1 ? 'One column looks' : pii.length + ' columns look'} like personal information: ${pii.map((c) => c.name).join(', ')}. The page hides ${pii.length === 1 ? 'its' : 'their'} values and leaves ${pii.length === 1 ? 'it' : 'them'} out of the music. Nothing leaves your browser either way, but you may want to remove ${pii.length === 1 ? 'it' : 'them'} from the file before sharing a screen recording.` : '';
    ['#step2', '#step3', '#step4'].forEach((s) => { $(s).hidden = false; });
    drawIdle();
    $('#step2').scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  // First pass at the mapping: spread the number columns over the parts, the first one leading.
  function autoMap() {
    const num = cols.map((c, k) => (c.type === 'number' ? k : -1)).filter((k) => k >= 0);
    // Prefer columns with more filled cells and more different values.
    num.sort((a, b) => (cols[b].count - cols[b].missing) * Math.min(cols[b].distinct, 50) - (cols[a].count - cols[a].missing) * Math.min(cols[a].distinct, 50));
    const n = (i) => (num.length ? num[Math.min(i, num.length - 1)] : null);
    map.time = 'auto';
    map.tempo = n(0); map.mood = n(0); map.bells = n(0);
    map.tone = n(1); map.melody = n(2); map.pad = n(3);
    const cat = cols.findIndex((c) => c.type === 'category');
    map.key = cat >= 0 ? cat : n(0) != null ? n(0) : cols.findIndex((c) => c.type !== 'empty');
    map.style = 'auto';
  }

  // Sort rows by the time column (the first date column unless the visitor picks another).
  function timeColumn() {
    if (map.time === 'file') return null;
    if (map.time !== 'auto') return cols[+map.time] && cols[+map.time].type === 'date' ? +map.time : null;
    const k = cols.findIndex((c) => c.type === 'date');
    return k >= 0 ? k : null;
  }
  function reorder() {
    cache = {};
    const k = timeColumn();
    order = table.rows.map((_, i) => i);
    if (k != null) {
      const t = D.series(table, k, cols[k]);
      order.sort((a, b) => (t[a] == null ? Infinity : t[a]) - (t[b] == null ? Infinity : t[b]) || a - b);
    }
  }
  function col(k) {
    if (k == null || !cols[k]) return null;
    if (!cache[k]) {
      const raw = D.series(table, k, cols[k]);
      const xs = order.map((i) => raw[i]);
      const st = D.stats(xs);
      cache[k] = { xs, st, out: D.outliers(xs, st, 60) };
    }
    return cache[k];
  }

  // ---------- step 2: columns ----------
  function renderCols() {
    const tb = $('#cols'); tb.textContent = '';
    cols.forEach((c, k) => {
      const tr = document.createElement('tr');
      const td1 = document.createElement('td'); td1.className = 'col'; td1.textContent = c.name;
      const td2 = document.createElement('td');
      const sel = document.createElement('select'); sel.setAttribute('aria-label', `Type of ${c.name}`);
      TYPES.forEach((t) => { const o = document.createElement('option'); o.value = t; o.textContent = TYPE_LABEL[t]; if (t === c.type) o.selected = true; sel.appendChild(o); });
      sel.className = 'type-' + c.type;
      sel.onchange = () => {
        c.type = sel.value; sel.className = 'type-' + c.type; c.why = 'set by you';
        if (c.type === 'number' && c.commaDecimal == null) c.commaDecimal = false;
        td4.textContent = c.why;
        fixMap(); reorder(); renderScore();
      };
      td2.appendChild(sel);
      const td3 = document.createElement('td'); td3.className = 'eg';
      if (c.flagged) td3.textContent = 'hidden: may be personal information';
      else { const seen = []; for (const r of table.rows) { const v = r[k]; if (!D.isBlank(v) && !seen.includes(v)) seen.push(v); if (seen.length >= 3) break; }
      td3.textContent = seen.map((v) => trim(v, 30)).join('  ·  ') + (c.missing ? `  (${c.missing.toLocaleString()} blank)` : ''); }
      const td4 = document.createElement('td'); td4.className = 'why'; td4.textContent = c.why;
      tr.append(td1, td2, td3, td4); tb.appendChild(tr);
    });
  }
  // Drop mappings that no longer fit after a type change, and fill empty ones.
  function fixMap() {
    const fits = (ctl, k) => k != null && cols[k] && ctl.types.includes(cols[k].type);
    const fresh = {}; const before = Object.assign({}, map); autoMap(); Object.assign(fresh, map); Object.assign(map, before);
    CONTROLS.forEach((ctl) => { if (!fits(ctl, map[ctl.id])) map[ctl.id] = fits(ctl, fresh[ctl.id]) ? fresh[ctl.id] : null; });
    if (map.time !== 'auto' && map.time !== 'file' && (!cols[+map.time] || cols[+map.time].type !== 'date')) map.time = 'auto';
  }

  // ---------- step 3: the score ----------
  function option(sel, value, text, cur) { const o = document.createElement('option'); o.value = value; o.textContent = text; if (String(cur) === String(value)) o.selected = true; sel.appendChild(o); }
  function renderScore() {
    const sc = $('#score'); sc.textContent = '';
    const p = params(nowSection());
    const cell = (cls, html) => { const d = document.createElement('div'); d.className = cls; if (html != null) d.innerHTML = html; sc.appendChild(d); return d; };
    cell('hd', 'Part'); cell('hd', 'Plays from'); cell('hd', track ? 'What it does in this track' : 'What it will do');

    // Style
    cell('ctl', 'STYLE');
    const ss = document.createElement('select'); ss.setAttribute('aria-label', 'Style');
    option(ss, 'auto', 'shuffle, one per track', map.style);
    M.STYLE_ORDER.forEach((s) => option(ss, s, M.STYLES[s].name.toLowerCase(), map.style));
    ss.onchange = () => { map.style = ss.value; renderScore(); };
    cell('').appendChild(ss);
    cell('does', map.style === 'auto' && MOODS[pick.mood].rain ? `With the mood set to rain on glass, every track plays as <em>rainy day</em>: lofi piano with rain behind it.` : map.style === 'auto' ? `Seven lofi styles take turns keeping you company, one per track, in an order set by your file. ${track ? 'This track' : 'First up'}: <em>${p.styleName.toLowerCase()}</em>.` : `Every track plays as <em>${p.styleName.toLowerCase()}</em>.`);

    // Time order
    cell('ctl', 'TIMELINE');
    const ts = document.createElement('select'); ts.setAttribute('aria-label', 'Row order');
    const dates = cols.map((c, k) => (c.type === 'date' ? k : -1)).filter((k) => k >= 0);
    option(ts, 'auto', dates.length ? `by date (${trim(cols[dates[0]].name, 18)})` : 'file order', map.time);
    dates.slice(1).forEach((k) => option(ts, k, 'by ' + trim(cols[k].name, 22), map.time));
    if (dates.length) option(ts, 'file', 'file order', map.time);
    ts.onchange = () => { map.time = ts.value; reorder(); renderScore(); };
    cell('').appendChild(ts);
    const tk = timeColumn();
    cell('does', tk != null ? `Rows play in date order, earliest first. Each track sweeps the line from <em>${esc(trim(table.rows[order[0]][tk], 20))}</em> to <em>${esc(trim(table.rows[order[order.length - 1]][tk], 20))}</em>.` : 'Rows play in the order they appear in the file, top to bottom.');

    CONTROLS.forEach((ctl) => {
      cell('ctl', ctl.label);
      const s = document.createElement('select'); s.setAttribute('aria-label', `Column for ${ctl.label.toLowerCase()}`);
      option(s, '', '(none, use the default)', map[ctl.id] == null ? '' : map[ctl.id]);
      cols.forEach((c, k) => { if (ctl.types.includes(c.type)) option(s, k, trim(c.name, 30), map[ctl.id]); });
      s.onchange = () => { map[ctl.id] = s.value === '' ? null : +s.value; renderScore(); };
      cell('').appendChild(s);
      const c = ctl.keyed ? (map.key != null ? {} : null) : col(map[ctl.id]);
      const st = c && (ctl.keyed ? {} : c.st);
      cell('does', st ? ctl.does(st, p) : ctl.id === 'key' ? `No column chosen, so the key is <em>${p.keyName}</em>.` : `No usable column, so you'll hear this part's default.`);
    });

    cell('ctl', 'AIR');
    cell('', '<span class="hd">empty cells</span>');
    cell('does', `${pc(p.blank)} of cells are blank (leaving out mostly-empty columns). Those gaps add tape hiss and hi-hat ghosts for you to hear: <em>air ${pc(p.air)}</em>.`);
  }

  // ---------- data -> music ----------
  const FIFTHS = [0, 7, 2, 9, 4, 11, 6, 1, 8, 3, 10, 5];
  const KEY_NAMES = ['C', 'D♭', 'D', 'E♭', 'E', 'F', 'F♯', 'G', 'A♭', 'A', 'B♭', 'B'];
  // Same deck shuffle as the stream: every run of seven tracks plays each style once.
  function deck(seed, n) {
    let x = (seed + n * 7907) >>> 0 || 1;
    const r = () => { x ^= x << 13; x >>>= 0; x ^= x >>> 17; x ^= x << 5; x >>>= 0; return x / 4294967296; };
    const d = M.STYLE_ORDER.slice();
    for (let i = d.length - 1; i > 0; i--) { const j = Math.floor(r() * (i + 1)); [d[i], d[j]] = [d[j], d[i]]; }
    return d;
  }
  function styleFor(section) {
    const k = M.STYLE_ORDER.length, n = Math.floor(section / k), d = deck(fileHash, n);
    if (n > 0 && d[0] === deck(fileHash, n - 1)[k - 1]) d.push(d.shift());
    return d[section % k];
  }
  function blankShare() {
    let b = 0, n = 0;
    // Mostly-empty columns (an occasional notes field, say) are left out so they don't swamp it.
    cols.forEach((c) => { if (c.type !== 'empty' && c.missing <= c.count / 2) { b += c.missing; n += c.count; } });
    return n ? b / n : 0;
  }

  function params(section, base) {
    if (shared) return sharedParams();
    const md = MOODS[pick.mood];
    // Rain on glass plays as the stream's rainy day: lofi piano with the rain bed, unless a style is chosen.
    const style = map.style === 'auto' ? (md.rain ? 'piano' : styleFor(section)) : map.style;
    const S = M.STYLES[style];
    const get = (id) => { const c = col(map[id]); return c && c.st; };
    const tempo = get('tempo'), mood = get('mood'), tone = get('tone'), mel = get('melody'), pad = get('pad');
    const bpm = Math.round(S.bpm[0] + (tempo ? tempo.jump : 0.4) * (S.bpm[1] - S.bpm[0]));
    const keyFrom = map.key != null && table ? (D.mode(table, map.key) || '') : '';
    const key = keyFrom ? FIFTHS[D.hash(keyFrom) % 12] : FIFTHS[fileHash % 12];
    const blank = blankShare();
    const bc = col(map.bells);
    const toneHz = Math.round(clamp((1400 + 3000 * (tone ? tone.end : 0.55)) * (md.tone || 1), 1100, 4800));
    return {
      bpm, key, keyName: KEY_NAMES[key], keyFrom,
      mood: md.mood || (mood ? (mood.trend < -0.1 ? 'dark' : 'bright') : (section % 3 === 2 ? 'dark' : 'bright')),
      moodName: md.mood ? md.label.toLowerCase() : 'from your data',
      feel: md.mood ? { sky: md.sky, breeze: md.breeze } : undefined, swingScale: md.swing || 1,
      lengthSec: LENGTHS[pick.length].sec,
      drums: style !== 'ambient', drumReason: style === 'ambient' ? 'ambient, no drums' : 'drums on',
      toneHz,
      air: clamp(0.12 + blank * 4, 0, 1), blank,
      density: clamp(0.25 + 0.5 * (mel ? mel.spread : 0.4), 0.25, 0.75),
      padHz: Math.round(450 + 700 * (pad ? pad.level : 0.5)),
      seed: (fileHash + (base || 0) * 7919) >>> 0, style, styleName: md.rain ? 'RAINY DAY' : S.name, rain: !!md.rain, bpmRange: S.bpm,
      bellCount: bc ? bc.out.length : 0,
    };
  }

  // ---------- playback ----------
  let engine = null, track = null, playing = false, lastFrac = -1, lastBell = 0, nextSection = 0, base = 0;
  let prevSigs = [], lastShare = null;
  const notes = [], rings = [];
  const nowSection = () => (track ? base + track.index : nextSection);

  function play() {
    if (!table && !shared) return;
    stop();
    base = shared ? 0 : nextSection;
    prevSigs = [];
    const me = engine = new M.Engine((sec) => params(base + sec, base));
    const mine = (fn) => (d) => { if (engine === me) fn(d); };
    engine.level = $('#vol').value / 100 * 0.9;
    engine.on('track', mine((s) => {
      if (s.index > 0 && (shared || !$('#loop').checked)) { stop(); return; }
      track = s; lastFrac = -1;
      // What a share link needs to play this same track again: its settings, its seed as the engine used it,
      // and the chord loops it was steered away from (the previous track's).
      lastShare = { p: me.params, idx: s.index, avoid: (me.params && me.params.avoid) || prevSigs, mk: shared ? shared.mk : pick.mood };
      prevSigs = (s.harm && s.harm.sigs) || [];
      $('#share').disabled = false;
      $('#saveNote').textContent = ''; saveButton();
      const mode = s.mood === 'dark' ? 'minor' : 'major';
      $('#npTitle').textContent = s.title;
      $('#npMeta').textContent = `Track ${base + s.index + 1} · ${s.styleName.toLowerCase()} · ${s.keyName} ${mode} · ${s.bpm} BPM`;
      const dl = $('#npDl'); dl.textContent = '';
      const add = (a, b) => { const t = document.createElement('dt'); t.textContent = a; const d = document.createElement('dd'); d.textContent = b; dl.append(t, d); };
      if (me.params && me.params.moodName) add('mood', me.params.moodName);
      add('form', s.form);
      add('chords', s.progName);
      add('length', `${Math.floor(s.seconds / 60)}:${String(Math.round(s.seconds % 60)).padStart(2, '0')}`);
      add('part', 'intro');
      card = { t: performance.now(), title: s.title, sub: shared ? `SHARED TRACK · ${s.styleName}` : `TRACK ${String(base + s.index + 1).padStart(2, '0')} · ${s.styleName}`, meta: `${s.keyName} ${mode} · ${s.bpm} BPM` };
      if (shared) $('#npMeta').textContent = `Shared track · ${s.styleName.toLowerCase()} · ${s.keyName} ${mode} · ${s.bpm} BPM`;
      if (table) renderScore();
    }));
    engine.on('part', mine((pt) => {
      const dd = $('#npDl').lastElementChild;
      if (dd) dd.textContent = { intro: 'intro', A: 'A part', A2: 'A part, again', B: 'B part', outro: 'outro' }[pt.name] || pt.name;
    }));
    engine.on('gap', mine(() => { $('#npMeta').textContent = shared || !$('#loop').checked ? 'the end of this track…' : 'between tracks… another song is on its way'; }));
    engine.on('note', mine((n) => { notes.push({ t: performance.now(), x: playFrac(), midi: n.midi, hook: !!n.hook }); if (notes.length > 80) notes.shift(); }));
    playing = true;
    engine.start();
    recorder(me);
    $('#set').classList.add('on');
    $('#play').disabled = true; $('#stop').disabled = false;
    $('#npTitle').textContent = 'Tuning in…';
    requestAnimationFrame(frame);
  }

  function stop() {
    if (engine) {
      nextSection = track ? base + track.index + 1 : nextSection;
      clearInterval(engine.timer);
      const ctx = engine.ctx; engine = null;
      if (ctx) { try { ctx.close(); } catch (e) { /* already closed */ } }
    }
    playing = false; track = null;
    $('#pickNote').textContent = '';
    if (recs.some((rc) => rc.want && !rc.full)) $('#saveNote').textContent = 'You stopped the music before the track ended, so nothing was saved. To save a track, let it play to the end.';
    recs = recs.filter((rc) => rc.full).slice(-1);
    saveButton();
    $('#set').classList.remove('on');
    $('#play').disabled = !table && !shared; $('#stop').disabled = true;
    if (table) { $('#npMeta').textContent = 'The music has stopped. Press play whenever you\'d like to hear the next track.'; renderScore(); }
    notes.length = 0; rings.length = 0;
    drawIdle();
  }

  function playFrac() {
    if (!engine || !track || !engine.ctx) return 0;
    return clamp((engine.ctx.currentTime - track.startTime) / track.seconds, 0, 1);
  }

  // Bells: the rows that stand out ring as the playhead passes them, at most one every 2.5 s.
  // The rows that ring, as places along the line (0 to 1) and how far each stands out.
  function bellList() {
    if (shared) return shared.be;
    const c = col(map.bells); if (!c) return [];
    const n = Math.max(1, order.length - 1);
    return c.out.map((o) => ({ x: o.i / n, z: o.z }));
  }
  function bells(frac) {
    const list = bellList(); if (!list.length) return;
    if (lastFrac < 0) { lastFrac = frac; return; }
    const crossed = list.filter((o) => o.x > lastFrac && o.x <= frac);
    lastFrac = frac;
    if (!crossed.length) return;
    const now = performance.now();
    const big = crossed.reduce((a, b) => (b.z > a.z ? b : a));
    rings.push({ t: now, x: big.x });
    if (now - lastBell > 2500) { engine.bell(clamp(big.z - 0.5, 2, 5)); lastBell = now; }
  }

  $('#vol').oninput = () => { if (engine && engine.ctx) { engine.level = $('#vol').value / 100 * 0.9; engine.out.gain.setTargetAtTime(engine.level, engine.ctx.currentTime, 0.2); } };
  // Mood and length pickers.
  [['#pickMood', MOODS, 'mood'], ['#pickLength', LENGTHS, 'length']].forEach(([id, list, k]) => {
    const sel = $(id);
    Object.keys(list).forEach((v) => option(sel, v, list[v].label, pick[k]));
    sel.onchange = () => {
      pick[k] = sel.value;
      $('#pickNote').textContent = playing ? 'You’ll hear this from the next track.' : '';
      if (table) renderScore();
    };
  });
  $('#play').onclick = play;
  $('#stop').onclick = stop;

  // ---------- the TV ----------
  const cv = $('#tv'), g = cv.getContext('2d');
  const W = cv.width, H = cv.height;
  const PLOT = { x: 60, y: 110, w: W - 120, h: 320 };
  let card = null;
  const fd = new Uint8Array(1024);

  // Down-sample the trace column to one min/max pair per pixel column.
  let traceCache = { k: -2, pts: null };
  function trace() {
    if (shared) return shared.pts;
    const k = map.tempo != null ? map.tempo : map.mood;
    if (traceCache.k === k && traceCache.pts && traceCache.order === order) return traceCache.pts;
    const c = col(k);
    let pts = null;
    if (c && c.st) {
      const n = c.xs.length, np = Math.min(PLOT.w, n), lo = c.st.min, rg = (c.st.max - c.st.min) || 1;
      pts = [];
      for (let p = 0; p < np; p++) {
        const a = Math.floor(p * n / np), b = Math.max(a + 1, Math.floor((p + 1) * n / np));
        let mn = Infinity, mx = -Infinity;
        for (let i = a; i < b; i++) { const x = c.xs[i]; if (x != null) { if (x < mn) mn = x; if (x > mx) mx = x; } }
        pts.push(mn === Infinity ? null : [(mn - lo) / rg, (mx - lo) / rg]);
      }
    }
    traceCache = { k, pts, order };
    return pts;
  }

  function osd() {
    g.font = '30px VT323, monospace'; g.textBaseline = 'top';
    g.fillStyle = '#000'; g.fillText('CH 03', W - 112 + 2, 30 + 2);
    g.fillStyle = '#9CFFB0'; g.fillText('CH 03', W - 112, 30);
  }

  function drawBase(frac, live) {
    g.fillStyle = '#050608'; g.fillRect(0, 0, W, H);
    // Five faint staff lines behind the data: the timeline is also a score.
    g.strokeStyle = 'rgba(95,211,198,.10)'; g.lineWidth = 1;
    for (let i = 0; i < 5; i++) { const y = PLOT.y + 30 + i * (PLOT.h - 60) / 4; g.beginPath(); g.moveTo(PLOT.x, y); g.lineTo(PLOT.x + PLOT.w, y); g.stroke(); }
    const pts = table || shared ? trace() : null;
    if (pts) {
      // The line itself: played part in sodium, the rest in teal. Where rows outnumber pixels,
      // a faint band shows each pixel's min to max behind the line.
      const px = PLOT.w / Math.max(1, pts.length - 1), ph = live ? frac * (pts.length - 1) : pts.length;
      const X = (p) => PLOT.x + p * px, Y = (v) => PLOT.y + PLOT.h - v * PLOT.h;
      g.fillStyle = 'rgba(95,211,198,.16)';
      for (let p = 0; p < pts.length; p++) if (pts[p] && pts[p][1] - pts[p][0] > 0.01) g.fillRect(X(p) - 0.5, Y(pts[p][1]), Math.max(1, px), Y(pts[p][0]) - Y(pts[p][1]));
      g.lineWidth = 2; g.lineJoin = 'round';
      [['rgba(95,211,198,.7)', (p) => p >= ph - 1], ['#F2C744', (p) => p <= ph + 1]].forEach(([colr, keep]) => {
        g.strokeStyle = colr; g.beginPath(); let pen = false;
        for (let p = 0; p < pts.length; p++) {
          if (!pts[p] || !keep(p)) { pen = false; continue; }
          const y = Y((pts[p][0] + pts[p][1]) / 2);
          if (pen) g.lineTo(X(p), y); else { g.moveTo(X(p), y); pen = true; }
        }
        g.stroke();
      });
      // Rows that ring bells, as small magenta ticks above the line.
      g.fillStyle = 'rgba(224,106,154,.8)';
      bellList().forEach((o) => { const x = PLOT.x + o.x * PLOT.w; g.fillRect(x - 1, PLOT.y - 18, 2, 8); });
    } else {
      g.fillStyle = 'rgba(236,229,214,.55)'; g.font = '34px VT323, monospace'; g.textAlign = 'center'; g.textBaseline = 'middle';
      g.fillText(table || shared ? 'NO NUMBER COLUMN TO DRAW' : 'YOUR DATA GOES HERE', W / 2, PLOT.y + PLOT.h / 2);
      g.textAlign = 'left';
    }
    if (live) {
      const x = PLOT.x + frac * PLOT.w;
      g.fillStyle = 'rgba(255,221,110,.9)'; g.fillRect(x - 1, PLOT.y - 6, 2, PLOT.h + 12);
    }
    osd();
  }

  function drawIdle() {
    drawBase(0, false);
    g.fillStyle = 'rgba(156,150,140,.8)'; g.font = '26px VT323, monospace'; g.textBaseline = 'alphabetic';
    g.fillText(shared ? 'A SHARED SONG FOR YOU · PRESS PLAY' : table ? 'READY · PRESS PLAY' : 'A LITTLE MUSIC FROM YOUR DATA', PLOT.x, H - 60);
  }

  function frame() {
    if (!playing) return;
    if (document.hidden) { setTimeout(() => requestAnimationFrame(frame), 500); return; }
    const frac = playFrac(), now = performance.now();
    if (track) bells(frac);
    drawBase(frac, !!track);
    // Notes: a dot at the playhead, height by pitch, fading over two seconds.
    for (const n of notes) {
      const age = (now - n.t) / 2000; if (age > 1) continue;
      const x = PLOT.x + n.x * PLOT.w + age * 30, y = PLOT.y + PLOT.h - clamp((n.midi - 52) / 40, 0, 1) * PLOT.h;
      g.globalAlpha = 1 - age; g.fillStyle = n.hook ? '#FFDD6E' : '#5FD3C6';
      g.beginPath(); g.arc(x, y, n.hook ? 5 : 3.5, 0, Math.PI * 2); g.fill();
    }
    for (const r of rings) {
      const age = (now - r.t) / 2600; if (age > 1) continue;
      g.globalAlpha = (1 - age) * 0.8; g.strokeStyle = '#E06A9A'; g.lineWidth = 2;
      g.beginPath(); g.arc(PLOT.x + r.x * PLOT.w, PLOT.y + PLOT.h / 2, 12 + age * 90, 0, Math.PI * 2); g.stroke();
    }
    g.globalAlpha = 1;
    // Spectrum along the bottom: teal when quiet, sodium in the middle, magenta when loud.
    if (engine && engine.analyser) {
      engine.analyser.getByteFrequencyData(fd);
      const bars = 48, bw = (W - 120) / bars, base = H - 40;
      for (let b = 0; b < bars; b++) {
        const i = Math.floor(Math.pow(b / bars, 1.7) * 300) + 2, v = fd[i] / 255, h = v * 110;
        g.fillStyle = v > 0.72 ? '#E06A9A' : v > 0.45 ? '#F2C744' : '#5FD3C6';
        g.globalAlpha = 0.85; g.fillRect(60 + b * bw, base - h, bw - 3, h);
      }
      g.globalAlpha = 1;
    }
    // Title card at the start of each track.
    if (card) {
      const age = (now - card.t) / 1000, a = age < 1 ? age : age < 6 ? 1 : Math.max(0, 1 - (age - 6) / 1.2);
      if (a > 0) {
        g.globalAlpha = a; g.textBaseline = 'top';
        g.font = '24px VT323, monospace'; g.fillStyle = '#9C968C'; g.fillText(card.sub, 60, 34);
        g.font = '48px VT323, monospace'; g.fillStyle = '#000'; g.fillText(card.title.toUpperCase(), 62, 60); g.fillStyle = '#F2C744'; g.fillText(card.title.toUpperCase(), 60, 58);
        g.globalAlpha = 1;
      } else card = null;
    }
    requestAnimationFrame(frame);
  }

  // ---------- saving a track as WAV ----------
  // The mix is copied off the engine's compressor (before the volume control) for each track, from its first
  // bar to a second after its last, as 16-bit stereo in this tab's memory. Only the track playing now and the
  // last finished one are kept. Nothing is written anywhere until the visitor presses Save, and then only to
  // their own device.
  let recs = [];
  const TAIL = 1;
  function recorder(me) {
    recs = [];
    const c = me.ctx; if (!c || !c.createScriptProcessor || !me.comp) return;
    const proc = c.createScriptProcessor(4096, 2, 2), sink = c.createGain();
    sink.gain.value = 0;
    me.comp.connect(proc); proc.connect(sink); sink.connect(c.destination);
    me.recProc = proc;
    const i16 = (f, from) => { const o = new Int16Array(f.length - from); for (let i = from; i < f.length; i++) { const x = Math.max(-1, Math.min(1, f[i])); o[i - from] = x < 0 ? x * 32768 : x * 32767; } return o; };
    proc.onaudioprocess = (e) => {
      if (engine !== me) return;
      const sec = me.sec;
      if (sec && !recs.some((rc) => rc.start === sec.startTime)) {
        recs.push({ start: sec.startTime, end: sec.startTime + sec.totalBars * me.barSec, title: sec.title, L: [], R: [], frames: 0, full: false, want: false });
      }
      const b = e.inputBuffer, sr = b.sampleRate, t = e.playbackTime, n = b.length;
      const l = b.getChannelData(0), r = b.numberOfChannels > 1 ? b.getChannelData(1) : l;
      let changed = false;
      for (const rc of recs) {
        if (rc.full) continue;
        if (t + n / sr > rc.start && t < rc.end + TAIL) {
          const from = rc.frames ? 0 : clamp(Math.round((rc.start - t) * sr), 0, n - 1);
          rc.L.push(i16(l, from)); rc.R.push(i16(r, from)); rc.frames += n - from; rc.rate = sr;
        }
        if (t >= rc.end + TAIL && rc.frames) { rc.full = true; changed = true; if (rc.want) saveRec(rc); }
      }
      if (changed) {
        const last = recs.filter((rc) => rc.full).pop();
        recs = recs.filter((rc) => !rc.full || rc === last);
        saveButton();
      }
    };
  }
  // The recording for the track you hear now, or after a stop, the last one that played to the end.
  function saveTarget() {
    if (track) return recs.find((rc) => Math.abs(rc.start - track.startTime) < 0.01) || null;
    return recs.filter((rc) => rc.full).pop() || null;
  }
  function saveButton() {
    const b = $('#save'), rc = saveTarget();
    b.disabled = !rc || (rc.want && !rc.full);
    b.textContent = rc && rc.want && !rc.full ? 'Saving when this track ends…' : !track && rc ? '⬇ Save the last full track as WAV' : '⬇ Save this track as WAV';
  }
  function saveRec(rc) {
    rc.want = false;
    const ch = 2, rate = rc.rate || 44100, bytes = rc.frames * ch * 2;
    const h = new DataView(new ArrayBuffer(44));
    const str = (o, x) => { for (let i = 0; i < x.length; i++) h.setUint8(o + i, x.charCodeAt(i)); };
    str(0, 'RIFF'); h.setUint32(4, 36 + bytes, true); str(8, 'WAVE'); str(12, 'fmt ');
    h.setUint32(16, 16, true); h.setUint16(20, 1, true); h.setUint16(22, ch, true); h.setUint32(24, rate, true);
    h.setUint32(28, rate * ch * 2, true); h.setUint16(32, ch * 2, true); h.setUint16(34, 16, true); str(36, 'data'); h.setUint32(40, bytes, true);
    const parts = [h.buffer];
    rc.L.forEach((L, k) => { const R = rc.R[k], o = new Int16Array(L.length * 2); for (let i = 0; i < L.length; i++) { o[2 * i] = L[i]; o[2 * i + 1] = R[i]; } parts.push(o.buffer); });
    const blob = new Blob(parts, { type: 'audio/wav' });
    const name = 'slow-telemetry-' + (String(rc.title || 'track').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'track') + '.wav';
    const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 60000);
    $('#saveNote').textContent = `Saved ${name} (${(blob.size / 1048576).toFixed(0)} MB) to your downloads. It holds only sound, not your data.`;
    saveButton();
  }
  $('#save').onclick = () => {
    const rc = saveTarget(); if (!rc) return;
    if (rc.full) { saveRec(rc); return; }
    rc.want = true;
    $('#saveNote').textContent = 'You\'ll find the file in your downloads when this track ends. Keep the page open until then.';
    saveButton();
  };

  // ---------- share links ----------
  // A link holds one track's settings and a rough outline of the line (96 points, 64 heights) after #song=.
  // The part after # never leaves the browser, so the site's host doesn't see it either. No column names,
  // values or file contents go in it.
  let shared = null;
  const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
  const TRACE_POINTS = 96, MAX_BELLS = 40;
  function b64url(str) {
    const bytes = new TextEncoder().encode(str); let out = '';
    for (let i = 0; i < bytes.length; i += 3) {
      const n = (bytes[i] << 16) | ((bytes[i + 1] || 0) << 8) | (bytes[i + 2] || 0), left = bytes.length - i;
      out += B64[(n >> 18) & 63] + B64[(n >> 12) & 63] + (left > 1 ? B64[(n >> 6) & 63] : '') + (left > 2 ? B64[n & 63] : '');
    }
    return out;
  }
  function unb64url(s) {
    const bytes = [];
    for (let i = 0; i < s.length; i += 4) {
      const q = [0, 1, 2, 3].map((k) => (i + k < s.length ? B64.indexOf(s[i + k]) : 0));
      if (q.some((x) => x < 0)) throw new Error('bad link');
      const n = (q[0] << 18) | (q[1] << 12) | (q[2] << 6) | q[3];
      bytes.push((n >> 16) & 255); if (i + 2 < s.length) bytes.push((n >> 8) & 255); if (i + 3 < s.length) bytes.push(n & 255);
    }
    return new TextDecoder().decode(new Uint8Array(bytes));
  }

  function makeLink() {
    const L = lastShare, p = L && L.p; if (!p) return null;
    const pts = trace() || [];
    let tr = '';
    for (let i = 0; i < TRACE_POINTS && pts.length; i++) {
      const v = pts[Math.floor(i * pts.length / TRACE_POINTS)];
      tr += v ? B64[clamp(Math.round((v[0] + v[1]) / 2 * 63), 0, 63)] : '.';
    }
    const be = bellList().slice().sort((a, b) => b.z - a.z).slice(0, MAX_BELLS)
      .map((o) => [Math.round(clamp(o.x, 0, 1) * 999), Math.round(clamp(o.z, 0, 9.9) * 10)]);
    const o = {
      v: 1, s: p.style, b: p.bpm, k: p.key, m: p.mood === 'dark' ? 0 : 1, mk: L.mk, t: p.toneHz, a: +p.air.toFixed(3), d: +p.density.toFixed(3),
      p: p.padHz, sd: ((p.seed || 1) + L.idx * 7919) >>> 0, r: p.rain ? 1 : 0, f: p.feel ? [p.feel.sky, p.feel.breeze] : 0,
      w: p.swingScale || 1, L: p.lengthSec || 0, av: L.avoid || [], tr, be,
    };
    return location.origin + location.pathname + '#song=' + b64url(JSON.stringify(o));
  }

  // Reads a link someone else made, so every value is checked before it reaches the engine.
  function readShare() {
    const m = /^#song=([A-Za-z0-9_-]{16,4000})$/.exec(location.hash || '');
    if (!m) return null;
    let o;
    try { o = JSON.parse(unb64url(m[1])); } catch (e) { return null; }
    const num = (x, lo, hi) => (typeof x === 'number' && isFinite(x) && x >= lo && x <= hi ? x : null);
    if (!o || o.v !== 1 || !M.STYLE_ORDER.includes(o.s)) return null;
    const v = { s: o.s, b: num(o.b, 40, 140), k: num(o.k, 0, 11), t: num(o.t, 800, 6000), a: num(o.a, 0, 1), d: num(o.d, 0.25, 0.75),
      p: num(o.p, 300, 1500), sd: num(o.sd, 0, 4294967295), w: num(o.w, 0.5, 1.5), L: num(o.L, 0, 400) };
    if (Object.values(v).some((x) => x === null) || !Number.isInteger(v.k)) return null;
    v.m = o.m === 0 ? 'dark' : 'bright';
    v.r = o.r === 1;
    v.mk = typeof o.mk === 'string' && Object.prototype.hasOwnProperty.call(MOODS, o.mk) ? o.mk : 'data';
    v.f = Array.isArray(o.f) && o.f.length === 2 && o.f.every((x) => num(x, 0, 1) !== null) ? { sky: o.f[0], breeze: o.f[1] } : null;
    v.av = Array.isArray(o.av) ? o.av.filter((x) => typeof x === 'string' && x.length <= 300 && /^[A-Za-z0-9#|.+-]*$/.test(x)).slice(0, 4) : [];
    const tr = typeof o.tr === 'string' ? o.tr.slice(0, TRACE_POINTS) : '';
    v.pts = tr.length >= 2 ? [...tr].map((ch) => { const q = B64.indexOf(ch); return q < 0 ? null : [q / 63, q / 63]; }) : null;
    v.be = (Array.isArray(o.be) ? o.be : []).slice(0, MAX_BELLS)
      .filter((x) => Array.isArray(x) && num(x[0], 0, 999) !== null && num(x[1], 0, 99) !== null)
      .map((x) => ({ x: x[0] / 999, z: x[1] / 10 }));
    return v;
  }

  function sharedParams() {
    const v = shared, S = M.STYLES[v.s];
    return {
      bpm: Math.round(v.b), key: v.k, keyName: KEY_NAMES[v.k], keyFrom: '', mood: v.m,
      moodName: v.mk === 'data' ? 'from their data' : MOODS[v.mk].label.toLowerCase(),
      feel: v.f || undefined, swingScale: v.w, lengthSec: v.L || undefined,
      drums: v.s !== 'ambient', drumReason: v.s === 'ambient' ? 'ambient, no drums' : 'drums on',
      toneHz: Math.round(v.t), air: v.a, blank: 0, density: v.d, padHz: Math.round(v.p),
      seed: v.sd, style: v.s, styleName: v.r ? 'RAINY DAY' : S.name, rain: v.r, bpmRange: S.bpm,
      bellCount: v.be.length, avoid: v.av,
    };
  }

  function enterShared() {
    stop();
    lastShare = null; $('#shareUrl').hidden = true; $('#shareNote').textContent = '';
    recs = []; $('#saveNote').textContent = ''; saveButton();
    $('#sharedNote').hidden = false; $('#picks').hidden = true;
    ['#step2', '#step3'].forEach((id) => { $(id).hidden = true; });
    $('#step4').hidden = false;
    $('#play').disabled = false;
    $('#play').textContent = '▶ Play this shared song';
    $('#npTitle').textContent = 'A shared song';
    $('#npMeta').textContent = 'Press play whenever you\'re ready to listen. The retro TV draws the outline of their line as it plays.';
    $('#npDl').textContent = '';
    drawIdle();
    $('#step4').scrollIntoView({ behavior: 'smooth', block: 'start' });
  }
  function leaveShared() {
    shared = null;
    if (/^#song=/.test(location.hash)) history.replaceState(null, '', location.pathname + location.search);
    $('#sharedNote').hidden = true; $('#picks').hidden = false;
    $('#play').textContent = '▶ Play your data';
  }

  $('#share').onclick = () => {
    const url = makeLink(); if (!url) return;
    const box = $('#shareUrl'); box.value = url; box.hidden = false; box.focus(); box.select();
    const done = (ok) => { $('#shareNote').textContent = (ok ? 'Link copied. ' : 'Copy the link above. ') + 'Anyone who opens it hears this track. It holds the track’s settings and a rough outline of your line, not your file.'; };
    if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(url).then(() => done(true), () => done(false));
    else done(false);
  };
  window.addEventListener('hashchange', () => { const v = readShare(); if (v) { shared = v; enterShared(); } });

  // ---------- inputs ----------
  $('#file').onchange = (e) => loadFile(e.target.files[0]);
  const drop = $('#drop');
  ['dragenter', 'dragover'].forEach((ev) => drop.addEventListener(ev, (e) => { e.preventDefault(); drop.classList.add('over'); }));
  ['dragleave', 'drop'].forEach((ev) => drop.addEventListener(ev, (e) => { e.preventDefault(); drop.classList.remove('over'); }));
  drop.addEventListener('drop', (e) => loadFile(e.dataTransfer.files[0]));
  window.addEventListener('dragover', (e) => e.preventDefault());
  window.addEventListener('drop', (e) => e.preventDefault());

  // A made-up example, clearly labelled: a year of a corner café.
  $('#sample').onclick = () => {
    let s = 7;
    const r = () => { s ^= s << 13; s >>>= 0; s ^= s >>> 17; s ^= s << 5; s >>>= 0; return s / 4294967296; };
    const days = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
    const lines = ['date,weekday,cups_sold,pastries,outside_temp_f,rainy,note'];
    for (let d = 0; d < 365; d++) {
      const t = new Date(Date.UTC(2025, 0, 1 + d)), wd = (t.getUTCDay() + 6) % 7;
      const temp = Math.round(52 + 24 * Math.sin((d - 105) / 365 * 2 * Math.PI) + (r() - 0.5) * 10);
      const rainy = r() < 0.22;
      let cups = Math.round(140 + d * 0.12 + (wd >= 5 ? 55 : 0) - (rainy ? 25 : 0) - Math.max(0, temp - 75) * 2 + (r() - 0.5) * 30);
      let note = '';
      if (d === 72) { cups += 160; note = 'street fair'; }
      if (d === 300) { cups += 140; note = 'marathon'; }
      if (d === 358) { cups -= 110; note = 'closed early'; }
      const pastries = r() < 0.03 ? '' : Math.round(cups * (0.32 + r() * 0.1));
      lines.push([t.toISOString().slice(0, 10), days[wd], cups, pastries, temp, rainy ? 'yes' : 'no', note].join(','));
    }
    loadText(lines.join('\n'), 'made-up-cafe-year.csv (an invented example)');
  };

  shared = readShare();
  if (shared) enterShared(); else drawIdle();
  if (document.fonts) document.fonts.ready.then(() => { if (!playing) drawIdle(); });
})();
