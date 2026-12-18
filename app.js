/* Park clock: logic (pure functions, tested by tests.js) and UI. */
'use strict';

/* ---------- Rates and defaults ---------- */

const MIN = 60000;
const DAY_MIN = 1440;

const DEFAULT_RATES = {
  tiers: [{ max: 60, price: 9 }, { max: 120, price: 11 }, { max: 1440, price: 13 }],
  day: 13, // price of each extra started day after the last tier
};

const DEFAULT_SETTINGS = {
  rates: DEFAULT_RATES,
  warn: 15,          // minutes before a price increase the warning turns white
  autoClear: 30,     // seconds without taps; 0 = off
  lang: 'both',      // customer view: both | en | es
  weight: 100,       // clock and fee weight: 100 | 300 | 600
  daylight: false,
  start: 'clock',    // clock | checker | standby
  keepOn: true,
  dim: true,
  dimStart: 22 * 60, // minutes after midnight
  dimEnd: 6 * 60,
  drift: true,
};

/* ---------- Pure functions ---------- */

// Fee for minutes parked. Tiers in order; after the last tier, each started
// 24-hour period adds the per-day price.
function fee(minutes, rates) {
  rates = rates || DEFAULT_RATES;
  for (const t of rates.tiers) if (minutes <= t.max) return t.price;
  const last = rates.tiers[rates.tiers.length - 1];
  return last.price + rates.day * Math.ceil((minutes - last.max) / DAY_MIN);
}

function truncMinute(d) {
  const x = new Date(d.getTime());
  x.setSeconds(0, 0);
  return x;
}

// Current minute minus entry minute, from real timestamps (DST-safe).
function minutesParked(entry, now) {
  return Math.round((truncMinute(now) - truncMinute(entry)) / MIN);
}

function daysBetween(a, b) { // calendar days from a to b
  const da = new Date(a.getFullYear(), a.getMonth(), a.getDate());
  const db = new Date(b.getFullYear(), b.getMonth(), b.getDate());
  return Math.round((db - da) / (DAY_MIN * MIN));
}

function atClock(base, daysBack, h24, m) {
  return new Date(base.getFullYear(), base.getMonth(), base.getDate() - daysBack, h24, m, 0, 0);
}

// Turn typed digits into an entry moment.
// digits: '9' = 9:00, '135' = 1:35, '1135' = 11:35.
// ampm: null = smart (most recent past moment), 'AM' or 'PM' = forced.
// dayOffset: extra whole days back (the day button).
// Returns null for no digits, { valid:false } for a bad time, else
// { valid, date, ampm, daysAgo, hour, minute }.
function resolveEntry(digits, now, ampm, dayOffset) {
  digits = String(digits || '').replace(/\D/g, '').slice(0, 4);
  if (!digits) return null;
  let h, m;
  if (digits.length <= 2) { h = +digits; m = 0; }
  else { h = +digits.slice(0, -2); m = +digits.slice(-2); }
  if (h < 1 || h > 12 || m > 59) return { valid: false, hour: h, minute: m };
  const h12 = h % 12;
  const options = ampm === 'AM' ? [h12] : ampm === 'PM' ? [h12 + 12] : [h12, h12 + 12];
  let best = null;
  for (let back = 0; back <= 1; back++) {
    for (const h24 of options) {
      const c = atClock(now, back, h24, m);
      if (c <= now && (!best || c > best)) best = c;
    }
  }
  const off = Math.max(0, dayOffset | 0);
  const date = off ? atClock(best, off, best.getHours(), m) : best;
  return {
    valid: true, date, hour: h, minute: m,
    ampm: date.getHours() >= 12 ? 'PM' : 'AM',
    daysAgo: daysBetween(date, now),
  };
}

// The next minute count at which the fee goes up, with the new fee and the
// moment it happens.
function nextIncrease(entry, now, rates) {
  rates = rates || DEFAULT_RATES;
  const m = minutesParked(entry, now);
  const cur = fee(m, rates);
  const last = rates.tiers[rates.tiers.length - 1];
  let b = m;
  for (let i = 0; i < 400; i++) {
    const tier = rates.tiers.find((t) => b <= t.max);
    b = tier ? tier.max : last.max + DAY_MIN * Math.ceil((b - last.max) / DAY_MIN);
    const f = fee(b + 1, rates);
    if (f > cur) {
      const at = new Date(truncMinute(entry).getTime() + (b + 1) * MIN);
      return { fee: f, at, minutesLeft: Math.round((at - truncMinute(now)) / MIN) };
    }
    b = b + 1;
  }
  return null;
}

function change(feeAmount, paid) {
  return paid >= feeAmount ? paid - feeAmount : null;
}

// Up to three bills that cover the fee.
function paidOptions(feeAmount) {
  return [10, 20, 50, 100].filter((b) => b >= feeAmount).slice(0, 3);
}

