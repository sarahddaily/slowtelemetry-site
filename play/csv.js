/* Slow Telemetry: play your data. CSV reading, column type detection and the summary
 * numbers the music is steered by. Runs entirely in the browser; nothing is uploaded.
 * Pure functions, no DOM, so tools/test-play.mjs can run them in Node.
 */
(function (root) {
  'use strict';

  const MAX_ROWS = 100000;

  // ---------- parsing ----------
  // Guess the delimiter from the first few lines: comma, semicolon, tab or pipe.
  function sniffDelimiter(text) {
    const lines = text.split(/\r?\n/, 12).filter((l) => l.trim());
    let best = ',', bestScore = -1;
    for (const d of [',', ';', '\t', '|']) {
      const counts = lines.map((l) => splitLine(l, d).length);
      if (!counts.length || counts[0] < 2) continue;
      const same = counts.filter((c) => c === counts[0]).length;
      const score = same * 100 + counts[0];
      if (score > bestScore) { bestScore = score; best = d; }
    }
    return best;
  }
  function splitLine(line, d) { return parseRows(line, d, 2)[0] || []; }

  // RFC 4180-style parser: quoted fields, doubled quotes, newlines inside quotes.
  function parseRows(text, d, limit) {
    const rows = []; let row = [], f = '', q = false, i = 0;
    const n = text.length;
    while (i < n) {
      const ch = text[i];
      if (q) {
        if (ch === '"') { if (text[i + 1] === '"') { f += '"'; i += 2; continue; } q = false; i++; continue; }
        f += ch; i++; continue;
      }
      if (ch === '"' && f === '') { q = true; i++; continue; }
      if (ch === d) { row.push(f); f = ''; i++; continue; }
      if (ch === '\n' || ch === '\r') {
        row.push(f); f = ''; rows.push(row); row = [];
        if (ch === '\r' && text[i + 1] === '\n') i++;
        i++;
        if (rows.length >= limit) return rows;
        continue;
      }
      f += ch; i++;
    }
    if (f !== '' || row.length) { row.push(f); rows.push(row); }
    return rows;
  }

  function parseCSV(text) {
    text = String(text).replace(/^﻿/, '');
    const delimiter = sniffDelimiter(text);
    let rows = parseRows(text, delimiter, MAX_ROWS + 2).filter((r) => r.some((c) => c.trim() !== ''));
    if (!rows.length) return { headers: [], rows: [], delimiter, truncated: false };
    const truncated = rows.length > MAX_ROWS + 1;
    // Header row: use it if it looks like labels (mostly non-numeric), else name the columns.
    const first = rows[0];
    const looksHeader = first.filter((c) => c.trim() && toNumber(c, false) === null).length >= Math.ceil(first.length / 2);
    const width = Math.max(...rows.slice(0, 200).map((r) => r.length));
    const headers = [];
    for (let k = 0; k < width; k++) {
      let h = looksHeader ? String(first[k] || '').trim() : '';
      if (!h) h = 'column ' + (k + 1);
      let name = h, m = 2;
      while (headers.includes(name)) name = h + ' (' + m++ + ')';
      headers.push(name);
    }
    const body = (looksHeader ? rows.slice(1) : rows).slice(0, MAX_ROWS);
    return { headers, rows: body.map((r) => headers.map((_, k) => (r[k] == null ? '' : String(r[k]).trim()))), delimiter, truncated };
  }

  // ---------- values ----------
  const BLANK = /^(|na|n\/a|nan|null|none|-|—|\?)$/i;
  const isBlank = (v) => BLANK.test(String(v).trim());

  // Numbers: 1,234.5  $12  -4%  (300)  1.2e3  and, when commaDecimal, 1.234,5
  function toNumber(v, commaDecimal) {
    let s = String(v).trim();
    if (!s) return null;
    let neg = false;
    if (/^\(.*\)$/.test(s)) { neg = true; s = s.slice(1, -1); }
    s = s.replace(/^[+]/, '').replace(/[$€£¥%\s]/g, '').replace(/(usd|eur|gbp|kg|km|mi|°[cf]?|ft|m)$/i, '');
    if (commaDecimal) s = s.replace(/\.(?=\d{3}(\D|$))/g, '').replace(',', '.');
    else s = s.replace(/,(?=\d{3}(\D|$))/g, '');
    if (!/^-?(\d+\.?\d*|\.\d+)(e[+-]?\d+)?$/i.test(s)) return null;
    const x = parseFloat(s);
    return Number.isFinite(x) ? (neg ? -x : x) : null;
  }

  const MONTHS = /^(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.?$/i;
  // Dates: ISO (2024-03-01, with or without a time), 3/1/2024 (US order, or day first when dayFirst is set),
  // 2024/03/01, "Mar 1 2024", "1 March 2024", "2024-03" and "Mar 2024".
  function toDate(v, dayFirst) {
    const s = String(v).trim();
    if (!s || s.length > 40) return null;
    let m;
    if ((m = s.match(/^(\d{4})-(\d{1,2})(?:-(\d{1,2}))?(?:[T ](\d{1,2}):(\d{2})(?::(\d{2}))?(?:\.\d+)?(Z|[+-]\d{2}:?\d{2})?)?$/))) {
      const t = Date.UTC(+m[1], +m[2] - 1, m[3] ? +m[3] : 1, m[4] ? +m[4] : 0, m[5] ? +m[5] : 0, m[6] ? +m[6] : 0);
      return +m[2] >= 1 && +m[2] <= 12 ? t : null;
    }
    if ((m = s.match(/^(\d{4})\/(\d{1,2})\/(\d{1,2})$/))) return Date.UTC(+m[1], +m[2] - 1, +m[3]);
    if ((m = s.match(/^(\d{1,2})[\/.-](\d{1,2})[\/.-](\d{2}|\d{4})(?:\s+(\d{1,2}):(\d{2}))?$/))) {
      let a = +m[1], b = +m[2], y = +m[3]; if (y < 100) y += y < 50 ? 2000 : 1900;
      const [mo, da] = a > 12 || (dayFirst && b <= 12) ? [b, a] : [a, b];
      if (mo < 1 || mo > 12 || da < 1 || da > 31) return null;
      return Date.UTC(y, mo - 1, da, m[4] ? +m[4] : 0, m[5] ? +m[5] : 0);
    }
    const words = s.replace(/,/g, ' ').split(/\s+/);
    if (words.some((w) => MONTHS.test(w)) && /\d{4}/.test(s)) { const t = Date.parse(s.replace(/(\d)(st|nd|rd|th)\b/g, '$1')); return Number.isFinite(t) ? t : null; }
    return null;
  }
  const BOOL_T = /^(true|yes|y|t)$/i, BOOL_F = /^(false|no|n|f)$/i;

  // ---------- personal information ----------
  // Columns that look like they identify a person. Their values are never shown on the page,
  // never used by the music, and (like everything else) never leave the browser.
  const PII_NAME = /(^|[^a-z])(e-?mail|phone|mobile|cell[\s_-]?phone|telephone|tel|fax|ssn|social[\s_-]?security|national[\s_-]?(id|insurance)|passport|driver'?s?[\s_-]?licen[cs]e|dob|date[\s_-]?of[\s_-]?birth|birth[\s_-]?(date|day)|(first|last|full|middle|given|family|maiden|customer|client|contact|employee|patient|user|member|student)[\s_-]?name|surname|street|address|postcode|postal[\s_-]?code|zip([\s_-]?code)?|ip[\s_-]?(address|addr)|card[\s_-]?(number|no|num)|cc[\s_-]?(number|num)|iban|account[\s_-]?(number|no|num)|routing|tax[\s_-]?id|mrn|medical[\s_-]?record|password|username)([^a-z]|$)/i;
  const PII_EXACT = /^(name|names|person|login)$/i;
  function luhn(digits) {
    let sum = 0, alt = false;
    for (let i = digits.length - 1; i >= 0; i--) { let d = +digits[i]; if (alt) { d *= 2; if (d > 9) d -= 9; } sum += d; alt = !alt; }
    return sum % 10 === 0;
  }
  const PII_VALUES = [
    ['email addresses', (v) => /^[^\s@,;]+@[^\s@,;]+\.[a-z]{2,}$/i.test(v)],
    ['US Social Security numbers', (v) => /^\d{3}-\d{2}-\d{4}$/.test(v)],
    ['card numbers', (v) => { const d = v.replace(/[\s-]/g, ''); return /^\d{13,19}$/.test(d) && !/^0+$/.test(d) && luhn(d); }],
    ['phone numbers', (v) => /^\+?[\d\s().-]{7,20}$/.test(v) && /[\s().+-]/.test(v) && (v.match(/\d/g) || []).length >= 9 && (v.match(/\d/g) || []).length <= 15 && toDate(v) === null && !/^-?\d{1,3}([ .,]\d{3})+([.,]\d+)?$/.test(v) && !/^-?\d+\.\d+$/.test(v)],
    ['IP addresses', (v) => /^\d{1,3}(\.\d{1,3}){3}$/.test(v)],
  ];
  function personal(name, sample) {
    for (const [what, test] of PII_VALUES) {
      const hit = sample.filter((v) => test(v.trim())).length / sample.length;
      if (hit >= 0.3) return `looks like ${what}`;
    }
    if (PII_NAME.test(name) || PII_EXACT.test(name.trim())) return 'the column name suggests personal details';
    return null;
  }

  // ---------- detection ----------
  // Types: personal, number, date, category, boolean, id, text, empty.
  function detectColumn(name, values) {
    const vals = values.filter((v) => !isBlank(v));
    const missing = values.length - vals.length;
    const base = { name, missing, count: values.length };
    if (!vals.length) return Object.assign(base, { type: 'empty', why: 'every cell is blank' });
    const sample = vals.length > 5000 ? vals.filter((_, i) => i % Math.ceil(vals.length / 5000) === 0) : vals;
    const distinct = new Set(vals).size;
    const share = (fn) => sample.filter(fn).length / sample.length;
    const pii = personal(name, sample);
    if (pii) return Object.assign(base, { type: 'personal', distinct, flagged: true, why: pii + ', so it is hidden and not used' });

    const isBool = distinct <= 2 && share((v) => BOOL_T.test(v) || BOOL_F.test(v)) === 1;
    if (isBool) return Object.assign(base, { type: 'boolean', distinct, why: 'only yes/no or true/false values' });

    const commaDecimal = share((v) => /^-?\d+,\d+$/.test(v.trim())) > 0.5 || share((v) => /^-?\d{1,3}(\.\d{3})+(,\d+)?$/.test(v.trim())) > 0.5;
    const numShare = share((v) => toNumber(v, commaDecimal) !== null);
    const yearLike = /year|^yr$|^fy/i.test(name) && share((v) => /^(1[5-9]|20)\d{2}$/.test(v.trim())) > 0.9;
    if (yearLike) return Object.assign(base, { type: 'date', distinct, why: 'four-digit years in a column named like a year', yearOnly: true });
    // Day-first (25/12/2023, 01.03.2024) when any value's first part is over 12, or dots separate the parts.
    const dayFirst = sample.some((v) => { const m = v.trim().match(/^(\d{1,2})([\/.-])\d{1,2}\2\d{2,4}/); return m && (+m[1] > 12 || m[2] === '.'); });
    const dateShare = share((v) => toDate(v, dayFirst) !== null);
    if (dateShare >= 0.9 && dateShare >= numShare) return Object.assign(base, { type: 'date', distinct, dayFirst, why: `${Math.round(dateShare * 100)}% of cells read as dates${dayFirst ? ', day first' : ''}` });
    if (numShare >= 0.9) {
      const ints = share((v) => /^\d+$/.test(v.trim()));
      if (distinct === vals.length && ints === 1 && vals.length > 20 && /(^|[^a-z])(id|key|no|number|#|index)([^a-z]|$)/i.test(name))
        return Object.assign(base, { type: 'id', distinct, why: 'unique whole numbers in an ID-like column' });
      if (distinct <= 2 && sample.every((v) => /^[01]$/.test(v.trim()))) return Object.assign(base, { type: 'boolean', distinct, why: 'only 0 and 1' });
      return Object.assign(base, { type: 'number', distinct, commaDecimal, why: `${Math.round(numShare * 100)}% of cells are numbers` });
    }
    const avgLen = sample.reduce((a, v) => a + v.length, 0) / sample.length;
    if (distinct === vals.length && vals.length > 20 && avgLen < 40) return Object.assign(base, { type: 'id', distinct, why: 'every value is different' });
    if (distinct <= Math.max(24, vals.length * 0.05) && avgLen < 40) return Object.assign(base, { type: 'category', distinct, why: `${distinct} repeating values` });
    return Object.assign(base, { type: 'text', distinct, why: avgLen >= 40 ? 'long free text' : 'many different words' });
  }

  function detectAll(table) {
    return table.headers.map((h, k) => detectColumn(h, table.rows.map((r) => r[k])));
  }

  // ---------- reading a column for the music ----------
  // A column as a numeric series in row order (the caller sorts rows by a date column first).
  function series(table, k, col) {
    const out = new Array(table.rows.length);
    for (let i = 0; i < table.rows.length; i++) {
      const v = table.rows[i][k];
      let x = null;
      if (!isBlank(v)) {
        if (col.type === 'number') x = toNumber(v, col.commaDecimal);
        else if (col.type === 'date') x = col.yearOnly ? +v : toDate(v, col.dayFirst);
        else if (col.type === 'boolean') x = BOOL_T.test(v) || v.trim() === '1' ? 1 : 0;
      }
      out[i] = x;
    }
    return out;
  }

  // Summary numbers of a series, each 0..1 where possible.
  function stats(xs) {
    const v = xs.filter((x) => x !== null && Number.isFinite(x));
    if (v.length < 2) return null;
    const n = v.length;
    let min = Infinity, max = -Infinity, sum = 0;
    for (const x of v) { if (x < min) min = x; if (x > max) max = x; sum += x; }
    const mean = sum / n, range = max - min || 1;
    let ss = 0, step = 0;
    for (let i = 0; i < n; i++) { ss += (v[i] - mean) ** 2; if (i) step += Math.abs(v[i] - v[i - 1]); }
    const sd = Math.sqrt(ss / n);
    const sorted = v.slice().sort((a, b) => a - b), median = sorted[Math.floor(n / 2)];
    // Least-squares slope over the row index, as the change across the whole file relative to the range.
    let sx = 0, sy = 0, sxy = 0, sxx = 0;
    for (let i = 0; i < n; i++) { sx += i; sy += v[i]; sxy += i * v[i]; sxx += i * i; }
    const slope = (n * sxy - sx * sy) / (n * sxx - sx * sx || 1);
    const trend = Math.max(-1, Math.min(1, (slope * (n - 1)) / range));
    return {
      n, min, max, mean, median, sd,
      jump: Math.min(1, (step / (n - 1)) / range * 4), // how jumpy, row to row
      spread: Math.min(1, (sd / range) * 2.5),          // how spread out
      level: (median - min) / range,                    // where the middle sits
      end: (v[n - 1] - min) / range,                    // where it finishes
      trend,                                            // -1 falling .. +1 rising
    };
  }

  // Rows that stand out: more than 2.5 standard deviations from the mean. Returns row indices.
  function outliers(xs, st, cap) {
    if (!st || !st.sd) return [];
    const hits = [];
    for (let i = 0; i < xs.length; i++) {
      const x = xs[i];
      if (x !== null && Math.abs(x - st.mean) / st.sd > 2.5) hits.push({ i, z: Math.abs(x - st.mean) / st.sd });
    }
    hits.sort((a, b) => b.z - a.z);
    return hits.slice(0, cap || 60).sort((a, b) => a.i - b.i);
  }

  // The most common value of a column (for the key).
  function mode(table, k) {
    const c = new Map();
    for (const r of table.rows) { const v = r[k]; if (!isBlank(v)) c.set(v, (c.get(v) || 0) + 1); }
    let best = null, bn = 0;
    for (const [v, n] of c) if (n > bn) { best = v; bn = n; }
    return best;
  }

  // FNV-1a: a stable fingerprint, so the same file always plays the same song.
  function hash(str) {
    let h = 0x811c9dc5;
    for (let i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 0x01000193); }
    return h >>> 0;
  }

  root.STPlayData = { personal, parseCSV, detectAll, detectColumn, toNumber, toDate, isBlank, series, stats, outliers, mode, hash, MAX_ROWS };
})(typeof window !== 'undefined' ? window : globalThis);