// Entry-time windows for each price: [$tier1, $tier2, $tier3, day 2, day 3].
function windows(now, rates) {
  rates = rates || DEFAULT_RATES;
  const t = rates.tiers, L = t[t.length - 1].max;
  const ranges = [];
  let lo = 0;
  for (const tier of t) { ranges.push([lo, tier.max]); lo = tier.max + 1; }
  ranges.push([L + 1, L + DAY_MIN], [L + DAY_MIN + 1, L + 2 * DAY_MIN]);
  const n = truncMinute(now).getTime();
  return ranges.map(([a, b]) => ({
    fee: fee(b, rates), loMin: a, hiMin: b,
    from: new Date(n - b * MIN), to: new Date(n - a * MIN),
  }));
}

function formatTime(d) {
  let h = d.getHours() % 12; if (h === 0) h = 12;
  return h + ':' + String(d.getMinutes()).padStart(2, '0') + ' ' + (d.getHours() >= 12 ? 'PM' : 'AM');
}

// "5:17 PM", "Yest. 5:17 PM" or "12/15 5:17 PM". lower = landscape style.
function formatWhen(d, now, lower) {
  const days = daysBetween(d, now);
  const t = formatTime(d);
  if (days === 0) return t;
  if (days === 1) return (lower ? 'yest. ' : 'Yest. ') + t;
  return (d.getMonth() + 1) + '/' + d.getDate() + ' ' + t;
}

function formatDuration(min) {
  const d = Math.floor(min / DAY_MIN), h = Math.floor((min % DAY_MIN) / 60), m = min % 60;
  return (d ? d + ' d ' : '') + h + ' h ' + m + ' min';
}

function hoursLabel(min) {
  if (min % DAY_MIN === 0 && min >= DAY_MIN * 2) return (min / DAY_MIN) + ' days';
  const h = min / 60;
  return (Number.isInteger(h) ? h : +h.toFixed(2)) + (h === 1 ? ' hour' : ' hours');
}

function tierLabels(rates) {
  const t = rates.tiers, L = t[t.length - 1].max;
  const out = [];
  let prev = 0;
  t.forEach((tier, i) => {
    const hi = hoursLabel(tier.max);
    out.push(i === 0 ? 'Up to ' + hi : hoursLabel(prev).replace(/ hours?$/, '') + ' to ' + hi);
    prev = tier.max;
  });
  const lastH = L / 60;
  const day1 = L === DAY_MIN ? '1 to 2 days' : lastH + ' h to ' + (lastH + 24) + ' h';
  const day2 = L === DAY_MIN ? '2 to 3 days' : (lastH + 24) + ' h to ' + (lastH + 48) + ' h';
  out.push(day1, day2 + ', then +$' + rates.day + ' a day');
  return out;
}

function validateRates(r) {
  if (!r || !Array.isArray(r.tiers) || r.tiers.length !== 3) return false;
  const ok = (n) => typeof n === 'number' && isFinite(n) && n > 0;
  for (let i = 0; i < r.tiers.length; i++) {
    const t = r.tiers[i];
    if (!ok(t.price) || !ok(t.max) || !Number.isInteger(t.max)) return false;
    if (i > 0 && (t.max <= r.tiers[i - 1].max || t.price < r.tiers[i - 1].price)) return false;
  }
  return ok(r.day);
}

/* ---------- Settings code: short text, checksummed ---------- */

const LANGS = ['both', 'en', 'es'];
const STARTS = ['clock', 'checker', 'standby'];
const WEIGHTS = [100, 300, 600];

function checksum(s) {
  let h = 7;
  for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) % 1296;
  return h.toString(36).padStart(2, '0');
}

function encodeSettings(s) {
  const r = s.rates;
  const nums = [
    r.tiers[0].max, r.tiers[0].price, r.tiers[1].max, r.tiers[1].price,
    r.tiers[2].max, r.tiers[2].price, r.day,
    s.warn, s.autoClear, LANGS.indexOf(s.lang), WEIGHTS.indexOf(s.weight),
    +s.daylight, STARTS.indexOf(s.start), +s.keepOn, +s.dim, s.dimStart, s.dimEnd, +s.drift,
  ];
  const body = nums.map((n) => Math.round(n * 100).toString(36)).join('.');
  return 'PC1-' + body + '-' + checksum(body);
}

function decodeSettings(code) {
  try {
    const m = /^PC1-([0-9a-z.]+)-([0-9a-z]{2})$/.exec(String(code).trim().toLowerCase().replace(/^pc1/, 'PC1'));
    if (!m || checksum(m[1]) !== m[2]) return null;
    const n = m[1].split('.').map((x) => parseInt(x, 36) / 100);
    if (n.length !== 18 || n.some((x) => !isFinite(x))) return null;
    const s = {
      rates: { tiers: [{ max: n[0], price: n[1] }, { max: n[2], price: n[3] }, { max: n[4], price: n[5] }], day: n[6] },
      warn: n[7], autoClear: n[8], lang: LANGS[n[9]], weight: WEIGHTS[n[10]],
      daylight: !!n[11], start: STARTS[n[12]], keepOn: !!n[13], dim: !!n[14],
      dimStart: n[15], dimEnd: n[16], drift: !!n[17],
    };
    if (!validateRates(s.rates) || !s.lang || !s.weight || !s.start) return null;
    if (![5, 10, 15, 30].includes(s.warn) || ![0, 15, 30, 60].includes(s.autoClear)) return null;
    if (!(s.dimStart >= 0 && s.dimStart < 1440 && s.dimEnd >= 0 && s.dimEnd < 1440)) return null;
    return s;
  } catch (e) { return null; }
}

function inNightWindow(now, start, end) {
  const t = now.getHours() * 60 + now.getMinutes();
  return start <= end ? (t >= start && t < end) : (t >= start || t < end);
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = {
    fee, resolveEntry, nextIncrease, change, minutesParked, windows, formatWhen,
    formatTime, formatDuration, paidOptions, tierLabels, validateRates,
    encodeSettings, decodeSettings, inNightWindow, DEFAULT_RATES, DEFAULT_SETTINGS,
  };
}

/* ---------- UI (browser only) ---------- */

if (typeof window !== 'undefined' && typeof document !== 'undefined') (function () {
  const KEY = 'parkclock.settings.v1';
  const $ = (sel) => document.querySelector(sel);
  const clone = (o) => JSON.parse(JSON.stringify(o));

  function loadSettings() {
    let s = clone(DEFAULT_SETTINGS);
    try {
      const raw = localStorage.getItem(KEY);
      if (raw) {
        const saved = JSON.parse(raw);
        s = Object.assign(s, saved);
        if (!validateRates(s.rates)) s.rates = clone(DEFAULT_RATES);
        // Anything else out of range: fall back to defaults, keep good prices
        if (!decodeSettings(encodeSettings(s))) s = Object.assign(clone(DEFAULT_SETTINGS), { rates: s.rates });
      }
    } catch (e) { /* storage unavailable: run on defaults */ }
    return s;
  }
  function saveSettings() {
    try { localStorage.setItem(KEY, JSON.stringify(settings)); } catch (e) { /* ignore */ }
  }

  let settings = loadSettings();
  const state = {
    view: settings.start === 'checker' ? 'checker' : 'clock',
    lastTouch: Date.now(),
    customer: false,
  };

  /* ----- Clock rendering ----- */

  function pad(n) { return String(n).padStart(2, '0'); }

  function renderClock() {
    const now = new Date();
    let h = now.getHours() % 12; if (h === 0) h = 12;
    const hh = pad(h), mm = pad(now.getMinutes());
    const ap = now.getHours() >= 12 ? 'PM' : 'AM';
    document.querySelectorAll('[data-hh]').forEach((el) => { el.textContent = hh; });
    document.querySelectorAll('[data-mm]').forEach((el) => { el.textContent = mm; });
    document.querySelectorAll('[data-ap]').forEach((el) => {
      el.innerHTML = '<span>' + ap[0] + '</span><span>' + ap[1] + '</span>';
    });
    document.querySelectorAll('[data-ap-inline]').forEach((el) => { el.textContent = formatTime(now); });
    $('#date').textContent = now.toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric' });

    const w = windows(now, settings.rates);
    const labels = tierLabels(settings.rates);
    $('#rows').innerHTML = w.map((win, i) => {
      const range = i === 0
        ? formatWhen(win.from, now) + ' – now'
        : formatWhen(win.from, now) + ' – ' + formatWhen(win.to, now);
      return '<li><span class="price">$' + win.fee + '</span><span class="when"><span class="range">' +
        range + '</span><span class="sub">' + labels[i] + '</span></span></li>';
    }).join('');
    $('#sb-rows').innerHTML = w.slice(0, 3).map((win, i) => {
      const range = i === 0
        ? 'since ' + formatWhen(win.from, now, true)
        : formatWhen(win.from, now, true) + ' – ' + formatWhen(win.to, now, true);
      return '<li><span class="price">$' + win.fee + '</span><span class="sub">' + range + '</span></li>';
    }).join('');
  }

  /* ----- Ticket checker ----- */

  const ck = {
    digits: '', ampm: null, dayOffset: 0,
    target: 'time',   // where keypad digits go: 'time' or 'other'
    paid: null,       // bill tapped (10/20/50/100) or null
    other: '',        // digits of the Other amount
    lastTap: 0,
  };

  function dayWord(n) { return n === 0 ? 'today' : n === 1 ? 'yesterday' : n + ' days ago'; }
  function cap(s) { return s[0].toUpperCase() + s.slice(1); }

  function currentFee() {
    const e = resolveEntry(ck.digits, new Date(), ck.ampm, ck.dayOffset);
    return e && e.valid ? fee(minutesParked(e.date, new Date()), settings.rates) : null;
  }

  function renderChecker() {
    const now = new Date();
    const e = resolveEntry(ck.digits, now, ck.ampm, ck.dayOffset);
    const valid = !!(e && e.valid);
    const root = $('#checker');
    root.classList.toggle('has-fee', valid);
    root.classList.toggle('target-other', ck.target === 'other');

    // Time display
    const digits = $('#ck-digits');
    if (!ck.digits) digits.textContent = '–:––';
    else if (valid) digits.textContent = e.hour + ':' + String(e.minute).padStart(2, '0');
    else digits.textContent = ck.digits.length > 2 ? ck.digits.slice(0, -2) + ':' + ck.digits.slice(-2) : ck.digits;
    digits.classList.toggle('empty', !ck.digits);
    $('#ck-ap').textContent = valid ? e.ampm : '';
    $('#ck-label').textContent = valid
      ? 'Time on the ticket, ' + dayWord(e.daysAgo) + ', AM/PM ' + (ck.ampm ? 'set' : 'auto')
      : 'Time on the ticket';

    // AM / PM / day buttons
    $('#ck-am').classList.toggle('on', valid && e.ampm === 'AM');
    $('#ck-pm').classList.toggle('on', valid && e.ampm === 'PM');
    $('#ck-day').textContent = valid ? cap(dayWord(e.daysAgo)) : 'Today';
    $('#ck-day').classList.toggle('on', valid && e.daysAgo > 0);

    // Result
    const feeBtn = $('#ck-fee');
    if (!ck.digits) {
      feeBtn.textContent = ''; $('#ck-parked').textContent = ''; $('#ck-next').textContent = '';
      feeBtn.classList.remove('invalid');
    } else if (!valid) {
      feeBtn.textContent = 'Check the time'; feeBtn.classList.add('invalid');
      $('#ck-parked').textContent = ''; $('#ck-next').textContent = '';
    } else {
      const mins = minutesParked(e.date, now);
      const f = fee(mins, settings.rates);
      feeBtn.classList.remove('invalid');
      feeBtn.textContent = '$' + f;
      $('#ck-parked').textContent = 'Parked ' + formatDuration(mins);
      const n = nextIncrease(e.date, now, settings.rates);
      const next = $('#ck-next');
      next.textContent = n ? 'Goes to $' + n.fee + ' at ' + formatWhen(n.at, now) : '';
      next.classList.toggle('warn', !!n && n.minutesLeft <= settings.warn);
    }

    // Paid buttons and change
    const f = valid ? fee(minutesParked(e.date, now), settings.rates) : null;
    const opts = f == null ? [] : paidOptions(f);
    if (ck.paid != null && !opts.includes(ck.paid)) ck.paid = null;
    const otherOn = ck.target === 'other' || ck.other !== '';
    $('#ck-bills').innerHTML = opts.map((b) =>
      '<button class="pill chip bill' + (ck.paid === b ? ' sel' : '') + '" data-bill="' + b + '">$' + b + '</button>'
    ).join('') + '<button class="pill chip bill other' + (otherOn ? ' sel-other' : '') +
      (ck.target === 'other' ? ' editing' : '') + '" data-bill="other">' +
      (ck.other !== '' ? '$' + ck.other : 'Other') + '</button>';
    const paid = ck.paid != null ? ck.paid : ck.other !== '' ? +ck.other : null;
    const c = f != null && paid != null ? change(f, paid) : null;
    $('#ck-change').textContent = c != null ? '$' + c : paid != null && f != null ? 'Short $' + (f - paid) : '';
    $('#checker .ck-change').classList.toggle('show', paid != null && f != null);
  }

  function clearChecker() {
    ck.digits = ''; ck.ampm = null; ck.dayOffset = 0;
    ck.target = 'time'; ck.paid = null; ck.other = '';
    renderChecker();
  }

  function checkerTap() {
    ck.lastTap = Date.now();
    scheduleAutoClear();
  }

  let autoClearTimer = null;
  function scheduleAutoClear() {
    clearTimeout(autoClearTimer);
    if (!settings.autoClear) return;
    autoClearTimer = setTimeout(function fire() {
      if (state.customer) { autoClearTimer = setTimeout(fire, 1000); return; } // paused
      if (Date.now() - ck.lastTap >= settings.autoClear * 1000) clearChecker();
      else autoClearTimer = setTimeout(fire, settings.autoClear * 1000 - (Date.now() - ck.lastTap));
    }, settings.autoClear * 1000);
  }

  function keyPress(k) {
    if (k === 'clear') { clearChecker(); return; }
    if (ck.target === 'other') {
      if (k === 'del') ck.other = ck.other.slice(0, -1);
      else if (ck.other.length < 4 && !(ck.other === '' && k === '0')) ck.other += k;
    } else {
      if (k === 'del') ck.digits = ck.digits.slice(0, -1);
      else if (ck.digits.length < 4) ck.digits += k;
    }
    renderChecker();
  }

  $('#keypad').addEventListener('click', (ev) => {
    const b = ev.target.closest('[data-k]');
    if (b) { keyPress(b.dataset.k); checkerTap(); }
  });
  $('#ck-time').addEventListener('click', () => { ck.target = 'time'; renderChecker(); checkerTap(); });
  $('#ck-am').addEventListener('click', () => { ck.ampm = 'AM'; ck.target = 'time'; renderChecker(); checkerTap(); });
  $('#ck-pm').addEventListener('click', () => { ck.ampm = 'PM'; ck.target = 'time'; renderChecker(); checkerTap(); });
  $('#ck-day').addEventListener('click', () => {
    ck.dayOffset = (ck.dayOffset + 1) % 4; ck.target = 'time'; renderChecker(); checkerTap();
  });
  $('#ck-bills').addEventListener('click', (ev) => {
    const b = ev.target.closest('[data-bill]');
    if (!b) return;
    if (b.dataset.bill === 'other') {
      if (ck.target === 'other') ck.target = 'time';
      else { ck.target = 'other'; ck.paid = null; }
    } else {
      const v = +b.dataset.bill;
      ck.paid = ck.paid === v ? null : v;
      ck.other = ''; ck.target = 'time';
    }
    renderChecker(); checkerTap();
  });
  // Physical keyboard (handy on a tablet or computer)
  document.addEventListener('keydown', (ev) => {
    if (state.view !== 'checker') return;
    if (/^[0-9]$/.test(ev.key)) keyPress(ev.key);
    else if (ev.key === 'Backspace') keyPress('del');
    else if (ev.key === 'Escape') keyPress('clear');
    else return;
    checkerTap();
  });

  /* ----- Customer view ----- */

  const CV_TEXT = {
    both: { total: 'Total / Total a pagar', parked: ['Parked ', 'Estacionado '], change: 'Change / Cambio', close: 'Tap anywhere to close' },
    en: { total: 'Total', parked: ['Parked '], change: 'Change', close: 'Tap anywhere to close' },
    es: { total: 'Total a pagar', parked: ['Estacionado '], change: 'Cambio', close: 'Toca para cerrar' },
  };

  function openCustomer() {
    const now = new Date();
    const e = resolveEntry(ck.digits, now, ck.ampm, ck.dayOffset);
    if (!e || !e.valid) return;
    const mins = minutesParked(e.date, now);
    const f = fee(mins, settings.rates);
    const t = CV_TEXT[settings.lang] || CV_TEXT.both;
    const paid = ck.paid != null ? ck.paid : ck.other !== '' ? +ck.other : null;
    const c = paid != null ? change(f, paid) : null;
    $('#cv-total').textContent = t.total;
    $('#cv-fee').textContent = '$' + f;
    $('#cv-parked').innerHTML = t.parked.map((p) => '<p>' + p + formatDuration(mins) + '</p>').join('');
    $('#cv-change-label').textContent = t.change;
    $('#cv-change').textContent = c != null ? '$' + c : '';
    $('#cv-change-wrap').hidden = c == null;
    $('#cv-close').textContent = t.close;
    state.customer = true;
    $('#customer').hidden = false;
  }
  function closeCustomer() {
    state.customer = false;
    $('#customer').hidden = true;
    checkerTap(); // auto-clear counts again from now
  }
  $('#ck-fee').addEventListener('click', openCustomer);
  $('#customer').addEventListener('click', closeCustomer);

  /* ----- Settings screen ----- */

  const ui = { editHours: null, dimOpen: false, restoreOpen: false, restoreMsg: '',
    copyMsg: '', copyCode: '', priceMsg: '', confirmReset: false };

  function setAll(s) {
    Object.keys(settings).forEach((k) => { delete settings[k]; });
    Object.assign(settings, clone(s));
  }
  function settingsChanged() {
    saveSettings();
    if (settings.keepOn) requestWake(); else releaseWake();
    if (!settings.autoClear) clearTimeout(autoClearTimer); else scheduleAutoClear();
    renderClock(); renderChecker(); applyLook(); drift(); renderSettings();
  }

  function minToHHMM(m) { return String(Math.floor(m / 60)).padStart(2, '0') + ':' + String(m % 60).padStart(2, '0'); }
  function minToClock(m) { return formatTime(new Date(2000, 0, 1, Math.floor(m / 60), m % 60)); }
  function esc(t) { return String(t).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c])); }

  function seg(key, options) {
    return '<div class="seg" role="radiogroup">' + options.map(([val, label, extra]) =>
      '<button role="radio" aria-checked="' + (settings[key] === val) + '" class="' + (settings[key] === val ? 'on' : '') +
      '" data-seg="' + key + '" data-val="' + esc(JSON.stringify(val)) + '">' + label + (extra || '') + '</button>'
    ).join('') + '</div>';
  }
  function sw(key, label, sub, subAttr) {
    return '<div class="row"><div class="row-text"><span>' + label + '</span>' +
      (sub ? '<' + (subAttr ? 'button ' + subAttr : 'span') + ' class="row-sub">' + sub + '</' + (subAttr ? 'button' : 'span') + '>' : '') +
      '</div><button class="switch" role="switch" aria-label="' + label + '" aria-checked="' + !!settings[key] + '" data-toggle="' + key + '"></button></div>';
  }
  function head(label, note) {
    return '<div class="row-head"><span>' + label + '</span>' + (note ? '<span class="row-note">' + note + '</span>' : '') + '</div>';
  }

  function renderSettings() {
    // Keep focus on the price box being typed in across re-renders
    const a = document.activeElement;
    const refocus = a && a.dataset && a.dataset.price != null ? '[data-price="' + a.dataset.price + '"]' : null;
    renderSettingsHtml();
    if (refocus) { const el = $('#settings-body ' + refocus); if (el) el.focus(); }
  }

  function renderSettingsHtml() {
    const r = settings.rates;
    const tierRow = (t, i) => {
      const h = t.max / 60;
      const label = ui.editHours === i
        ? '<span class="row-label">Up to <input class="num hours" data-hours="' + i + '" inputmode="decimal" value="' + h + '" aria-label="Hours"> ' + (h === 1 ? 'hour' : 'hours') + '</span>'
        : '<button class="row-label" data-edit-hours="' + i + '">Up to ' + hoursLabel(t.max) + '</button>';
      return '<div class="row">' + label + '<label class="money">$<input class="num" data-price="' + i +
        '" inputmode="decimal" value="' + t.price + '" aria-label="Price up to ' + hoursLabel(t.max) + '"></label></div>';
    };
    const dimSub = minToClock(settings.dimStart) + ' to ' + minToClock(settings.dimEnd);
    $('#settings-body').innerHTML =
      '<section class="group"><h2>Prices</h2><div class="card">' +
        r.tiers.map(tierRow).join('') +
        '<div class="row"><span class="row-label">Each extra day</span><label class="money">$<input class="num" data-price="day" inputmode="decimal" value="' + r.day + '" aria-label="Price each extra day"></label></div>' +
        (ui.priceMsg ? '<p class="row-msg">' + ui.priceMsg + '</p>' : '') +
        '<div class="row"><button class="row-btn" data-act="reset-prices">Reset prices</button></div>' +
      '</div></section>' +

      '<section class="group"><h2>Checker</h2><div class="card">' +
        '<div class="row col">' + head('Warning time', 'Before a price goes up') +
          seg('warn', [[5, '5 min'], [10, '10 min'], [15, '15 min'], [30, '30 min']]) + '</div>' +
        '<div class="row col">' + head('Auto-clear', 'After no taps') +
          seg('autoClear', [[0, 'Off'], [15, '15 s'], [30, '30 s'], [60, '60 s']]) + '</div>' +
        '<div class="row col">' + head('Customer language', 'For the customer view') +
          seg('lang', [['both', 'EN + ES'], ['en', 'EN'], ['es', 'ES']]) + '</div>' +
      '</div></section>' +

      '<section class="group"><h2>Look</h2><div class="card">' +
        '<div class="row col">' + head('Clock weight') +
          seg('weight', [[100, '<span class="w-sample" style="font-weight:100">5:17</span>', '<span class="w-name">Hairline</span>'],
            [300, '<span class="w-sample" style="font-weight:300">5:17</span>', '<span class="w-name">Regular</span>'],
            [600, '<span class="w-sample" style="font-weight:600">5:17</span>', '<span class="w-name">Bold</span>']]).replace('class="seg"', 'class="seg weights"') + '</div>' +
        sw('daylight', 'Daylight mode', 'White screen for bright booths') +
        '<div class="row col">' + head('Start screen', 'Sideways always shows StandBy') +
          seg('start', [['clock', 'Clock'], ['checker', 'Checker'], ['standby', 'StandBy']]) + '</div>' +
      '</div></section>' +

      '<section class="group"><h2>Screen</h2><div class="card">' +
        sw('keepOn', 'Keep screen on', 'When the app opens') +
        sw('dim', 'Night dimming', dimSub, 'data-act="dim-times" aria-expanded="' + ui.dimOpen + '"') +
        (ui.dimOpen ? '<div class="row times"><label>From <input type="time" data-dim="dimStart" value="' + minToHHMM(settings.dimStart) +
          '"></label><label>To <input type="time" data-dim="dimEnd" value="' + minToHHMM(settings.dimEnd) + '"></label></div>' : '') +
        sw('drift', 'Burn-in drift', 'Moves the clock a few pixels a minute') +
      '</div></section>' +

      '<section class="group"><h2>Backup</h2><div class="card">' +
        '<div class="row"><button class="row-btn" data-act="copy">Copy settings code</button><span class="row-note">' + ui.copyMsg + '</span></div>' +
        (ui.copyCode ? '<div class="row col"><textarea class="code" readonly rows="2" aria-label="Settings code">' + esc(ui.copyCode) + '</textarea></div>' : '') +
        '<div class="row"><button class="row-btn" data-act="restore-open" aria-expanded="' + ui.restoreOpen + '">Restore from a code</button></div>' +
        (ui.restoreOpen ? '<div class="row col"><textarea class="code" id="restore-code" rows="2" placeholder="Paste a code" aria-label="Paste a settings code"></textarea>' +
          '<div class="restore-bar"><span class="row-msg">' + ui.restoreMsg + '</span><button class="pill chip" data-act="restore">Restore</button></div></div>' : '') +
        '<div class="row"><button class="row-btn danger" data-act="reset-all">Reset all settings</button></div>' +
      '</div></section>' +

      (ui.confirmReset ? '<div class="dialog-back"><div class="dialog" role="alertdialog" aria-label="Reset all settings?">' +
        '<p>Reset all settings?</p><div class="dialog-btns"><button class="pill chip" data-act="reset-cancel">Cancel</button>' +
        '<button class="pill chip danger" data-act="reset-confirm">Reset</button></div></div></div>' : '');
  }

  function readRatesFromInputs() {
    const r = clone(settings.rates);
    document.querySelectorAll('#settings-body [data-price]').forEach((inp) => {
      const v = inp.value.trim() === '' ? NaN : Number(inp.value);
      if (inp.dataset.price === 'day') r.day = v; else r.tiers[+inp.dataset.price].price = v;
    });
    const hi = document.querySelector('#settings-body [data-hours]');
    if (hi) {
      const v = hi.value.trim() === '' ? NaN : Math.round(Number(hi.value) * 60);
      r.tiers[+hi.dataset.hours].max = v;
    }
    return r;
  }

  const body = $('#settings-body');
  body.addEventListener('change', (ev) => {
    const t = ev.target;
    if (t.matches('[data-price], [data-hours]')) {
      const r = readRatesFromInputs();
      if (validateRates(r)) { settings.rates = r; ui.priceMsg = ''; ui.editHours = null; }
      else ui.priceMsg = 'Prices and hours can’t be empty or zero, and each must be higher than the one above. Kept the last good ones.';
      settingsChanged();
    } else if (t.matches('[data-dim]')) {
      const m = /^(\d\d):(\d\d)/.exec(t.value);
      if (m) { settings[t.dataset.dim] = +m[1] * 60 + +m[2]; settingsChanged(); }
    }
  });
  body.addEventListener('keydown', (ev) => {
    if (ev.key === 'Enter' && ev.target.matches('input.num')) ev.target.blur();
  });
  body.addEventListener('click', async (ev) => {
    const b = ev.target.closest('button');
    if (!b) return;
    if (b.dataset.seg) { settings[b.dataset.seg] = JSON.parse(b.dataset.val); settingsChanged(); return; }
    if (b.dataset.toggle) { settings[b.dataset.toggle] = !settings[b.dataset.toggle]; settingsChanged(); return; }
    if (b.dataset.editHours) {
      ui.editHours = +b.dataset.editHours; renderSettings();
      const inp = body.querySelector('[data-hours]'); if (inp) { inp.focus(); inp.select(); }
      return;
    }
    switch (b.dataset.act) {
      case 'reset-prices': settings.rates = clone(DEFAULT_RATES); ui.priceMsg = ''; ui.editHours = null; settingsChanged(); break;
      case 'dim-times': ui.dimOpen = !ui.dimOpen; renderSettings(); break;
      case 'copy': {
        const code = encodeSettings(settings);
        let ok = false;
        try { await navigator.clipboard.writeText(code); ok = true; } catch (e) { ok = false; }
        ui.copyMsg = ok ? 'Copied' : 'Copy the code below';
        ui.copyCode = code; // also shown, so it can be copied by hand
        renderSettings();
        break;
      }
      case 'restore-open': ui.restoreOpen = !ui.restoreOpen; ui.restoreMsg = ''; renderSettings(); break;
      case 'restore': {
        const s = decodeSettings($('#restore-code').value);
        if (!s) { ui.restoreMsg = 'That code doesn’t work'; renderSettings(); break; }
        setAll(s); ui.restoreOpen = false; ui.copyMsg = 'Settings restored'; ui.copyCode = '';
        settingsChanged();
        break;
      }
      case 'reset-all': ui.confirmReset = true; renderSettings(); break;
      case 'reset-cancel': ui.confirmReset = false; renderSettings(); break;
      case 'reset-confirm':
        setAll(DEFAULT_SETTINGS); ui.confirmReset = false; ui.priceMsg = ''; ui.copyMsg = ''; ui.copyCode = '';
        settingsChanged();
        break;
    }
  });

  /* ----- Look: weight, daylight, night dimming, burn-in drift ----- */

  function applyLook() {
    const root = document.documentElement;
    root.style.setProperty('--clock-weight', settings.weight);
    root.classList.toggle('daylight', !!settings.daylight);
    const night = !settings.daylight && settings.dim &&
      inNightWindow(new Date(), settings.dimStart, settings.dimEnd) &&
      Date.now() - state.lastTouch > 2 * MIN;
    root.classList.toggle('dim', night);
  }

  function drift() {
    const stage = $('#stage');
    const idle = Date.now() - state.lastTouch >= 2 * MIN;
    if (settings.drift && !settings.daylight && wakeActive() && idle) {
      const r = () => Math.round((Math.random() * 2 - 1) * 8);
      stage.style.transform = 'translate(' + r() + 'px,' + r() + 'px)';
    } else {
      stage.style.transform = '';
    }
  }

  /* ----- Keep screen on (Screen Wake Lock) ----- */

  let wakeLock = null;
  function wakeActive() { return !!wakeLock; }
  async function requestWake() {
    if (!settings.keepOn || document.visibilityState !== 'visible') return;
    try {
      if (!wakeLock && navigator.wakeLock) {
        wakeLock = await navigator.wakeLock.request('screen');
        wakeLock.addEventListener('release', () => { wakeLock = null; });
      }
    } catch (e) { wakeLock = null; }
  }
  async function releaseWake() {
    try { if (wakeLock) await wakeLock.release(); } catch (e) { /* ignore */ }
    wakeLock = null;
  }

  /* ----- Minute ticker: fires exactly on each new minute ----- */

  let tickTimer = null;
  function tick() {
    renderClock();
    renderChecker();
    applyLook();
    drift();
    clearTimeout(tickTimer);
    const now = new Date();
    tickTimer = setTimeout(tick, 60000 - (now.getSeconds() * 1000 + now.getMilliseconds()) + 20);
  }

  /* ----- Views ----- */

  function show(view) {
    state.view = view;
    document.body.dataset.view = view;
    if (view === 'checker') { renderChecker(); checkerTap(); }
    if (view === 'settings') { ui.editHours = null; ui.priceMsg = ''; renderSettings(); $('#settings').scrollTop = 0; }
  }

  function touched() {
    const wasIdle = Date.now() - state.lastTouch > 2 * MIN;
    state.lastTouch = Date.now();
    if (wasIdle) { applyLook(); drift(); }
    requestWake();
  }

  document.addEventListener('pointerdown', touched, { passive: true });
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') { tick(); requestWake(); }
  });
  window.addEventListener('pageshow', tick);
  window.addEventListener('focus', tick);

  $('#to-checker').addEventListener('click', () => show('checker'));
  // Checker opened from StandBy shows sideways; any rotation returns to the
  // normal rule (sideways = StandBy), keeping the typed ticket.
  $('#sb-to-checker').addEventListener('click', () => { document.body.dataset.lsChecker = '1'; show('checker'); });
  const landscapeMq = window.matchMedia('(orientation: landscape)');
  const onRotate = () => { delete document.body.dataset.lsChecker; tick(); };
  try { landscapeMq.addEventListener('change', onRotate); } catch (e) { landscapeMq.addListener(onRotate); }
  $('#back-to-clock').addEventListener('click', () => show('clock'));
  $('#open-settings').addEventListener('click', () => show('settings'));
  $('#settings-done').addEventListener('click', () => show('clock'));

  show(state.view);
  tick();
  requestWake();

  // Offline and install: register the service worker. When a new version
  // (new CACHE name in sw.js) takes over, reload once to show it.
  if ('serviceWorker' in navigator) {
    const hadController = !!navigator.serviceWorker.controller;
    let reloaded = false;
    navigator.serviceWorker.addEventListener('controllerchange', () => {
      if (hadController && !reloaded) { reloaded = true; location.reload(); }
    });
    navigator.serviceWorker.register('sw.js').catch(() => { /* not on HTTPS: runs online only */ });
  }

  // Exposed for checking in the browser console during development.
  window.parkclock = { settings, state, ck, releaseWake };
})();
