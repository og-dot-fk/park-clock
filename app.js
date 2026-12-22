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
  anim: 'slide',     // clock digit animation, see ANIM_LIST
  face: 'plain',     // plain | cards
  motion: true,      // screen changes, customer view, price rows, StandBy
  sbPanel: true,     // StandBy: prices and Check ticket shown (swipe down hides them)
  assumeOut: 60,     // Valets: minutes a car stays on Waiting before the app assumes it went out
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
// dayOffset: the ticket's date, as calendar days before today (the day
// button; 0 = today). The time is placed on that date; only a time later than
// now on today's date moves back to yesterday.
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
  const off = Math.max(0, dayOffset | 0);
  // Latest past moment on the chosen date; none (today, time still ahead) = yesterday
  const latest = (back) => options.map((h24) => atClock(now, back, h24, m))
    .filter((c) => c <= now).sort((a, b) => b - a)[0];
  const date = latest(off) || latest(off + 1);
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

// "2 days 18 h 10 min", "1 day 3 h 5 min", "2 days 18 min", "45 min".
// lang 'es': "2 días 18 h 10 min".
function formatDuration(min, lang) {
  const d = Math.floor(min / DAY_MIN), h = Math.floor((min % DAY_MIN) / 60), m = min % 60;
  const day = lang === 'es' ? (d === 1 ? ' día' : ' días') : (d === 1 ? ' day' : ' days');
  return (d ? d + day + ' ' : '') + (h ? h + ' h ' : '') + m + ' min';
}

const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August',
  'September', 'October', 'November', 'December'];
const WEEKDAYS_ES = ['domingo', 'lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado'];
const MONTHS_ES = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto',
  'septiembre', 'octubre', 'noviembre', 'diciembre'];

// Day button, paper-ticket style: "Fri 12/18"
function formatTicketDate(d) {
  return WEEKDAYS[d.getDay()].slice(0, 3) + ' ' + (d.getMonth() + 1) + '/' + d.getDate();
}
// Line under the entry time: "Today, Friday, December 18" or "Tuesday, December 15"
function formatLongDate(d, now) {
  const s = WEEKDAYS[d.getDay()] + ', ' + MONTHS[d.getMonth()] + ' ' + d.getDate();
  return daysBetween(d, now) === 0 ? 'Today, ' + s : s;
}
// Customer view, tickets not from today
function formatSince(d, lang) {
  return lang === 'es'
    ? 'Desde el ' + WEEKDAYS_ES[d.getDay()] + ' ' + d.getDate() + ' de ' + MONTHS_ES[d.getMonth()] + ', ' + formatTime(d)
    : 'Since ' + WEEKDAYS[d.getDay()] + ', ' + MONTHS[d.getMonth()] + ' ' + d.getDate() + ', ' + formatTime(d);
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

/* ---------- StandBy swipe ---------- */

// Which way a finger moved, from (x0,y0) to (x1,y1), on a screen h px tall:
// 'up', 'down', or '' when it isn't a swipe. A swipe moves at least 40 px up
// or down, more than sideways. One that starts within 40 px of the bottom
// edge is left to the iPhone's swipe-up-to-go-home gesture.
const SWIPE_MIN = 40;
function swipeDir(x0, y0, x1, y1, h) {
  if (![x0, y0, x1, y1, h].every(Number.isFinite) || y0 > h - SWIPE_MIN) return '';
  const dx = x1 - x0, dy = y1 - y0;
  if (Math.abs(dy) < SWIPE_MIN || Math.abs(dy) <= Math.abs(dx)) return '';
  return dy > 0 ? 'down' : 'up';
}

/* ---------- Settings code: short text, checksummed ---------- */

const LANGS = ['both', 'en', 'es'];
const STARTS = ['clock', 'checker', 'standby'];
const WEIGHTS = [100, 300, 600];
const ANIM_LIST = ['off', 'slide', 'flip', 'blur', 'weight', 'roll', 'pop', 'focus', 'split'];
const FACES = ['plain', 'cards'];
const OUT_MINS = [15, 20, 30, 45, 60]; // Settings: assume a waiting car is out after this many minutes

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
    ANIM_LIST.indexOf(s.anim), FACES.indexOf(s.face), +s.motion, +s.sbPanel, s.assumeOut,
  ];
  const body = nums.map((n) => Math.round(n * 100).toString(36)).join('.');
  return 'PC1-' + body + '-' + checksum(body);
}

function decodeSettings(code) {
  try {
    const m = /^PC1-([0-9a-z.]+)-([0-9a-z]{2})$/.exec(String(code).trim().toLowerCase().replace(/^pc1/, 'PC1'));
    if (!m || checksum(m[1]) !== m[2]) return null;
    const n = m[1].split('.').map((x) => parseInt(x, 36) / 100);
    // 18 numbers: code from before clock animations; 21: with them;
    // 22: with the StandBy panel shown or hidden; 23: with the minutes before
    // a waiting car counts as out. Older codes show the panel and use 60 min.
    if (![18, 21, 22, 23].includes(n.length) || n.some((x) => !isFinite(x))) return null;
    if (n.length === 18) n.push(ANIM_LIST.indexOf('slide'), 0, 1);
    if (n.length === 21) n.push(1);
    if (n.length === 22) n.push(DEFAULT_SETTINGS.assumeOut);
    const s = {
      rates: { tiers: [{ max: n[0], price: n[1] }, { max: n[2], price: n[3] }, { max: n[4], price: n[5] }], day: n[6] },
      warn: n[7], autoClear: n[8], lang: LANGS[n[9]], weight: WEIGHTS[n[10]],
      daylight: !!n[11], start: STARTS[n[12]], keepOn: !!n[13], dim: !!n[14],
      dimStart: n[15], dimEnd: n[16], drift: !!n[17],
      anim: ANIM_LIST[n[18]], face: FACES[n[19]], motion: !!n[20], sbPanel: !!n[21], assumeOut: n[22],
    };
    if (!validateRates(s.rates) || !s.lang || !s.weight || !s.start || !s.anim || !s.face) return null;
    if (![5, 10, 15, 30].includes(s.warn) || ![0, 15, 30, 60].includes(s.autoClear)) return null;
    if (!OUT_MINS.includes(s.assumeOut)) return null;
    if (!(s.dimStart >= 0 && s.dimStart < 1440 && s.dimEnd >= 0 && s.dimEnd < 1440)) return null;
    return s;
  } catch (e) { return null; }
}

/* Drawer: what should be in the cash drawer */

// Prices to count: each tier price, the 2- and 3-day prices, and any added ones
function drawerPrices(rates, extras) {
  const last = rates.tiers[rates.tiers.length - 1].price;
  const all = rates.tiers.map((t) => t.price).concat([last + rates.day, last + 2 * rates.day], extras || []);
  return [...new Set(all.map(Number).filter((p) => isFinite(p) && p > 0))].sort((a, b) => a - b);
}

// Closing sheet, "Tickets Cashiered". Each row: key (where its count is
// saved), group, name, note, price ($; null = count only, no money yet),
// hidden (behind its group's "Show …" toggle).
function drawerRows(rates, extras) {
  const t = rates.tiers, last = t[t.length - 1].price;
  const $2 = (n) => '$' + n.toFixed(2);
  const rows = [
    { key: 'sc', group: 'day', name: 'Security comp', note: 'No charge', price: 0 },
    { key: 'grace', group: 'day', name: 'Grace', note: 'Cohen only', price: 0 },
    { key: 'pink', group: 'day', name: 'Pink sticker', note: '$5 flat', price: 5 },
  ];
  t.forEach((tier, i) => rows.push({ key: 't' + (i + 1), group: 'day', name: $2(tier.price),
    note: i === t.length - 1 ? 'Daily rate' : 'Up to ' + hoursLabel(tier.max), price: tier.price }));
  for (let d = 2; d <= 7; d++) {
    const price = last + (d - 1) * rates.day;
    rows.push({ key: 'd' + d, group: 'multi', name: d + ' days', note: $2(price), price, hidden: d > 2 });
  }
  rows.push({ key: 'hc', group: 'hc', name: 'Handicap', note: '$5.00', price: 5 });
  for (let d = 2; d <= 6; d++) {
    rows.push({ key: 'hc' + d, group: 'hc', name: 'HC or Pink ' + d + ' days', note: $2(5 * d), price: 5 * d, hidden: true });
  }
  rows.push({ key: 'cmf', group: 'other', name: 'Children\u2019s Med Fund', note: 'Rate not known yet: count only', price: null, hidden: true });
  rows.push({ key: 'void', group: 'other', name: 'Void', note: 'Needs signature and explanation', price: 0, hidden: true });
  [...new Set((extras || []).map(Number))].filter((p) => p > 0).sort((a, b) => a - b)
    .forEach((p) => rows.push({ key: String(p), group: 'other', name: $2(p), note: 'Added price', price: p, hidden: true, extra: true }));
  return rows;
}

// Old Drawer keys -> Closing keys, so saved counts carry over. Old price rows
// were saved under the price itself ("9", "26" …); Validation rows under val*.
function migrateDrawerCounts(counts, rates) {
  const out = Object.assign({}, counts);
  const t = rates.tiers, last = t[t.length - 1].price;
  const map = { val: 'pink', val2: 'hc2', val3: 'hc3' };
  t.forEach((tier, i) => { map[String(tier.price)] = 't' + (i + 1); });
  map[String(last + rates.day)] = 'd2';
  map[String(last + 2 * rates.day)] = 'd3';
  Object.keys(map).forEach((oldKey) => {
    if (out[oldKey] == null) return;
    if (out[map[oldKey]] == null) out[map[oldKey]] = out[oldKey];
    delete out[oldKey];
  });
  return out;
}

// counts: { row key: how many }. Works in cents so totals are exact.
function drawerTotal(rows, counts, start) {
  const n = (v) => { const x = Math.floor(Number(v)); return isFinite(x) && x > 0 ? x : 0; };
  let tickets = 0, cents = 0;
  rows.forEach((r) => {
    const c = n((counts || {})[r.key]);
    tickets += c;
    if (r.price != null) cents += Math.round(r.price * 100) * c; // null: count only
  });
  const s = Number(start);
  const startCents = isFinite(s) && s > 0 ? Math.round(s * 100) : 0;
  return { tickets, sales: cents / 100, total: (cents + startCents) / 100 };
}

function inNightWindow(now, start, end) {
  const t = now.getHours() * 60 + now.getMinutes();
  return start <= end ? (t >= start && t < end) : (t >= start || t < end);
}

/* ---------- Valets: who brought back each car ----------
   The cashier's own copy of the paper sign-in sheet. Each valet has a row of
   ticket numbers (the cars they brought back). The line runs in sign-in order:
   whoever gets a car goes to the end. Late arrivals and valets back from a
   break join the end. Nobody is skipped unless the cashier taps Skip.
   Each function returns a new shift and leaves the one passed in unchanged. */

// status: ready (in line) | break | gone (left for the day)
function valetShift(now) { return { start: now, open: false, v: {}, order: [], line: [], skip: [] }; }
function valetClone(sh) { return JSON.parse(JSON.stringify(sh)); }

// Valets skipped for this car who are still in line
function valetSkipped(sh) { return (sh.skip || []).filter((id) => sh.line.includes(id)); }

// Who gets the next car: the first in line not skipped for this car
function valetNext(sh) {
  const sk = valetSkipped(sh);
  return sh.line.find((id) => !sk.includes(id)) || null;
}

// Whose row a ticket number is on, or null
function valetOwner(sh, t) { return Object.keys(sh.v).find((id) => sh.v[id].tickets.includes(t)) || null; }

// Each row keeps its ticket numbers in tickets[] and, at the same place in
// times[], when that car was sent for (0 = not known). Rows stay in time order.
function valetTimes(x) {
  if (!Array.isArray(x.times)) x.times = [];
  while (x.times.length < x.tickets.length) x.times.push(0);
  x.times.length = x.tickets.length;
  return x.times;
}
// And at the same place in outs[], when the cashier marked that car out
// (0 = not marked: still waiting, until the app assumes it went out).
function valetOuts(x) {
  if (!Array.isArray(x.outs)) x.outs = [];
  while (x.outs.length < x.tickets.length) x.outs.push(0);
  x.outs.length = x.tickets.length;
  return x.outs;
}
// Puts ticket t on a row by its time; with no time, at place i (or the end)
function valetPut(x, t, when, i, out) {
  const times = valetTimes(x), outs = valetOuts(x);
  let at = i == null ? x.tickets.length : Math.min(i, x.tickets.length);
  if (when) { at = times.findIndex((w) => w > when); if (at < 0) at = x.tickets.length; }
  x.tickets.splice(at, 0, t);
  times.splice(at, 0, when || 0);
  outs.splice(at, 0, out || 0);
}
// Takes the ticket at place i off a row; returns [its time, when it went out]
function valetTake(x, i) {
  const times = valetTimes(x), outs = valetOuts(x);
  x.tickets.splice(i, 1);
  return [times.splice(i, 1)[0] || 0, outs.splice(i, 1)[0] || 0];
}
// When ticket t (on row id) was sent for, or 0
function valetTime(sh, id, t) {
  const x = sh.v[id];
  if (!x) return 0;
  const i = x.tickets.lastIndexOf(t);
  return i < 0 ? 0 : valetTimes(x)[i] || 0;
}

// Signs in a valet, or brings back one who left. Either way: end of the line.
function valetJoin(sh, id, name, now) {
  const s = valetClone(sh);
  if (s.v[id]) Object.assign(s.v[id], { status: 'ready', since: 0 });
  else { s.v[id] = { name, tickets: [], times: [], outs: [], status: 'ready', since: 0, at: now }; s.order.push(id); }
  s.line = s.line.filter((x) => x !== id).concat(id);
  return s;
}

// Undoes a sign-in. Only for a valet with no cars yet.
function valetUnjoin(sh, id) {
  if (!sh.v[id] || sh.v[id].tickets.length) return sh;
  const s = valetClone(sh);
  delete s.v[id];
  const keep = (x) => x !== id;
  s.order = s.order.filter(keep); s.line = s.line.filter(keep); s.skip = s.skip.filter(keep);
  return s;
}

// The next valet gets ticket t: it goes on their row, with the time, and they
// go to the end of the line. Skips are for one car only, so they reset.
function valetSend(sh, t, now) { return valetSendTo(sh, t, valetNext(sh), now); }

// Ticket t goes to the valet the cashier tapped, whoever is next: it goes on
// their row with the time and they go to the end of the line (back from a
// break if they were on one). Everyone else keeps their spot.
function valetSendTo(sh, t, id, now) {
  if (!id || !t || !sh.v[id] || sh.v[id].status === 'gone') return sh;
  const s = valetClone(sh);
  valetPut(s.v[id], t, now);
  Object.assign(s.v[id], { status: 'ready', since: 0 });
  s.line = s.line.filter((x) => x !== id).concat(id);
  s.skip = [];
  return s;
}

// A sheet from an earlier shift: started (or last kept) 12 or more hours ago.
// Opening Valets then asks "Start a new shift?" so two shifts don't mix.
const VALET_STALE = 12 * 60 * MIN;
function valetStale(sh, now) {
  return !!sh && sh.order.length > 0 && now - Math.max(sh.start || 0, sh.kept || 0) >= VALET_STALE;
}

// Passes over the valet up next for this car only; they keep their spot.
// Skipping everyone starts over from the front.
// The cashier moves valet id to place `to` in the line (0 = front), by
// dragging or with Move up / Move down. The line is who gets cars next, so
// who is up next follows the new order. Skips are cleared: the order was just
// set by hand, so the front of the line is up next. Valets not in the line
// (on break, left for the day) can't be moved.
function valetReorder(sh, id, to) {
  const from = sh.line.indexOf(id);
  if (from < 0 || !Number.isInteger(to)) return sh;
  const at = Math.max(0, Math.min(to, sh.line.length - 1));
  if (at === from) return sh;
  const s = valetClone(sh);
  s.line.splice(from, 1);
  s.line.splice(at, 0, id);
  s.skip = [];
  return s;
}

function valetSkip(sh) {
  const id = valetNext(sh);
  if (!id) return sh;
  const s = valetClone(sh);
  const sk = valetSkipped(sh).concat(id);
  s.skip = s.line.every((x) => sk.includes(x)) ? [] : sk;
  return s;
}

// Break and Back: ready -> break (off the line); break -> ready at the end.
function valetToggle(sh, id, now) {
  const x = sh.v[id];
  if (!x || x.status === 'gone') return sh;
  const s = valetClone(sh);
  if (x.status === 'ready') {
    Object.assign(s.v[id], { status: 'break', since: now });
    s.line = s.line.filter((y) => y !== id);
  } else {
    Object.assign(s.v[id], { status: 'ready', since: 0 });
    s.line = s.line.filter((y) => y !== id).concat(id);
  }
  return s;
}

// Left for the day: off the line; their cars stay on the sheet.
function valetLeave(sh, id, now) {
  if (!sh.v[id]) return sh;
  const s = valetClone(sh);
  Object.assign(s.v[id], { status: 'gone', since: now });
  s.line = s.line.filter((y) => y !== id);
  return s;
}

// Right after sending: someone else picked up the car. The ticket moves to
// them and they go to the end of the line (back from a break if they were on
// one). The valet it was sent to didn't go, so they're back at the front (if
// still in line). The car keeps the time it was sent.
// from: the row it was sent to (needed when the same number is on two rows).
function valetChange(sh, t, to, now, from) {
  from = from || valetOwner(sh, t);
  if (!from || from === to || !sh.v[to] || !sh.v[from] || !sh.v[from].tickets.includes(t)) return sh;
  const s = valetClone(sh);
  const f = s.v[from];
  const [when, out] = valetTake(f, f.tickets.lastIndexOf(t)); // the newest one is the car just sent
  valetPut(s.v[to], t, when, null, out);
  Object.assign(s.v[to], { status: 'ready', since: 0 });
  let line = s.line.filter((id) => id !== from && id !== to);
  if (f.status === 'ready') line = [from].concat(line);
  s.line = line.concat(to);
  s.skip = [];
  return s;
}

// Fixing the sheet later: the ticket moves to another valet's row with its
// time, in time order (same place if its time isn't known). The line doesn't
// change. from and i pick the exact ticket when a number is on the sheet twice.
function valetMove(sh, t, to, from, i) {
  from = from || valetOwner(sh, t);
  if (!from || from === to || !sh.v[to] || !sh.v[from]) return sh;
  const at = i != null && sh.v[from].tickets[i] === t ? i : sh.v[from].tickets.indexOf(t);
  if (at < 0) return sh;
  const s = valetClone(sh);
  const [when, out] = valetTake(s.v[from], at);
  valetPut(s.v[to], t, when, at, out);
  return s;
}

/* Waiting cars: who came first. Every car sent waits for its customer until
   the cashier taps Out, or until it has waited maxMin minutes (Settings,
   "Assume a car is out"), when the app assumes it went out. The cashier never
   has to tap anything for the order to be right: it's the order the cars were
   sent for. Cars stay on the sheet either way. */

// Cars waiting, oldest first: each { t, id, i, at } (row id, place i on it,
// time sent). Cars with no known time (saves from v5) never wait.
function valetWaiting(sh, now, maxMin) {
  const w = [];
  if (!sh) return w;
  Object.keys(sh.v).forEach((id) => {
    const x = sh.v[id], times = x.times || [], outs = x.outs || [];
    x.tickets.forEach((t, i) => {
      const at = times[i] || 0;
      if (at && !outs[i] && now - at < maxMin * MIN) w.push({ t, id, i, at });
    });
  });
  return w.sort((a, b) => a.at - b.at);
}

// Marks cars out: each pick is { id, i, t } (t must still be at place i)
function valetOut(sh, picks, now) {
  const ok = (picks || []).filter((p) => p && sh.v[p.id] && sh.v[p.id].tickets[p.i] === p.t);
  if (!ok.length) return sh;
  const s = valetClone(sh);
  ok.forEach((p) => { valetOuts(s.v[p.id])[p.i] = now || 1; });
  return s;
}

// "Out, with the ones before it": this car and every car waiting longer
function valetOutUpTo(sh, id, i, now, maxMin) {
  const w = valetWaiting(sh, now, maxMin);
  const k = w.findIndex((c) => c.id === id && c.i === i);
  return k < 0 ? sh : valetOut(sh, w.slice(0, k + 1), now);
}

// Give a waiting car to someone else (helpers are valets too). It moves to
// their row with its time, so it keeps its place in the waiting order, and
// they go to the end of the line like after any car (back from a break if
// they were on one). The valet who had it keeps their spot.
function valetGive(sh, from, i, to) {
  const f = sh.v[from], x = sh.v[to];
  if (!f || !x || from === to || x.status === 'gone' || f.tickets[i] == null) return sh;
  const s = valetClone(sh);
  const t = s.v[from].tickets[i];
  const [when, out] = valetTake(s.v[from], i);
  valetPut(s.v[to], t, when, null, out);
  Object.assign(s.v[to], { status: 'ready', since: 0 });
  s.line = s.line.filter((y) => y !== to).concat(to);
  return s;
}

// Initials as typed: letters only, upper case, up to 3
function valetInitials(text) { return String(text).replace(/[^a-z]/gi, '').toUpperCase().slice(0, 3); }

// Name of the valet who already has these initials, or ''
function valetClash(roster, ini) {
  const r = (roster || []).find((x) => x.id === ini);
  return r ? r.name : '';
}

function ordinal(n) {
  const t = n % 100, o = n % 10;
  return n + (t > 10 && t < 14 ? 'th' : o === 1 ? 'st' : o === 2 ? 'nd' : o === 3 ? 'rd' : 'th');
}
// "Jon", "Jon and Moe", "Jon, Moe and Kaylee"
function nameList(xs) {
  return xs.length > 1 ? xs.slice(0, -1).join(', ') + ' and ' + xs[xs.length - 1] : xs.join('');
}

// Saved valets: keeps only well-formed parts, so a bad save can't break the screen
function valetLoad(saved) {
  const out = { roster: [], shift: null, sent: null };
  if (!saved || typeof saved !== 'object') return out;
  const isId = (x) => typeof x === 'string' && /^[A-Z]{1,3}$/.test(x);
  if (Array.isArray(saved.roster)) {
    saved.roster.forEach((r) => {
      if (r && isId(r.id) && typeof r.name === 'string' && r.name.trim() && !out.roster.some((x) => x.id === r.id)) {
        out.roster.push({ id: r.id, name: r.name.trim().slice(0, 20) });
      }
    });
  }
  const sh = saved.shift;
  if (sh && typeof sh === 'object' && sh.v && typeof sh.v === 'object') {
    const s = valetShift(Number(sh.start) || Date.now());
    s.open = !!sh.open;
    if (Number(sh.kept) > 0) s.kept = Number(sh.kept); // "Keep this sheet" answered at this time
    Object.keys(sh.v).forEach((id) => {
      const x = sh.v[id];
      if (!isId(id) || !x || typeof x.name !== 'string') return;
      const tk = (Array.isArray(x.tickets) ? x.tickets : [])
        .map((t, i) => [String(t), Number((x.times || [])[i]) || 0, Number((x.outs || [])[i]) || 0])
        .filter((p) => /^\d{1,6}$/.test(p[0]));
      s.v[id] = {
        name: x.name.slice(0, 20),
        tickets: tk.map((p) => p[0]),
        times: tk.map((p) => p[1]), // saves from v5 have no times: 0 = not known
        outs: tk.map((p) => p[2]), // saves before v9 have none: 0 = not marked out
        status: ['break', 'gone'].includes(x.status) ? x.status : 'ready', // v5/v6 'run' is now just ready
        since: Number(x.since) || 0,
        at: Number(x.at) || 0,
      };
    });
    const ids = (list) => (Array.isArray(list) ? list : []).filter((id, i, a) => s.v[id] && a.indexOf(id) === i);
    s.order = ids(sh.order).concat(Object.keys(s.v).filter((id) => !(sh.order || []).includes(id)));
    s.line = ids(sh.line).filter((id) => s.v[id].status === 'ready');
    s.skip = ids(sh.skip);
    out.shift = s;
    const se = saved.sent;
    if (se && s.v[se.id] && s.v[se.id].tickets.includes(String(se.t))) out.sent = { id: se.id, t: String(se.t) };
  }
  return out;
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = {
    fee, resolveEntry, nextIncrease, change, minutesParked, windows, formatWhen,
    formatTime, formatDuration, formatTicketDate, formatLongDate, formatSince,
    paidOptions, tierLabels, validateRates,
    encodeSettings, decodeSettings, inNightWindow, DEFAULT_RATES, DEFAULT_SETTINGS, swipeDir,
    drawerPrices, drawerRows, drawerTotal, migrateDrawerCounts,
    valetShift, valetNext, valetSkipped, valetOwner, valetTime, valetJoin, valetUnjoin, valetSend,
    valetSendTo, valetStale, valetReorder, valetWaiting, valetOut, valetOutUpTo, valetGive, OUT_MINS,
    valetSkip, valetToggle, valetLeave, valetChange, valetMove, valetInitials, valetClash,
    valetLoad, ordinal, nameList,
  };
}

/* ANIM-START ---------- Clock digit animations ----------
   Each digit is a cell holding its current value. When it changes, the old
   digit leaves first and only then does the new one arrive, so the two never
   sit on top of each other. (Copied as-is into the lab gallery page.) */

const ANIM_NAMES = {
  off: 'Off', slide: 'Slide', flip: 'Flip', blur: 'Fade + blur', weight: 'Weight pulse',
  roll: 'Roll down', pop: 'Pop', focus: 'Focus pull', split: 'Split',
};
const EASE_IN = 'cubic-bezier(.45,0,.9,.4)';
const EASE_OUT = 'cubic-bezier(.15,.75,.25,1)';

// Simple styles: keyframes for the old digit leaving, then the new arriving.
const ANIMS = {
  slide: {
    out: [{ transform: 'none', opacity: 1 }, { transform: 'translateY(-45%)', opacity: 0 }], outT: 200,
    in: [{ transform: 'translateY(45%)', opacity: 0 }, { transform: 'none', opacity: 1 }], inT: 420,
  },
  roll: {
    out: [{ transform: 'none', opacity: 1 }, { transform: 'translateY(45%)', opacity: 0 }], outT: 200,
    in: [{ transform: 'translateY(-45%)', opacity: 0 }, { transform: 'none', opacity: 1 }], inT: 420,
  },
  blur: {
    out: [{ opacity: 1, filter: 'blur(0)' }, { opacity: 0, filter: 'blur(.06em)' }], outT: 260,
    in: [{ opacity: 0, filter: 'blur(.08em)' }, { opacity: 1, filter: 'blur(0)' }], inT: 480,
  },
  pop: {
    out: [{ transform: 'none', opacity: 1 }, { transform: 'scale(1.18)', opacity: 0 }], outT: 170,
    in: [{ transform: 'scale(.55)', opacity: 0 }, { transform: 'scale(1.06)', opacity: 1, offset: 0.7 },
      { transform: 'none', opacity: 1 }], inT: 440,
  },
  focus: {
    out: [{ transform: 'none', opacity: 1, filter: 'blur(0)' }, { transform: 'scale(.88)', opacity: 0, filter: 'blur(.04em)' }], outT: 220,
    in: [{ transform: 'scale(1.22)', opacity: 0, filter: 'blur(.1em)' }, { transform: 'none', opacity: 1, filter: 'blur(0)' }], inT: 520,
  },
};

function digitCells(text) {
  return [...text].map((c) => '<span class="dg"><span class="dg-v">' + c + '</span></span>').join('');
}

// Show `text` in el (one cell per character). Returns how many cells animate.
// o: { style, animate, weight, delay, gap }
function setDigits(el, text, o) {
  if (el.children.length !== text.length || !el.firstElementChild.classList.contains('dg')) {
    el.innerHTML = digitCells(text);
    return 0;
  }
  let n = 0;
  [...text].forEach((c, i) => {
    const cell = el.children[i];
    const v = cell.firstElementChild;
    const from = v.textContent;
    if (from === c) return;
    if (!o.animate || !o.style || o.style === 'off' || !cell.animate) {
      cell.querySelectorAll('i').forEach((x) => x.remove());
      v.textContent = c; v.style.visibility = '';
      return;
    }
    animateCell(cell, from, c, o.style, o.weight || 100, (o.delay || 0) + n * (o.gap || 70));
    n++;
  });
  return n;
}

function animateCell(cell, from, to, style, weight, delay) {
  cell.querySelectorAll('i').forEach((x) => x.remove()); // one still running
  const v = cell.firstElementChild;
  v.textContent = to;              // keeps the cell's size
  v.style.visibility = 'hidden';
  const layer = (ch, cls) => {
    const x = document.createElement('i');
    x.textContent = ch;
    if (cls) x.className = cls;
    cell.appendChild(x);
    return x;
  };
  const run = (x, kf, dur, d, easing) =>
    x.animate(kf, { duration: dur, delay: delay + d, easing: easing || 'linear', fill: 'both' });
  // Visible only between start and end (ms from the start of this cell)
  const showOnly = (x, end) => { x.style.opacity = 0; x.animate([{ opacity: 1 }, { opacity: 1 }], { duration: delay + end }); };
  const hideUntil = (x, start) => { x.animate([{ opacity: 0 }, { opacity: 0 }], { duration: delay + start }); };
  let last;

  if (style === 'flip') {
    // Split-flap: the old top half folds down over the old bottom half, then
    // the new bottom half unfolds below the new top half.
    const T1 = 260, T2 = 320;
    showOnly(layer(from, 'bot'), T1);
    hideUntil(layer(to, 'top'), T1);
    run(layer(from, 'top flap'), [{ transform: 'perspective(2.5em) rotateX(0)' },
      { transform: 'perspective(2.5em) rotateX(-90deg)' }], T1, 0, 'cubic-bezier(.5,0,.9,.5)');
    last = run(layer(to, 'bot flap'), [{ transform: 'perspective(2.5em) rotateX(90deg)' },
      { transform: 'perspective(2.5em) rotateX(0)' }], T2, T1, 'cubic-bezier(.1,.6,.3,1)');
  } else if (style === 'split') {
    // The old digit breaks into top and bottom halves that drift apart,
    // then the new one fades in.
    const T1 = 300, T2 = 380;
    run(layer(from, 'top'), [{ transform: 'none', opacity: 1 }, { transform: 'translateY(-28%)', opacity: 0 }], T1, 0, EASE_IN);
    run(layer(from, 'bot'), [{ transform: 'none', opacity: 1 }, { transform: 'translateY(28%)', opacity: 0 }], T1, 0, EASE_IN);
    last = run(layer(to), [{ opacity: 0, transform: 'scale(.94)' }, { opacity: 1, transform: 'none' }], T2, T1, EASE_OUT);
  } else if (style === 'weight') {
    // The digit swells to the other end of the weight range, swaps, settles.
    const peak = weight >= 400 ? 100 : 600;
    run(layer(from), [{ fontWeight: weight, opacity: 1 }, { fontWeight: peak, opacity: 1, offset: 0.8 },
      { fontWeight: peak, opacity: 0 }], 300, 0, 'ease-in');
    last = run(layer(to), [{ fontWeight: peak, opacity: 0 }, { fontWeight: peak, opacity: 1, offset: 0.15 },
      { fontWeight: weight, opacity: 1 }], 620, 300, 'ease-out');
  } else {
    const a = ANIMS[style] || ANIMS.slide;
    run(layer(from), a.out, a.outT, 0, EASE_IN);
    last = run(layer(to), a.in, a.inT, a.outT, EASE_OUT);
  }

  const lastEl = last.effect && last.effect.target;
  last.finished.then(() => {
    if (!lastEl || !lastEl.isConnected) return; // replaced by a newer change
    cell.querySelectorAll('i').forEach((x) => x.remove());
    v.style.visibility = '';
  }).catch(() => {});
}
// Cards face: the whole card drops like a real flip clock. The top half of
// the old card falls toward you, then the new bottom half lands with a
// small bounce. Layers have the card's color, so nothing shows through.
function setCard(el, text, o) {
  const old = [...el.querySelectorAll('.dg-v')].map((v) => v.textContent).join('');
  if (old === text && el.querySelector('.dg')) return 0;
  setDigits(el, text, { animate: false });
  if (!o.animate || !old || old.length !== text.length || !el.animate) return 0;
  el.querySelectorAll('.card-l').forEach((x) => x.remove()); // one still running
  const delay = o.delay || 0;
  const layer = (t, cls) => {
    const x = document.createElement('span');
    x.className = 'card-l ' + cls;
    x.innerHTML = digitCells(t);
    el.appendChild(x);
    return x;
  };
  const T1 = 300, T2 = 420;
  const P = 'perspective(3em) ';
  // Under the falling flap: new top half, old bottom half (until covered)
  layer(text, 'top');
  const oldBot = layer(old, 'bot');
  oldBot.animate([{ opacity: 1 }, { opacity: 1 }], { duration: delay + T1 + T2 * 0.55 });
  oldBot.style.opacity = 0;
  layer(old, 'top flap').animate([
    { transform: P + 'rotateX(0)', filter: 'brightness(1)' },
    { transform: P + 'rotateX(-90deg)', filter: 'brightness(.55)' },
  ], { duration: T1, delay, easing: 'cubic-bezier(.55,0,.9,.45)', fill: 'both' });
  const last = layer(text, 'bot flap').animate([
    { transform: P + 'rotateX(90deg)', filter: 'brightness(.55)' },
    { transform: P + 'rotateX(0)', filter: 'brightness(1)', offset: 0.6 },
    { transform: P + 'rotateX(14deg)', filter: 'brightness(.92)', offset: 0.78 },
    { transform: P + 'rotateX(0)', filter: 'brightness(1)' },
  ], { duration: T2, delay: delay + T1, easing: 'cubic-bezier(.3,.6,.4,1)', fill: 'both' });
  const lastEl = last.effect && last.effect.target;
  last.finished.then(() => {
    if (lastEl && lastEl.isConnected) el.querySelectorAll('.card-l').forEach((x) => x.remove());
  }).catch(() => {});
  return 1;
}
/* ANIM-END */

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
      // Phones set to Reduce Motion start with animations off until chosen
      if ((!raw || !('anim' in JSON.parse(raw))) && window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
        s.anim = 'off'; s.motion = false;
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

  let clockReady = false; // no animation on the very first draw
  const shown = (el) => clockReady && document.visibilityState === 'visible' && el.getClientRects().length > 0;

  function renderClock() {
    const now = new Date();
    let h = now.getHours() % 12; if (h === 0) h = 12;
    const hh = pad(h), mm = pad(now.getMinutes());
    const ap = now.getHours() >= 12 ? 'PM' : 'AM';
    const o = { style: settings.anim, weight: settings.weight };
    document.querySelectorAll('.big-time, .sb-time').forEach((t) => {
      const animate = shown(t);
      if (settings.face === 'cards') {
        // Minutes drop first, the hour card right after
        const n = setCard(t.querySelector('[data-mm]'), mm, { animate });
        setCard(t.querySelector('[data-hh]'), hh, { animate, delay: n * 120 });
        return;
      }
      const n = setDigits(t.querySelector('[data-hh]'), hh, Object.assign({ animate }, o));
      setDigits(t.querySelector('[data-mm]'), mm, Object.assign({ animate, delay: n * 70 }, o));
    });
    document.querySelectorAll('[data-ap]').forEach((el) => {
      el.innerHTML = '<span>' + ap[0] + '</span><span>' + ap[1] + '</span>';
    });
    // "Now" clock in the checker's top bar: same digit animation as the big clock
    document.querySelectorAll('[data-ap-inline]').forEach((el) => {
      const animate = shown(el);
      const n = setDigits(el.querySelector('[data-bh]'), hh, Object.assign({ animate }, o));
      setDigits(el.querySelector('[data-bm]'), mm, Object.assign({ animate, delay: n * 70 }, o));
    });
    syncNowClock();
    $('#date').textContent = now.toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric' });
    fitSbDate(now);

    const w = windows(now, settings.rates);
    // Timeline, top to bottom: now • $9 | tick | $11 | tick | $13 | tick | $26 | tick | $39 • earlier.
    // Each tick is where the price above it ends: now − 1 h, − 2 h, − 24 h, − 48 h (from settings).
    const labels = tierLabels(settings.rates).slice(0, 3).map((l) => l.charAt(0).toLowerCase() + l.slice(1));
    const notes = labels.concat(['2nd day', '3rd day']);
    const tickRow = (d) => {
      const [hm, ap2] = formatTime(d).split(' ');
      return '<li class="tl-tick"><span class="tl-l range">' + hm + '<small>' + ap2 + '</small></span><span class="tl-mid"></span>' +
        '<span class="tl-r sub">' + (daysBetween(d, now) > 0 ? formatTicketDate(d) : '') + '</span></li>';
    };
    let html = '<li class="tl-dot tl-top"><span class="tl-l">now</span><span class="tl-mid"></span><span class="tl-r"></span></li>';
    w.forEach((win, i) => {
      html += '<li class="tl-span"><span class="tl-l tl-note">' + notes[i] + '</span><span class="tl-mid"></span>' +
        '<span class="tl-r price">$' + win.fee + '</span></li>';
      if (i < w.length - 1) html += tickRow(win.from);
    });
    html += '<li class="tl-dot tl-end"><span class="tl-l">earlier</span><span class="tl-mid"></span>' +
      '<span class="tl-r">+$' + settings.rates.day + ' each extra day</span></li>';
    $('#rows').innerHTML = html;
    rollChanged($('#rows'), prevRows);
    // StandBy timeline: $13 | $11 | $9 left to right. The ticks are where the
    // $11 window starts (now − 2 h) and where the $9 window starts (now − 1 h).
    const sb = $('#sb-rows');
    const sbAnimate = settings.motion && shown(sb);
    sb.querySelectorAll('[data-sb-price]').forEach((el) => { el.textContent = '$' + w[+el.dataset.sbPrice].fee; });
    sb.querySelectorAll('[data-sb-tick]').forEach((el) => {
      const d = w[+el.dataset.sbTick].from;
      const [hm, ap2] = formatTime(d).split(' ');
      const key = 'tick' + el.dataset.sbTick;
      // Same price-roll as the rows; on an inner span so the centering stays put
      const roll = sbAnimate && prevSbRows[key] != null && prevSbRows[key] !== hm + ap2;
      prevSbRows[key] = hm + ap2;
      el.innerHTML = '<span' + (roll ? ' class="roll"' : '') + '>' + hm + '<small>' + ap2 + '</small></span>';
    });
    sb.setAttribute('aria-label', '$' + w[2].fee + ' before ' + formatTime(w[1].from) + ', $' + w[1].fee +
      ' from ' + formatTime(w[1].from) + ', $' + w[0].fee + ' from ' + formatTime(w[0].from) + ' to now');
    clockReady = true;
  }

  // Now clock: the seconds line fills across each minute and the colon blinks
  // once a second. Both are re-synced to the real clock on every tick.
  const nowAnims = [];
  function syncNowClock() {
    const el = $('.now-clock');
    if (!el) return;
    const line = el.querySelector('.now-line i'), colon = el.querySelector('.now-colon');
    if (!settings.motion || !line.animate) {
      nowAnims.splice(0).forEach((a) => a.cancel());
      return;
    }
    if (!nowAnims.length) {
      nowAnims.push(line.animate([{ transform: 'scaleX(0)' }, { transform: 'scaleX(1)' }], { duration: 60000, iterations: Infinity }));
      nowAnims.push(colon.animate([{ opacity: 1 }, { opacity: 1, offset: 0.5 }, { opacity: 0.25, offset: 0.62 },
        { opacity: 0.25, offset: 0.9 }, { opacity: 1 }], { duration: 1000, iterations: Infinity }));
    }
    const d = new Date();
    nowAnims[0].currentTime = d.getSeconds() * 1000 + d.getMilliseconds();
    nowAnims[1].currentTime = d.getMilliseconds();
  }

  // Price rows: text that changed since the last draw rolls into place.
  const prevRows = [], prevSbRows = [];
  function rollChanged(list, prev) {
    const animate = settings.motion && shown(list);
    list.querySelectorAll('li').forEach((li, i) => {
      li.querySelectorAll('.price, .range, .sub').forEach((el, j) => {
        const key = i + ':' + j;
        if (animate && prev[key] != null && prev[key] !== el.textContent) {
          el.classList.add('roll');
          el.style.animationDelay = (i * 60) + 'ms';
        }
        prev[key] = el.textContent;
      });
    });
  }

  /* ----- Ticket checker ----- */

  const ck = {
    digits: '', ampm: null, dayOffset: 0,
    target: 'time',   // where keypad digits go: 'time' or 'other'
    paid: null,       // bill tapped (10/20/50/100) or null
    other: '',        // digits of the Other amount
    lastTap: 0,
  };

  // Calendar date the day button points at (no time typed yet)
  function offsetDate(off) { const d = new Date(); d.setDate(d.getDate() - off); return d; }

  function currentFee() {
    const e = resolveEntry(ck.digits, new Date(), ck.ampm, ck.dayOffset);
    return e && e.valid ? fee(minutesParked(e.date, new Date()), settings.rates) : null;
  }

  // One-shot animation: restart a CSS class (only with Motion effects on)
  function fx(el, cls) {
    if (!settings.motion || !el) return;
    el.classList.remove(cls);
    void el.offsetWidth;
    el.classList.add(cls);
    // Each class's keyframes share its name, so other animations ending inside it are ignored
    const end = (ev) => {
      if (ev.target !== el || ev.animationName !== cls) return;
      el.classList.remove(cls);
      el.removeEventListener('animationend', end);
      el.removeEventListener('animationcancel', end);
    };
    el.addEventListener('animationend', end);
    el.addEventListener('animationcancel', end); // screen hidden mid-way: don't replay later
  }
  const seen = { invalid: false, fee: '', change: '', hasFee: false };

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
    $('#ck-label').textContent = 'Time on the ticket' + (ck.ampm ? '' : ', AM/PM auto');
    // The ticket's real date: from the entry once typed, else the date picked
    const tDate = valid ? e.date : offsetDate(ck.dayOffset);
    $('#ck-date').textContent = formatLongDate(tDate, now);

    // AM / PM / day buttons
    $('#ck-am').classList.toggle('on', valid && e.ampm === 'AM');
    $('#ck-pm').classList.toggle('on', valid && e.ampm === 'PM');
    $('#ck-day').textContent = formatTicketDate(tDate);
    $('#ck-day').classList.toggle('on', daysBetween(tDate, now) > 0);
    // Color code: each step back (0 = today … 6 days) has its own color
    const age = String(Math.min(6, Math.max(0, daysBetween(tDate, now))));
    $('#ck-day').dataset.age = age;
    $('#ck-date').dataset.age = age;
    $('#ck-day').setAttribute('aria-label', 'Ticket date ' + formatLongDate(tDate, now) + '. Tap for the day before');

    // Result
    let soon = null; // the next price increase, when it's within the warning time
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
      // Non-breaking spaces keep the date and time together on one line
      next.textContent = n ? 'Goes to $' + n.fee + ' at ' + formatWhen(n.at, now).replace(/ /g, '\u00A0') : '';
      next.classList.toggle('warn', !!n && n.minutesLeft <= settings.warn);
      if (n && n.minutesLeft <= settings.warn) soon = n;
    }
    // Now clock: today's date like the ticket, or a countdown when the price goes up soon
    $('.now-clock').classList.toggle('soon', !!soon);
    $('[data-now-sub]').textContent = soon ? '$' + soon.fee + ' in ' + Math.max(1, soon.minutesLeft) + ' min' : formatTicketDate(now);
    $('.now-clock').setAttribute('aria-label', 'Now ' + formatTime(now) + ', ' + formatLongDate(now, now) +
      (soon ? '. Goes to $' + soon.fee + ' in ' + Math.max(1, soon.minutesLeft) + ' minutes' : ''));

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

    // Motion effects, each only when something actually changed
    const invalid = !!ck.digits && !valid;
    const feeText = valid ? feeBtn.textContent : '';
    const changeText = $('#ck-change').textContent;
    if (state.view === 'checker') {
      if (invalid && !seen.invalid) fx($('#ck-time'), 'fx-shake');         // 1. bad time
      if (feeText && feeText !== seen.fee) fx(feeBtn, 'fx-focus');          // 3. new fee
      if (changeText && changeText !== seen.change) fx($('#ck-change'), 'fx-bounce'); // 5. change
      if (valid && !seen.hasFee) fx(feeBtn, 'fx-ping');                      // 6. tap me
    }
    seen.invalid = invalid; seen.fee = feeText; seen.change = changeText; seen.hasFee = valid;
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
    // One date back from the date shown, up to 6 days, then back to today
    const now = new Date();
    const e = resolveEntry(ck.digits, now, ck.ampm, ck.dayOffset);
    const shown = e && e.valid ? daysBetween(e.date, now) : ck.dayOffset;
    ck.dayOffset = shown + 1 > 6 ? 0 : shown + 1;
    ck.target = 'time'; renderChecker(); checkerTap();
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
    const langs = settings.lang === 'both' ? ['en', 'es'] : [settings.lang === 'es' ? 'es' : 'en'];
    const since = daysBetween(e.date, now) > 0
      ? langs.map((l) => '<p class="cv-since">' + formatSince(e.date, l) + '</p>').join('') : '';
    $('#cv-parked').innerHTML = since + t.parked.map((p, i) =>
      '<p>' + p + formatDuration(mins, langs[i] || 'en') + '</p>').join('');
    $('#cv-change-label').textContent = t.change;
    $('#cv-change').textContent = c != null ? '$' + c : '';
    $('#cv-change-wrap').hidden = c == null;
    $('#cv-close').textContent = t.close;
    state.customer = true;
    $('#customer').hidden = false;
    if (settings.motion && $('#customer').animate) {
      $('#customer').animate([{ opacity: 0 }, { opacity: 1 }], { duration: 180, easing: 'ease-out' });
      $('#cv-fee').animate([{ transform: 'scale(.8)', opacity: 0 }, { transform: 'scale(1.04)', opacity: 1, offset: 0.7 },
        { transform: 'none', opacity: 1 }], { duration: 480, easing: EASE_OUT });
      if (c != null) countUp($('#cv-change'), c, 750, 260);
      fx($('#cv-total'), 'fx-track');
    }
  }
  // Change counts up from $0 to the amount
  function countUp(el, to, dur, delay) {
    const whole = Number.isInteger(to);
    const t0 = performance.now() + delay;
    el.textContent = '$0';
    const step = (t) => {
      if (!state.customer) { el.textContent = '$' + to; return; }
      const p = Math.min(1, Math.max(0, (t - t0) / dur));
      const x = to * (1 - Math.pow(1 - p, 3));
      el.textContent = p >= 1 ? '$' + to : '$' + (whole ? Math.round(x) : x.toFixed(2));
      if (p < 1) requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
  }
  function closeCustomer() {
    clearFx($('#customer'));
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

  // Settings preview clock: steps one minute every 2.4 s while Settings is open
  let pvMin = 12 * 60 + 58, pvTimer = null;
  function pvText() {
    const h = Math.floor(pvMin / 60) % 12 || 12;
    return [pad(h), pad(pvMin % 60)];
  }
  function pvStep() {
    pvMin = pvMin >= 13 * 60 + 1 ? 12 * 60 + 58 : pvMin + 1;
    const [h, m] = pvText();
    const hEl = $('#settings-body [data-pv-h]'), mEl = $('#settings-body [data-pv-m]');
    if (!hEl || !mEl) return;
    if (settings.face === 'cards') {
      const n = setCard(mEl, m, { animate: true });
      setCard(hEl, h, { animate: true, delay: n * 120 });
      return;
    }
    const o = { style: settings.anim, weight: settings.weight, animate: true };
    const n = setDigits(hEl, h, o);
    setDigits(mEl, m, Object.assign({ delay: n * 70 }, o));
  }
  function pvLoop(on) {
    clearInterval(pvTimer);
    if (on) pvTimer = setInterval(() => { if (document.visibilityState === 'visible') pvStep(); }, 2400);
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

      '<section class="group"><h2>Valets</h2><div class="card">' +
        '<div class="row col">' + head('Assume a car is out', 'After it waits this long') +
          seg('assumeOut', OUT_MINS.map((m) => [m, m + ' min'])) +
          '<p class="row-sub">Cars you don’t tap Out leave Waiting after this. They stay on the sheet.</p></div>' +
      '</div></section>' +

      '<section class="group"><h2>Look</h2><div class="card">' +
        '<div class="row col">' + head('Clock weight') +
          seg('weight', [[100, '<span class="w-sample" style="font-weight:100">5:17</span>', '<span class="w-name">Hairline</span>'],
            [300, '<span class="w-sample" style="font-weight:300">5:17</span>', '<span class="w-name">Regular</span>'],
            [600, '<span class="w-sample" style="font-weight:600">5:17</span>', '<span class="w-name">Bold</span>']]).replace('class="seg"', 'class="seg weights"') + '</div>' +
        '<div class="row col">' + head('Clock face') +
          seg('face', [['plain', 'Plain'], ['cards', 'Cards']]) + '</div>' +
        '<div class="row col">' + head('Clock animation', settings.face === 'cards' ? 'Cards drop like a flip clock' : 'When the minute changes') +
          '<div class="anim-preview" aria-hidden="true"><span class="tile" data-pv-h>' + digitCells(pvText()[0]) +
          '</span><span class="ampm"><span>P</span><span>M</span></span><span class="tile" data-pv-m>' + digitCells(pvText()[1]) + '</span></div>' +
          (settings.face === 'cards'
            ? '<p class="row-sub">With Cards, each card drops when the minute changes. Switch to Plain to pick another style.</p>'
            : seg('anim', ANIM_LIST.map((k) => [k, ANIM_NAMES[k]])).replace('class="seg"', 'class="seg anim-grid"')) + '</div>' +
        sw('motion', 'Motion effects', 'Screen changes, customer view, price rows') +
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
    if (b.dataset.seg) {
      settings[b.dataset.seg] = JSON.parse(b.dataset.val); settingsChanged();
      if (b.dataset.seg === 'anim' || b.dataset.seg === 'face') { pvStep(); pvLoop(true); }
      return;
    }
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

  /* ----- Closing (Tickets Cashiered) ----- */

  // Saved apart from settings: counts stay until "Clear counts" (a new shift).
  // Counts saved by the old Drawer screen are moved to the new rows on load.
  const DRAWER_KEY = 'parkclock.drawer.v1';
  function loadDrawer() {
    const d = { counts: {}, extras: [], start: '' };
    try {
      const saved = JSON.parse(localStorage.getItem(DRAWER_KEY) || 'null');
      if (saved && typeof saved === 'object') {
        if (saved.counts && typeof saved.counts === 'object') d.counts = migrateDrawerCounts(saved.counts, settings.rates);
        if (Array.isArray(saved.extras)) d.extras = saved.extras.filter((x) => Number(x) > 0);
        if (saved.start != null) d.start = String(saved.start);
      }
    } catch (e) { /* storage unavailable: start empty */ }
    return d;
  }
  const drawer = loadDrawer();
  const dui = { confirmClear: false, addMsg: '', open: {} };
  function saveDrawer() {
    try { localStorage.setItem(DRAWER_KEY, JSON.stringify(drawer)); } catch (e) { /* ignore */ }
  }
  saveDrawer(); // stores moved counts under their new names
  const money2 = (n) => '$' + n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const rowsNow = () => drawerRows(settings.rates, drawer.extras);
  const countOf = (k) => +drawer.counts[k] || 0;

  function drawerRowHtml(r) {
    const label = r.name + (r.price != null ? ', ' + money2(r.price) : '');
    return '<div class="row cl-row">' +
      '<span class="cl-name"><span class="cl-title">' + esc(r.name) +
        (r.extra ? '<button class="dr-remove" data-remove="' + r.price + '" aria-label="Remove ' + esc(label) + '">×</button>' : '') +
        '</span><span class="row-sub">' + esc(r.note) + '</span></span>' +
      '<span class="dr-step"><button class="dr-btn" data-step="-1" data-dk="' + r.key + '" aria-label="One less: ' + esc(label) + '">−</button>' +
      '<input class="num dr-count" data-count="' + r.key + '" inputmode="numeric" pattern="[0-9]*" value="' + esc(drawer.counts[r.key] || '') + '" placeholder="0" aria-label="How many: ' + esc(label) + '">' +
      '<button class="dr-btn" data-step="1" data-dk="' + r.key + '" aria-label="One more: ' + esc(label) + '">+</button></span>' +
      '<span class="dr-line" data-line="' + r.key + '"></span></div>';
  }

  function renderDrawer() {
    const rows = rowsNow();
    const range = (list) => list.length ? list[0].name.replace(/^HC or Pink /, '').replace(/ days$/, '') + ' to ' +
      list[list.length - 1].name.replace(/^HC or Pink /, '') + ' (' + money2(list[0].price).replace('.00', '') + ' to ' +
      money2(list[list.length - 1].price).replace('.00', '') + ')' : '';
    const group = (id, title, showLabel) => {
      const mine = rows.filter((r) => r.group === id);
      const shown = mine.filter((r) => !r.hidden);
      const extra = mine.filter((r) => r.hidden);
      // A hidden part opens by itself when any of its rows has a count
      const hasCount = extra.some((r) => countOf(r.key) > 0);
      if (hasCount) dui.open[id] = true;
      const open = !!dui.open[id];
      return '<section class="group"><h2>' + title + '</h2><div class="card">' +
        shown.map(drawerRowHtml).join('') +
        (open ? extra.map(drawerRowHtml).join('') : '') +
        (id === 'other' && open ? '<div class="row dr-add"><span class="row-label">Add a price</span><label class="money">$<input class="num" id="dr-new" inputmode="decimal" placeholder="0" aria-label="New price"></label>' +
          '<button class="pill chip" data-act="dr-add">Add</button></div>' + (dui.addMsg ? '<p class="row-msg">' + dui.addMsg + '</p>' : '') : '') +
        (extra.length && !hasCount ? '<div class="row"><button class="row-btn cl-toggle" data-toggle-group="' + id + '" aria-expanded="' + open + '">' +
          (open ? 'Hide ' : 'Show ') + showLabel + '</button></div>' : '') +
      '</div></section>';
    };
    const multiHidden = rows.filter((r) => r.group === 'multi' && r.hidden);
    const hcHidden = rows.filter((r) => r.group === 'hc' && r.hidden);
    $('#drawer-body').innerHTML =
      group('day', 'Every day') +
      group('multi', 'More than one day', range(multiHidden)) +
      group('hc', 'Handicap', range(hcHidden)) +
      group('other', 'Other', 'Children’s Med Fund and Void') +
      '<section class="group"><h2>Cash</h2><div class="card">' +
        '<div class="row"><div class="row-text"><span>Starting cash</span><span class="row-sub">What the drawer had before the first ticket</span></div>' +
        '<label class="money">$<input class="num dr-start" id="dr-start" inputmode="decimal" placeholder="0" value="' + esc(drawer.start) + '" aria-label="Starting cash"></label></div>' +
      '</div></section>' +
      '<p class="st-footer">Counts stay on this phone until you tap Clear counts.</p>' +
      (dui.confirmClear ? '<div class="dialog-back"><div class="dialog" role="alertdialog" aria-label="Clear all counts?">' +
        '<p>Clear all counts?</p><div class="dialog-btns"><button class="pill chip" data-act="dr-cancel">Cancel</button>' +
        '<button class="pill chip danger" data-act="dr-confirm">Clear</button></div></div></div>' : '');
    updateDrawerTotals();
  }

  // Totals only: typing in a box doesn't rebuild the list (keeps the keyboard open)
  function updateDrawerTotals() {
    const rows = rowsNow();
    const t = drawerTotal(rows, drawer.counts, drawer.start);
    $('#dr-tickets').textContent = t.tickets.toLocaleString('en-US');
    $('#dr-sales').textContent = money2(t.sales);
    $('#dr-total').textContent = money2(t.total);
    const start = Math.round((t.total - t.sales) * 100) / 100;
    $('#dr-sub').textContent = start ? money2(t.sales) + ' in tickets + ' + money2(start) + ' starting cash' : 'Tickets only, no starting cash entered';
    document.querySelectorAll('#drawer-body [data-line]').forEach((el) => {
      const r = rows.find((x) => x.key === el.dataset.line);
      const c = countOf(el.dataset.line);
      el.textContent = !c || !r || r.price == null ? '—' : money2(Math.round(r.price * 100) * c / 100);
      el.classList.toggle('zero', !c);
    });
  }

  const dbody = $('#drawer-body');
  dbody.addEventListener('input', (ev) => {
    const t = ev.target;
    if (t.dataset.count != null) {
      const v = t.value.replace(/\D/g, '').slice(0, 4);
      if (v !== t.value) t.value = v;
      if (v) drawer.counts[t.dataset.count] = +v; else delete drawer.counts[t.dataset.count];
    } else if (t.id === 'dr-start') {
      drawer.start = t.value.replace(/[^0-9.]/g, '');
    } else return;
    saveDrawer(); updateDrawerTotals();
  });
  dbody.addEventListener('focusin', (ev) => { if (ev.target.matches('.dr-count')) ev.target.select(); });
  dbody.addEventListener('keydown', (ev) => {
    if (ev.key !== 'Enter') return;
    if (ev.target.id === 'dr-new') { ev.preventDefault(); addDrawerPrice(); } else if (ev.target.matches('input')) ev.target.blur();
  });
  function addDrawerPrice() {
    const v = Math.round(Number($('#dr-new').value) * 100) / 100;
    if (!(v > 0 && v < 10000)) { dui.addMsg = 'Type a price above $0'; renderDrawer(); return; }
    if (drawer.extras.map(Number).includes(v)) { dui.addMsg = money2(v) + ' is already added'; renderDrawer(); return; }
    drawer.extras.push(v); dui.addMsg = ''; saveDrawer(); renderDrawer();
  }
  dbody.addEventListener('click', (ev) => {
    const b = ev.target.closest('button');
    if (!b) return;
    if (b.dataset.step) {
      const k = b.dataset.dk;
      const v = Math.max(0, Math.min(9999, countOf(k) + +b.dataset.step));
      if (v) drawer.counts[k] = v; else delete drawer.counts[k];
      const inp = dbody.querySelector('[data-count="' + k + '"]');
      if (inp) inp.value = v || '';
      fx(dbody.querySelector('[data-line="' + k + '"]'), 'fx-focus');
      saveDrawer(); updateDrawerTotals();
      return;
    }
    if (b.dataset.toggleGroup) { const g = b.dataset.toggleGroup; dui.open[g] = !dui.open[g]; renderDrawer(); return; }
    if (b.dataset.remove) {
      const p = Number(b.dataset.remove);
      drawer.extras = drawer.extras.filter((x) => Number(x) !== p);
      delete drawer.counts[String(p)];
      saveDrawer(); renderDrawer();
      return;
    }
    switch (b.dataset.act) {
      case 'dr-add': addDrawerPrice(); break;
      case 'dr-cancel': dui.confirmClear = false; renderDrawer(); break;
      case 'dr-confirm': drawer.counts = {}; dui.confirmClear = false; dui.open = {}; saveDrawer(); renderDrawer(); break;
    }
  });
  $('#drawer-clear').addEventListener('click', () => { dui.confirmClear = true; renderDrawer(); });

  /* ----- Valets ----- */

  // Saved apart from settings. roster: valets this phone knows (kept between
  // shifts). shift: today's sheet and line (kept until New shift). sent: the
  // last car sent, so Change still works after the app reopens.
  const VALET_KEY = 'parkclock.valets.v1';
  const vs = (() => {
    try { return valetLoad(JSON.parse(localStorage.getItem(VALET_KEY) || 'null')); } catch (e) { return valetLoad(null); }
  })();
  // Screen-only state: typed digits, duplicate warning, undo, open sheet, forms
  const vui = { d: '', dup: '', prev: null, sheet: null, who: null, pick: null,
    nm: '', ini: '', siAdd: false, siEdit: false, q: '', moved: null, confirmNew: false,
    tab: 'line', tabShown: 'line', car: null, note: null };
  // Waiting cars: a wait of this many minutes or more shows in orange
  const W_LATE = 10;
  function saveValets() {
    try { localStorage.setItem(VALET_KEY, JSON.stringify({ roster: vs.roster, shift: vs.shift, sent: vs.sent })); } catch (e) { /* ignore */ }
  }
  const vShift = () => vs.shift || (vs.shift = valetShift(Date.now()));
  const cars = (n) => n + (n === 1 ? ' car' : ' cars');
  const vMins = (x) => Math.max(0, Math.floor((Date.now() - x.since) / MIN));
  const nameOf = (id) => { const s = vShift(); return s.v[id] ? s.v[id].name : id; };
  function shiftLabel(start, withYear) {
    const d = new Date(start);
    return d.toLocaleDateString('en-US', { weekday: 'short' }) + ' ' + (d.getMonth() + 1) + '/' + d.getDate() +
      (withYear ? '/' + String(d.getFullYear()).slice(-2) : '') + ' · ' + (d.getHours() < 12 ? 'AM' : 'PM') + ' shift';
  }
  // The last car sent, if it's still on that valet's row
  function vSent() {
    const s = vShift(), x = vs.sent;
    return x && s.v[x.id] && s.v[x.id].tickets.includes(x.t) ? x : null;
  }
  function setShift(ns) { vs.shift = ns; saveValets(); }

  // Adds a valet to the roster (if new) and to today's line
  function vJoin(id, name) {
    let s = vShift();
    if (!s.order.length) s = Object.assign(valetClone(s), { start: Date.now() }); // shift starts at the first sign-in
    if (!vs.roster.some((r) => r.id === id)) vs.roster.push({ id, name });
    setShift(valetJoin(s, id, name, Date.now()));
  }

  /* Line screen */

  let vdrag = null; // a press on a line row: { id, row, active, ... } (see Line: press and hold)
  function renderValets() {
    if (vdrag && vdrag.active) { vdrag.redraw = true; return; } // redrawn on drop
    const s = vShift(), v = s.v, ids = Object.keys(v);
    const here = ids.filter((id) => v[id].status !== 'gone');
    const skipped = valetSkipped(s);
    const nextId = valetNext(s);
    const after = s.line.filter((id) => !skipped.includes(id) && id !== nextId).slice(0, 2).map((id) => v[id].name);
    const owner = vui.d ? valetOwner(s, vui.d) : null;
    const isDup = !!owner && vui.dup === vui.d;
    const sent = vSent();
    const now = Date.now(), wait = valetWaiting(s, now, settings.assumeOut);
    // Out or Give just now: its message and Undo last until the next change to the shift
    const note = vui.note && vui.note.after === vs.shift ? vui.note : null;

    $('#v-today').textContent = shiftLabel(s.start);

    let sub = here.length ? 'Everyone is on break' : 'Add valets as they get here';
    if (nextId) {
      sub = (skipped.length ? 'Skipped ' + nameList(skipped.map(nameOf)) + ' · ' : '') +
        nextId + ' · ' + cars(v[nextId].tickets.length);
    }
    $('#v-up').innerHTML =
      '<div class="v-up-top"><span class="v-cap">Up next</span><span>' + (nextId ? ordinal(v[nextId].tickets.length + 1) + ' car today' : '') + '</span></div>' +
      '<div class="v-up-row"><span class="v-up-name' + (nextId ? '' : ' none') + '">' + esc(nextId ? v[nextId].name : 'Nobody') + '</span>' +
        (nextId && s.line.length > 1 ? '<button class="pill chip v-mini" data-v="skip" aria-label="Skip ' + esc(v[nextId].name) + ' for this car">Skip</button>' : '') +
      '</div><p class="v-up-sub">' + esc(sub) +
        (nextId && after.length ? '<span class="v-then"> · then ' + esc(after.join(', ')) + '</span>' : '') + '</p>';
    fitUpName();

    const dg = $('#v-digits');
    dg.textContent = vui.d || '—';
    dg.classList.toggle('empty', !vui.d);
    const send = $('#v-send');
    const canSend = !!(vui.d && nextId);
    send.disabled = !canSend;
    send.classList.toggle('dup', canSend && isDup);
    send.textContent = nextId ? 'Send ' + v[nextId].name + (isDup ? ' anyway' : '') : 'Send';
    // No room for the name beside "anyway": it's right above in big type
    if (isDup && canSend && send.getClientRects().length && send.scrollWidth > send.clientWidth) send.textContent = 'Send anyway';

    let msg = vui.d ? '' : 'Type the number on the customer’s ticket.', cls = ''; // the list header says what to do once typed
    if (isDup) { msg = '#' + vui.d + ' is already on ' + v[owner].name + '’s row. Send again to use it anyway.'; cls = 'dup'; }
    else if (note) { msg = note.text; cls = note.cls; }
    else if (sent) { msg = 'Write ' + sent.id + ' on #' + sent.t; cls = 'sent'; }
    else if (!nextId) msg = here.length ? 'Tap Back when a valet returns.' : 'Tap Add valet when someone gets here.';
    $('#v-msg').innerHTML = '<span class="v-msg-text ' + cls + '">' + esc(msg) + '</span>' +
      (note && !isDup ? '<button class="pill chip v-mini" data-v="nundo">Undo</button>' : '') +
      (sent && !note && !isDup ? '<button class="pill chip v-mini" data-v="change" aria-label="Change who got #' + sent.t + '">Change</button>' : '') +
      (sent && !note && vui.prev && !isDup ? '<button class="pill chip v-mini" data-v="undo">Undo</button>' : '');

    // Line or Waiting. With a number typed, any valet in the line can be tapped to send them.
    const tab = vui.tab, picking = tab === 'line' && !!vui.d && here.length > 0;
    const tl = $('#v-tabs [data-vtab="line"]'), tw = $('#v-tabs [data-vtab="wait"]');
    tl.textContent = 'Line · ' + here.length; tl.setAttribute('aria-pressed', tab === 'line');
    tw.textContent = 'Waiting · ' + wait.length; tw.setAttribute('aria-pressed', tab === 'wait');
    $('#v-count').textContent = tab === 'wait' ? (wait.length ? 'Oldest first' : '') : picking ? 'Or tap a valet' : '';
    $('#v-count').classList.toggle('on', picking);
    $('#v-add').hidden = tab === 'wait' || picking;
    fitHeadNote();
    const rowsEl = $('#v-rows');
    const keep = vui.tabShown === tab ? rowsEl.scrollTop : 0; // a new tab starts at the top
    vui.tabShown = tab;
    if (tab === 'wait') {
      rowsEl.innerHTML = wait.length ? wait.map((c, k) => waitRow(c, k, wait, now)).join('')
        : '<p class="v-empty">Nobody is waiting. Cars you send show up here, oldest first.</p>';
      rowsEl.scrollTop = keep;
      return;
    }
    const order = s.line.concat(here.filter((id) => v[id].status === 'break'));
    rowsEl.innerHTML = order.length ? order.map((id, i) => {
      const x = v[id], st = x.status, up = id === nextId, sk = skipped.includes(id), n = x.tickets.length;
      let rsub = 'Ready', rcls = '';
      if (up) { rsub = 'Up next'; rcls = 'up'; }
      else if (sk) rsub = 'Skipped for this car';
      else if (st === 'break') { rsub = 'On break · ' + vMins(x) + ' min'; rcls = 'brk'; }
      else if (!n) rsub = 'Just got here';
      return '<div class="v-row" data-row="' + id + '"' + (s.line.includes(id) ? ' data-line' : '') + '>' +
        '<span class="v-pos">' + (st === 'break' ? '' : i + 1) + '</span>' +
        '<button class="v-who" ' + (picking ? 'data-sendto="' + id + '" aria-label="Send ' + esc(x.name) + ' for #' + vui.d + '"'
          : 'data-who="' + id + '" aria-label="' + esc(x.name) + ', ' + esc(rsub) + ', ' + cars(n) + '. More options"') + '>' +
          '<span class="v-badge' + (up ? ' up' : '') + '">' + id + '</span>' +
          '<span class="v-nm"><span class="v-name' + (st === 'break' ? ' off' : '') + '">' + esc(x.name) + '</span>' +
          '<span class="v-sub ' + rcls + '">' + esc(rsub) + (up || rsub === 'Ready' ? '<span class="v-sub-cars"> · ' + cars(n) + '</span>' : '') + '</span></span>' +
          '<span class="v-cars">' + cars(n) + '</span></button>' +
        (picking
          ? '<button class="v-act send' + (isDup ? ' dup' : '') + '" data-sendto="' + id + '" aria-label="Send ' + esc(x.name) + ' for #' + vui.d + '">Send</button></div>'
          : '<button class="v-act" data-toggle="' + id + '" aria-label="' + (st === 'ready' ? 'Put ' + esc(x.name) + ' on break' : esc(x.name) + ' is back') + '">' +
            (st === 'ready' ? 'Break' : 'Back') + '</button></div>');
    }).join('') : '<p class="v-empty">Nobody yet. Tap Add valet as each one gets here.</p>';
    rowsEl.scrollTop = keep;
  }

  // A waiting car: its place in the order, whose it is, how long it has waited, and Out.
  // "after #204": that valet has an older car to get first.
  const waitFor = (m) => m < 1 ? 'Now' : m + ' min';
  const carKey = (c) => ' data-cid="' + c.id + '" data-ci="' + c.i + '" data-ct="' + c.t + '"';
  function waitRow(c, k, wait, now) {
    const m = Math.floor((now - c.at) / MIN);
    const older = wait.slice(0, k).filter((o) => o.id === c.id);
    const sub = nameOf(c.id) + (older.length ? ' · after #' + older[older.length - 1].t : '');
    return '<div class="v-row w-row">' +
      '<span class="v-pos">' + (k + 1) + '</span>' +
      '<button class="v-who" data-w="open"' + carKey(c) + ' aria-label="#' + c.t + ', ' + esc(sub) + ', ' +
        (m < 1 ? 'just sent' : 'waiting ' + m + ' min') + '. More options">' +
        '<span class="v-badge">' + c.id + '</span>' +
        '<span class="v-nm"><span class="w-t">#' + c.t + '</span>' +
          '<span class="w-wait' + (m >= W_LATE ? ' late' : '') + '">' + waitFor(m) + '</span>' +
          '<span class="v-sub">' + esc(sub) + '</span></span></button>' +
      '<button class="v-act" data-w="out"' + carKey(c) + ' aria-label="#' + c.t + ' is out">Out</button></div>';
  }
  const carOf = (b) => ({ id: b.dataset.cid, i: +b.dataset.ci, t: b.dataset.ct });
  // The car whose sheet is open, if it's still on that row
  function vCar() {
    const c = vui.car, x = c && vShift().v[c.id];
    return x && x.tickets[c.i] === c.t ? c : null;
  }
  // Out and Give: the shift changes, with a message and Undo
  function vNote(ns, text, cls, before) {
    vui.prev = null; vui.dup = '';
    setShift(ns);
    vui.note = { text, cls, before, after: vs.shift };
  }
  function vOut(ns, text) {
    const s = vShift();
    if (ns !== s) vNote(ns, text, 'note', { shift: s, sent: vs.sent });
    vCloseOver(); renderValets();
    if (ns !== s) fx($('#v-msg'), 'fx-focus');
  }
  function vNoteUndo() {
    const n = vui.note;
    if (!n || n.after !== vs.shift) return;
    vs.sent = n.before.sent;
    setShift(n.before.shift);
    vui.note = null;
    renderValets();
  }
  // The car goes to `to`, who is in today's shift by now. before: to undo it all.
  function vGiveTo(to, before) {
    const c = vCar(), s = vShift();
    const ns = c ? valetGive(s, c.id, c.i, to) : s;
    if (ns === s) { vCloseOver(); renderValets(); return; }
    if (vs.sent && vs.sent.id === c.id && vs.sent.t === c.t) vs.sent = { id: to, t: c.t }; // Change follows the car
    vNote(ns, 'Write ' + to + ' on #' + c.t, 'sent', before);
    vCloseOver(); renderValets(); fx($('#v-msg'), 'fx-focus');
  }
  // "#204 and #3301", or "#204, #3301 and 5 more"
  const tList = (cs) => cs.length > 3 ? '#' + cs[0].t + ', #' + cs[1].t + ' and ' + (cs.length - 2) + ' more' : nameList(cs.map((c) => '#' + c.t));

  // The up-next name shrinks to fit beside Skip (down to 60%); only a very long name then ends in "…"
  function fitUpName() {
    const el = document.querySelector('#v-up .v-up-name');
    if (!el || !el.getClientRects().length) return;
    el.style.fontSize = '';
    if (el.scrollWidth <= el.clientWidth) return;
    const full = parseFloat(getComputedStyle(el).fontSize);
    el.style.fontSize = Math.max(full * 0.6, Math.floor(full * el.clientWidth / el.scrollWidth)) + 'px';
  }
  // "Oldest first" and "Or tap a valet" are only hints: on a narrow screen they don't show rather than end in "…"
  function fitHeadNote() {
    const el = $('#v-count');
    el.classList.remove('nofit');
    if (el.getClientRects().length && el.scrollWidth > el.clientWidth) el.classList.add('nofit');
  }
  window.addEventListener('resize', () => { if (state.view === 'valets') { fitUpName(); fitHeadNote(); } });

  /* ----- Line: press and hold a valet for half a second, then drag to change the order ----- */

  const V_HOLD = 500, V_SLOP = 8, V_EDGE = 44;
  let vDragEnded = 0;
  const vRows = $('#v-rows');
  function vDragClear() {
    if (!vdrag) return;
    clearTimeout(vdrag.timer);
    cancelAnimationFrame(vdrag.raf);
    if (vdrag.rows) vdrag.rows.forEach((r) => { r.style.transform = ''; r.classList.remove('lifted'); });
    vRows.classList.remove('dragging');
  }
  // Where the lifted row is, and which place it would drop into
  function vDragLayout() {
    const d = vdrag;
    const lo = -d.from * d.pitch - d.pitch / 2, hi = (d.rows.length - 1 - d.from) * d.pitch + d.pitch / 2;
    const dy = Math.max(lo, Math.min(hi, d.y - d.y0 + vRows.scrollTop - d.scroll0));
    d.to = Math.max(0, Math.min(d.rows.length - 1, d.from + Math.round(dy / d.pitch)));
    d.rows.forEach((r, i) => {
      if (i === d.from) { r.style.transform = 'translateY(' + dy + 'px) scale(1.03)'; return; }
      const shift = d.from < d.to && i > d.from && i <= d.to ? -d.pitch : d.to < d.from && i >= d.to && i < d.from ? d.pitch : 0;
      r.style.transform = shift ? 'translateY(' + shift + 'px)' : '';
    });
  }
  // Near the top or bottom of the list: scroll it, faster the closer to the edge.
  // Only once the finger has moved since pickup, so holding a row that sits at
  // the edge doesn't start scrolling by itself.
  function vDragScroll() {
    const d = vdrag;
    if (!d || !d.active) return;
    if (Math.abs(d.y - d.yLift) > V_SLOP) d.moved = true;
    const r = vRows.getBoundingClientRect();
    const v = !d.moved ? 0 : d.y < r.top + V_EDGE ? -(r.top + V_EDGE - d.y) : d.y > r.bottom - V_EDGE ? d.y - (r.bottom - V_EDGE) : 0;
    if (v) {
      const before = vRows.scrollTop;
      vRows.scrollTop += Math.max(-12, Math.min(12, v / 4));
      if (vRows.scrollTop !== before) vDragLayout();
    }
    d.raf = requestAnimationFrame(vDragScroll);
  }
  function vDragStart() {
    const d = vdrag;
    if (!d || !d.row.isConnected) { vdrag = null; return; }
    d.rows = [...vRows.querySelectorAll('.v-row[data-line]')];
    d.from = d.rows.indexOf(d.row);
    if (d.from < 0) { vdrag = null; return; }
    d.pitch = d.rows.length > 1 ? d.rows[1].offsetTop - d.rows[0].offsetTop : d.row.offsetHeight;
    d.scroll0 = vRows.scrollTop; d.to = d.from; d.active = true; d.yLift = d.y; d.moved = false;
    vRows.classList.add('dragging');
    d.row.classList.add('lifted');
    // Light buzz on Android; iPhone has no vibration for web pages, so it's skipped.
    // Chrome only allows it after a real tap on the page (opening Valets is one).
    try {
      const ua = navigator.userActivation;
      if (navigator.vibrate && (!ua || ua.hasBeenActive)) navigator.vibrate(10);
    } catch (e) { /* skip quietly */ }
    vDragLayout();
    d.raf = requestAnimationFrame(vDragScroll);
  }
  function vDragEnd(drop) {
    const d = vdrag;
    if (!d) return;
    const wasActive = d.active, id = d.id, to = d.to, from = d.from;
    vDragClear();
    vdrag = null;
    if (!wasActive) return; // a quick tap: the click does what it always did
    vDragEnded = Date.now(); // the release isn't also a tap
    if (drop && to !== from) {
      vui.prev = null; // like Skip and Break, a change to the line ends Undo
      setShift(valetReorder(vShift(), id, to));
    }
    renderValets();
  }
  vRows.addEventListener('pointerdown', (ev) => {
    if (!ev.isPrimary || (ev.pointerType === 'mouse' && ev.button !== 0)) return;
    const row = ev.target.closest('.v-row[data-line]');
    vDragClear(); vdrag = null;
    if (!row) return;
    vdrag = { id: row.dataset.row, row, x0: ev.clientX, y0: ev.clientY, y: ev.clientY, pid: ev.pointerId, active: false };
    vdrag.timer = setTimeout(vDragStart, V_HOLD);
  }, { passive: true });
  window.addEventListener('pointermove', (ev) => {
    const d = vdrag;
    if (!d || ev.pointerId !== d.pid) return;
    d.y = ev.clientY;
    if (d.active) vDragLayout();
    else if (Math.hypot(ev.clientX - d.x0, ev.clientY - d.y0) > V_SLOP) { vDragClear(); vdrag = null; } // moved before the hold: scrolling
  }, { passive: true });
  window.addEventListener('pointerup', (ev) => { if (vdrag && ev.pointerId === vdrag.pid) vDragEnd(true); }, { passive: true });
  window.addEventListener('pointercancel', (ev) => { if (vdrag && ev.pointerId === vdrag.pid) vDragEnd(false); }, { passive: true });
  // While dragging, the finger moves the row, not the list
  vRows.addEventListener('touchmove', (ev) => { if (vdrag && vdrag.active) ev.preventDefault(); }, { passive: false });
  vRows.addEventListener('contextmenu', (ev) => ev.preventDefault()); // Android long-press menu
  vRows.addEventListener('click', (ev) => {
    if (Date.now() - vDragEnded < 400) { ev.stopPropagation(); ev.preventDefault(); }
  }, true);

  function vPress(k) {
    if (k === 'clear') { vui.d = ''; vui.dup = ''; }
    else if (k === 'del') { vui.d = vui.d.slice(0, -1); vui.dup = ''; }
    else if (vui.d.length < 6) { vui.d += k; vui.dup = ''; vui.prev = null; } // typing the next ticket ends Undo
    renderValets();
  }
  // Send: to the valet up next, or to whoever was tapped
  function vSend(to) {
    const s = vShift(), id = to || valetNext(s);
    if (!vui.d || !id || !s.v[id]) return;
    if (valetOwner(s, vui.d) && vui.dup !== vui.d) { vui.dup = vui.d; vui.prev = null; renderValets(); fx($('#v-msg'), 'fx-focus'); return; }
    vui.prev = { shift: s, sent: vs.sent };
    vs.sent = { id, t: vui.d };
    setShift(valetSendTo(s, vui.d, id, Date.now()));
    vui.d = ''; vui.dup = '';
    renderValets();
    fx($('#v-msg'), 'fx-focus');
  }
  function vUndo() {
    if (!vui.prev) return;
    const t = vSent() ? vSent().t : '';
    vs.sent = vui.prev.sent;
    setShift(vui.prev.shift);
    vui.prev = null; vui.d = t; vui.dup = '';
    renderValets();
  }

  $('#v-keys').addEventListener('click', (ev) => { const b = ev.target.closest('[data-vk]'); if (b) vPress(b.dataset.vk); });
  $('#v-send').addEventListener('click', () => vSend());
  $('#v-add').addEventListener('click', () => { vui.sheet = 'add'; vui.nm = ''; vui.ini = ''; renderVOver(); });
  $('#valets').addEventListener('click', (ev) => {
    const b = ev.target.closest('button');
    if (!b) return;
    if (b.dataset.vtab) { vui.tab = b.dataset.vtab; renderValets(); }
    else if (b.dataset.w === 'open') { vui.car = carOf(b); vui.sheet = 'car'; renderVOver(); }
    else if (b.dataset.w === 'out') { const c = carOf(b); vOut(valetOut(vShift(), [c], Date.now()), '#' + c.t + ' is out.'); }
    else if (b.dataset.v === 'nundo') vNoteUndo();
    else if (b.dataset.v === 'skip') { vui.prev = null; vui.dup = ''; setShift(valetSkip(vShift())); renderValets(); }
    else if (b.dataset.v === 'change') { vui.sheet = 'pick'; renderVOver(); }
    else if (b.dataset.v === 'undo') vUndo();
    else if (b.dataset.sendto) vSend(b.dataset.sendto);
    else if (b.dataset.who) { vui.sheet = 'who'; vui.who = b.dataset.who; renderVOver(); }
    else if (b.dataset.toggle) { vui.prev = null; vui.dup = ''; setShift(valetToggle(vShift(), b.dataset.toggle, Date.now())); renderValets(); }
  });
  // Physical keyboard on the line screen
  document.addEventListener('keydown', (ev) => {
    if (state.view !== 'valets' || vui.sheet || ev.target.matches('input')) return;
    if (/^[0-9]$/.test(ev.key)) vPress(ev.key);
    else if (ev.key === 'Backspace') vPress('del');
    else if (ev.key === 'Escape') vPress('clear');
    else if (ev.key === 'Enter') vSend();
  });

  /* Bottom sheets */

  const vBadge = (id, cls) => '<span class="v-badge ' + (cls || '') + '">' + id + '</span>';
  function vForm() {
    const today = vShift().v[vui.ini];
    const clash = valetClash(vs.roster, vui.ini) || (today ? today.name : '');
    const nm = vui.nm.trim();
    const ok = !!nm && vui.ini.length >= 2 && !clash;
    return { clash, ok, nm, note: clash ? vui.ini + ' is already ' + clash + '. Use different initials.' : 'Initials are what you write on the ticket.' };
  }
  const vFormHtml = (pre) =>
    '<div class="v-form">' +
      '<label>Name<input class="v-input" id="' + pre + '-nm" value="' + esc(vui.nm) + '" placeholder="First name" autocomplete="off" autocapitalize="words" maxlength="20" enterkeyhint="next"></label>' +
      '<label>Initials<input class="v-input ini" id="' + pre + '-ini" value="' + esc(vui.ini) + '" placeholder="AB" autocomplete="off" autocapitalize="characters" maxlength="3" enterkeyhint="done"></label>' +
    '</div><p class="v-note" id="' + pre + '-note">' + esc(vForm().note) + '</p>';
  // Typing in a form updates only its note and button, so the keyboard stays up
  function vFormUpdate(pre, btnText) {
    const f = vForm(), note = $('#' + pre + '-note'), btn = $('#' + pre + '-go');
    if (note) { note.textContent = f.note; note.classList.toggle('warn', !!f.clash); }
    if (btn) { btn.disabled = !f.ok; if (btnText) btn.textContent = btnText(f); }
  }
  const addText = (f) => 'Add ' + (f.nm || 'valet') + ' to the line';
  const giveText = (f) => 'Add ' + (f.nm || 'them') + ' and give #' + (vui.car ? vui.car.t : '');

  function renderVOver() {
    const el = $('#v-over'), s = vShift(), v = s.v;
    const sent = vSent();
    let h = '';
    const opt = (attrs, inner, cls) => '<button class="v-opt ' + (cls || '') + '" ' + attrs + '>' + inner + '</button>';
    const cancel = '<button class="v-cancel" data-o="close">Cancel</button>';
    if (vui.sheet === 'pick' && sent) {
      const ids = s.line.concat(Object.keys(v).filter((id) => v[id].status === 'break'));
      h = '<p class="v-p-title">Who picked up #' + sent.t + '?</p><p class="v-p-sub">Tap the valet who actually picked it up.</p>' +
        ids.map((id) => {
          const cur = id === sent.id, st = v[id].status;
          return opt('data-pick="' + id + '" aria-label="' + (cur ? 'Keep #' + sent.t + ' with ' : 'Give #' + sent.t + ' to ') + esc(v[id].name) + '"',
            vBadge(id, 'big') + '<span class="v-opt-main">' + esc(v[id].name) + '</span><span class="v-opt-note' + (cur ? ' cur' : '') + '">' +
            (cur ? 'You sent' : st === 'break' ? 'On break' : '') + '</span>', cur ? 'cur' : '');
        }).join('') + cancel;
    } else if (vui.sheet === 'spick' && vui.pick && v[vui.pick.id] && v[vui.pick.id].tickets[vui.pick.i] === vui.pick.t) {
      const own = vui.pick.id, pt = vui.pick.t, when = valetTimes(v[own])[vui.pick.i];
      h = '<p class="v-p-title">Who picked up #' + pt + '?</p><p class="v-p-sub">' + (when ? 'Sent at ' + formatTime(new Date(when)) + '. ' : '') +
        'Tap the valet who actually picked it up.</p>' +
        s.order.map((id) => {
          const cur = id === own;
          return opt('data-spick="' + id + '" aria-label="' + (cur ? 'Keep #' + pt + ' with ' : 'Give #' + pt + ' to ') + esc(v[id].name) + '"',
            vBadge(id, 'big') + '<span class="v-opt-main">' + esc(v[id].name) + '</span><span class="v-opt-note' + (cur ? ' cur' : '') + '">' +
            (cur ? 'On the sheet now' : v[id].status === 'gone' ? 'Left' : '') + '</span>', cur ? 'cur' : '');
        }).join('') + cancel;
    } else if (vui.sheet === 'who' && v[vui.who]) {
      const w = v[vui.who], st = w.status, pos = s.line.indexOf(vui.who);
      const moveOpt = (o, label, note, off) => opt('data-o="' + o + '"' + (off ? ' disabled' : ''),
        '<span class="v-opt-main">' + label + '</span><span class="v-opt-note">' + note + '</span>', 'col');
      h = '<div class="v-p-who">' + vBadge(vui.who, 'huge') + '<span><span class="v-p-title">' + esc(w.name) + '</span><span class="v-p-sub" aria-live="polite">' + cars(w.tickets.length) + ' today' +
          (pos >= 0 ? ' · ' + ordinal(pos + 1) + ' in line' : '') + '</span></span></div>' +
        (pos >= 0 && s.line.length > 1
          ? moveOpt('up', 'Move up', pos === 0 ? 'Already at the front of the line.' : 'One place closer to the front of the line.', pos === 0) +
            moveOpt('down', 'Move down', pos === s.line.length - 1 ? 'Already at the end of the line.' : 'One place further back in the line.', pos === s.line.length - 1)
          : '') +
        opt('data-o="toggle"', '<span class="v-opt-main">' + (st === 'ready' ? 'Take a break' : 'Back from break') + '</span>' +
          '<span class="v-opt-note">' + (st === 'ready' ? 'Comes off the line until you tap Back.' : 'Goes to the end of the line.') + '</span>', 'col') +
        opt('data-o="leave"', '<span class="v-opt-main">Left for the day</span><span class="v-opt-note">Comes off the line. Their cars stay on the sheet.</span>', 'col danger') +
        cancel;
    } else if (vui.sheet === 'car' && vCar()) {
      // A waiting car: give it to someone else, or mark it out (with the ones before it)
      const c = vCar(), w = valetWaiting(s, Date.now(), settings.assumeOut);
      const k = w.findIndex((x) => x.id === c.id && x.i === c.i), before = k > 0 ? w.slice(0, k) : [];
      const m = k >= 0 ? Math.floor((Date.now() - w[k].at) / MIN) : 0;
      const col = (o, main, note) => opt('data-o="' + o + '"', '<span class="v-opt-main">' + main + '</span><span class="v-opt-note">' + note + '</span>', 'col');
      h = '<div class="v-p-car"><span class="v-p-title">#' + c.t + '</span><span class="v-p-sub">' + esc(v[c.id].name) + ' has it' +
          (k >= 0 ? ' · came ' + ordinal(k + 1) + ' · ' + (m < 1 ? 'just sent' : 'waiting ' + m + ' min') : '') + '</span></div>' +
        col('give', 'Give to someone else', 'Another valet takes it.' + (k >= 0 ? ' It stays ' + ordinal(k + 1) + ' in order.' : '')) +
        (k >= 0 ? col('out1', 'Out', 'The car is with its customer.') : '') +
        (before.length ? col('outupto', 'Out, with the ' + before.length + ' before it', esc(tList(before)) + (before.length === 1 ? ' is' : ' are') + ' out too.') : '') +
        cancel;
    } else if (vui.sheet === 'give' && vCar()) {
      // Who's getting it: anyone today, a valet from the list, or someone new. Helpers are valets: they stay.
      const c = vCar(), w = valetWaiting(s, Date.now(), settings.assumeOut);
      const k = w.findIndex((x) => x.id === c.id && x.i === c.i);
      const today = s.line.concat(Object.keys(v).filter((id) => v[id].status === 'break'));
      const gone = s.order.filter((id) => v[id].status === 'gone');
      const known = vs.roster.filter((r) => !v[r.id]);
      const row = (attr, id, name, note, cur) => opt(attr + '="' + id + '" aria-label="' + (cur ? 'Keep #' + c.t + ' with ' : 'Give #' + c.t + ' to ') + esc(name) + '"',
        vBadge(id, 'big') + '<span class="v-opt-main">' + esc(name) + '</span><span class="v-opt-note' + (cur ? ' cur' : '') + '">' + note + '</span>', cur ? 'cur' : '');
      h = '<p class="v-p-title">Who’s getting #' + c.t + '?</p><p class="v-p-sub">' + (k >= 0 ? 'It stays ' + ordinal(k + 1) + ' in order. ' : '') +
          'Whoever takes it goes to the end of the line.</p>' +
        today.map((id) => {
          const n = w.filter((x) => x.id === id).length;
          return row('data-give', id, v[id].name, id === c.id ? 'Has it now' : v[id].status === 'break' ? 'On break' : n ? n + ' waiting' : 'Free', id === c.id);
        }).join('') +
        (gone.length ? '<p class="v-p-head">Left earlier today</p>' + gone.map((id) => row('data-giveback', id, v[id].name, 'Joins the line')).join('') : '') +
        (known.length ? '<p class="v-p-head">Your valets</p>' + known.map((r) => row('data-giveknown', r.id, r.name, 'Joins the line')).join('') : '') +
        '<p class="v-p-head">Someone new: joins the line and stays</p>' + vFormHtml('vg') +
        '<button class="v-primary" id="vg-go" data-o="givenew"' + (vForm().ok ? '' : ' disabled') + '>' + esc(giveText(vForm())) + '</button>' + cancel;
    } else if (vui.sheet === 'add') {
      const gone = s.order.filter((id) => v[id].status === 'gone');
      const known = vs.roster.filter((r) => !v[r.id]);
      h = '<p class="v-p-title">Who just got here?</p><p class="v-p-sub">They go to the end of the line.</p>' +
        (gone.length ? '<p class="v-p-head">Left earlier today</p>' + gone.map((id) =>
          opt('data-back="' + id + '" aria-label="Add ' + esc(v[id].name) + ' back to the line"', vBadge(id) + '<span class="v-opt-main">' + esc(v[id].name) + '</span><span class="v-opt-go">Add back</span>')).join('') : '') +
        (known.length ? '<p class="v-p-head">Your valets</p>' + known.map((r) =>
          opt('data-known="' + r.id + '" aria-label="Add ' + esc(r.name) + ' to the line"', vBadge(r.id) + '<span class="v-opt-main">' + esc(r.name) + '</span><span class="v-opt-go">Add</span>')).join('') : '') +
        ((gone.length || known.length) ? '<p class="v-p-head">Someone new</p>' : '') +
        vFormHtml('va') +
        '<button class="v-primary" id="va-go" data-o="addnew"' + (vForm().ok ? '' : ' disabled') + '>' + esc(addText(vForm())) + '</button>' + cancel;
    }
    if (vui.sheet === 'stale' && s.order.length) {
      const n = s.order.reduce((k, id) => k + v[id].tickets.length, 0);
      h = '<p class="v-p-title">Start a new shift?</p><p class="v-p-sub">This sheet is from ' + esc(shiftLabel(s.start)) + ' · ' + cars(n) + '. ' +
        'A new shift clears the sheet and the line. Your list of valets stays.</p>' +
        '<button class="v-primary" data-o="newshift">New shift</button>' +
        '<button class="v-cancel" data-o="keep">Keep this sheet</button>';
    }
    if (!h) { el.hidden = true; el.innerHTML = ''; vui.sheet = null; return; }
    const label = (h.match(/v-p-title">([^<]*)/) || [])[1] || 'Valets';
    el.innerHTML = '<div class="v-panel" role="dialog" aria-modal="true" aria-label="' + label + '">' + h + '</div>';
    if (el.hidden) { el.hidden = false; fx(el.firstChild, 'fx-sheet'); }
  }
  function vCloseOver() { vui.sheet = null; vui.who = null; vui.pick = null; vui.car = null; renderVOver(); }

  const over = $('#v-over');
  over.addEventListener('click', (ev) => {
    if (ev.target === over) { if (vui.sheet !== 'stale') vCloseOver(); return; } // tap outside the sheet
    const b = ev.target.closest('button');
    if (!b) return;
    const s = vShift(), now = Date.now();
    if (b.dataset.pick) {
      const sent = vSent();
      if (sent && b.dataset.pick !== sent.id) {
        setShift(valetChange(s, sent.t, b.dataset.pick, now, sent.id));
        vs.sent = { id: b.dataset.pick, t: sent.t }; saveValets();
        vui.prev = null; vui.dup = '';
      }
      vCloseOver(); renderValets(); fx($('#v-msg'), 'fx-focus');
    } else if (b.dataset.spick) {
      const { t, id: from, i } = vui.pick, to = b.dataset.spick;
      if (from !== to) {
        setShift(valetMove(s, t, to, from, i));
        if (vs.sent && vs.sent.t === t && vs.sent.id === from) { vs.sent = { id: to, t }; saveValets(); }
        vui.moved = { t, to }; vui.q = ''; $('#vs-q').value = ''; vui.prev = null;
      }
      vCloseOver(); renderVSheet();
    } else if (b.dataset.give) {
      vGiveTo(b.dataset.give, { shift: s, sent: vs.sent }); // the one who has it: nothing changes
    } else if (b.dataset.giveback) {
      const before = { shift: s, sent: vs.sent };
      setShift(valetJoin(s, b.dataset.giveback, s.v[b.dataset.giveback].name, now));
      vGiveTo(b.dataset.giveback, before);
    } else if (b.dataset.giveknown) {
      const before = { shift: s, sent: vs.sent }, r = vs.roster.find((x) => x.id === b.dataset.giveknown);
      if (r) { vJoin(r.id, r.name); vGiveTo(r.id, before); } else vCloseOver();
    } else if (b.dataset.back) {
      setShift(valetJoin(s, b.dataset.back, s.v[b.dataset.back].name, now));
      vCloseOver(); renderValets();
    } else if (b.dataset.known) {
      const r = vs.roster.find((x) => x.id === b.dataset.known);
      if (r) vJoin(r.id, r.name);
      vCloseOver(); renderValets();
    } else switch (b.dataset.o) {
      case 'close': vCloseOver(); break;
      case 'give': vui.sheet = 'give'; vui.nm = ''; vui.ini = ''; renderVOver(); break;
      case 'out1': { const c = vCar(); if (c) vOut(valetOut(s, [c], now), '#' + c.t + ' is out.'); break; }
      case 'outupto': {
        const c = vCar();
        if (!c) break;
        const k = valetWaiting(s, now, settings.assumeOut).findIndex((x) => x.id === c.id && x.i === c.i);
        vOut(valetOutUpTo(s, c.id, c.i, now, settings.assumeOut), (k + 1) + ' cars are out.');
        break;
      }
      case 'givenew': {
        const f = vForm();
        if (!f.ok) return;
        const before = { shift: s, sent: vs.sent }, to = vui.ini;
        vJoin(to, f.nm); vui.nm = ''; vui.ini = '';
        vGiveTo(to, before);
        break;
      }
      case 'keep': setShift(Object.assign(valetClone(s), { kept: now })); vCloseOver(); break;
      case 'newshift': vNewShift(); break;
      case 'toggle': vui.prev = null; setShift(valetToggle(s, vui.who, now)); vCloseOver(); renderValets(); break;
      // Move up / Move down: the sheet stays open to move again
      case 'up': case 'down': {
        const ns = valetReorder(s, vui.who, s.line.indexOf(vui.who) + (b.dataset.o === 'up' ? -1 : 1));
        if (ns !== s) { vui.prev = null; setShift(ns); }
        renderValets(); renderVOver();
        // Keep focus on the option pressed (or the other one, at the front or end)
        const again = $('#v-over [data-o="' + b.dataset.o + '"]:not([disabled])') || $('#v-over [data-o="' + (b.dataset.o === 'up' ? 'down' : 'up') + '"]');
        if (again) again.focus();
        break;
      }
      case 'leave': vui.prev = null; setShift(valetLeave(s, vui.who, now)); vCloseOver(); renderValets(); break;
      case 'addnew': {
        const f = vForm();
        if (!f.ok) return;
        vJoin(vui.ini, f.nm); vui.nm = ''; vui.ini = '';
        vCloseOver(); renderValets();
        break;
      }
    }
  });
  // Name and initials inputs (Add sheet and Sign in share these)
  function vFormInput(t) {
    if (/-nm$/.test(t.id)) vui.nm = t.value.slice(0, 20);
    else if (/-ini$/.test(t.id)) {
      const ini = valetInitials(t.value);
      if (ini !== t.value) t.value = ini;
      vui.ini = ini;
    } else return false;
    return true;
  }
  over.addEventListener('input', (ev) => {
    if (!vFormInput(ev.target)) return;
    if (vui.sheet === 'give') vFormUpdate('vg', giveText); else vFormUpdate('va', addText);
  });
  over.addEventListener('keydown', (ev) => {
    if (ev.key === 'Escape') { if (vui.sheet !== 'stale') vCloseOver(); return; }
    if (ev.key !== 'Enter') return;
    ev.preventDefault();
    const pre = (ev.target.id || '').slice(0, 2);
    if (!['va', 'vg'].includes(pre)) return;
    if (ev.target.id === pre + '-nm') $('#' + pre + '-ini').focus();
    else if (ev.target.id === pre + '-ini') { if (vForm().ok) $('#' + pre + '-go').click(); else ev.target.blur(); }
  });

  // Keeps the bottom sheet above the iPhone keyboard
  if (window.visualViewport) {
    const vv = window.visualViewport;
    const fit = () => {
      try {
        document.documentElement.style.setProperty('--vvh', vv.height + 'px');
        document.documentElement.style.setProperty('--vvt', vv.offsetTop + 'px');
      } catch (e) { /* ignore */ }
    };
    vv.addEventListener('resize', fit); vv.addEventListener('scroll', fit); fit();
  }

  /* Sign in (start of the shift) */

  function renderSignIn() {
    const s = vShift(), v = s.v;
    const signed = s.order.filter((id) => v[id]);
    const others = vs.roster.filter((r) => !v[r.id]);
    const at = (id) => formatTime(new Date(v[id].at || s.start));
    $('#si-sub').textContent = shiftLabel(signed.length ? s.start : Date.now()) + '. Tap each valet as they get here.';
    const row = (id, name, i) => {
      const on = i >= 0;
      const tail = vui.siEdit && !on
        ? '<span class="si-remove">Remove</span>'
        : '<span class="si-pill' + (on ? ' on' : '') + '">' + (on ? ordinal(i + 1) : 'Sign in') + '</span>';
      const label = vui.siEdit && !on ? 'Remove ' + name + ' from your valets'
        : on ? name + ', signed in ' + ordinal(i + 1) + '. Tap to undo.' : 'Sign in ' + name;
      return '<button class="si-row" data-si="' + id + '" aria-pressed="' + on + '" aria-label="' + esc(label) + '">' +
        vBadge(id, on ? 'up big' : 'big') +
        '<span class="v-nm"><span class="v-name">' + esc(name) + '</span><span class="v-sub">' + (on ? 'Signed in ' + at(id) : 'Not here yet') + '</span></span>' +
        tail + '</button>';
    };
    const f = vForm();
    $('#si-body').innerHTML =
      '<section class="group si-group"><div class="si-head"><h2>Valets</h2>' +
        (others.length ? '<button class="text-btn si-edit" data-si-act="edit">' + (vui.siEdit ? 'Done' : 'Edit') + '</button>' : '') + '</div>' +
      '<div class="card si-card">' +
        signed.map((id, i) => row(id, v[id].name, i)).join('') +
        others.map((r) => row(r.id, r.name, -1)).join('') +
        (vui.siAdd
          ? '<div class="si-add">' + vFormHtml('si') +
            '<div class="si-add-btns"><button class="pill chip" data-si-act="cancel">Cancel</button>' +
            '<button class="v-primary small" id="si-go" data-si-act="add"' + (f.ok ? '' : ' disabled') + '>Add and sign in</button></div></div>'
          : '<button class="si-row si-new" data-si-act="open"><span class="v-badge big dashed"><svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><path d="M12 5v14M5 12h14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg></span>Add a valet</button>') +
      '</div></section>' +
      '<p class="st-footer">The line goes in sign-in order. Anyone who gets here later, or comes back from a break, joins the end of the line. Add late valets from the line with Add valet.</p>';
    const go = $('#si-open');
    go.disabled = !signed.length;
    go.textContent = signed.length ? 'Open the line · ' + signed.length + ' signed in' : 'Sign in a valet to start';
  }
  const sib = $('#si-body');
  sib.addEventListener('click', (ev) => {
    const b = ev.target.closest('button');
    if (!b) return;
    const id = b.dataset.si;
    if (id) {
      const s = vShift();
      if (s.v[id]) setShift(valetUnjoin(s, id));
      else if (vui.siEdit) { vs.roster = vs.roster.filter((r) => r.id !== id); saveValets(); if (!vs.roster.some((r) => !vShift().v[r.id])) vui.siEdit = false; }
      else { const r = vs.roster.find((x) => x.id === id); if (r) vJoin(r.id, r.name); }
      renderSignIn();
      return;
    }
    switch (b.dataset.siAct) {
      case 'edit': vui.siEdit = !vui.siEdit; renderSignIn(); break;
      case 'open': vui.siAdd = true; vui.siEdit = false; vui.nm = ''; vui.ini = ''; renderSignIn(); $('#si-nm').focus(); break;
      case 'cancel': vui.siAdd = false; renderSignIn(); break;
      case 'add': {
        const f = vForm();
        if (!f.ok) return;
        vJoin(vui.ini, f.nm); vui.nm = ''; vui.ini = ''; vui.siAdd = false;
        renderSignIn();
        break;
      }
    }
  });
  sib.addEventListener('input', (ev) => { if (vFormInput(ev.target)) vFormUpdate('si'); });
  sib.addEventListener('keydown', (ev) => {
    if (ev.key !== 'Enter') return;
    ev.preventDefault();
    if (ev.target.id === 'si-nm') $('#si-ini').focus();
    else if (ev.target.id === 'si-ini') { if (vForm().ok) $('#si-go').click(); else ev.target.blur(); }
  });
  $('#si-open').addEventListener('click', () => {
    const s = vShift();
    if (!s.order.length) return;
    setShift(Object.assign(valetClone(s), { open: true }));
    show('valets');
  });

  /* Sign-in sheet */

  function renderVSheet() {
    const s = vShift(), v = s.v;
    const total = s.order.reduce((n, id) => n + v[id].tickets.length, 0);
    $('#vs-sub').textContent = shiftLabel(s.start, true) + ' · ' + cars(total);
    const q = vui.q;
    const hit = q.length >= 3 ? valetOwner(s, q) : null;
    const res = $('#vs-result');
    let text = '', on = false;
    const hitAt = hit ? valetTimes(v[hit])[v[hit].tickets.indexOf(q)] : 0;
    if (q.length >= 3) {
      text = hit ? '#' + q + ': ' + v[hit].name + ', ' + ordinal(v[hit].tickets.indexOf(q) + 1) + ' car' + (hitAt ? ', ' + formatTime(new Date(hitAt)) : '') : 'No #' + q + ' on this sheet';
      on = !!hit;
    }
    else if (vui.moved && v[vui.moved.to]) { text = 'Moved #' + vui.moved.t + ' to ' + v[vui.moved.to].name + '. Write ' + vui.moved.to + ' on it.'; on = true; }
    res.innerHTML = '<span class="vs-result-text' + (on ? ' on' : '') + '">' + esc(text) + '</span>' +
      (hit ? '<button class="pill chip v-mini" data-chip="' + q + '" data-cid="' + hit + '" data-ci="' + v[hit].tickets.indexOf(q) + '" aria-label="Change who got #' + q + '">Change</button>' : '');
    const lit = (t) => t === q || (!q && vui.moved && vui.moved.t === t);
    $('#vs-body').innerHTML = (s.order.length
      ? '<div class="card">' + s.order.map((id, i) => {
          const x = v[id], n = x.tickets.length;
          return '<div class="vs-row"><div class="vs-head"><span class="vs-name">' + esc(x.name) + '</span>' +
            '<span class="vs-meta">' + id + ' · ' + ordinal(i + 1) + ' in' + (x.status === 'gone' ? ' · left' : '') + '</span>' +
            '<span class="vs-cars">' + cars(n) + '</span></div>' +
            (n ? '<div class="vs-chips">' + x.tickets.map((t, j) => {
              const when = valetTimes(x)[j], tm = when ? formatTime(new Date(when)) : '';
              return '<button class="vs-chip' + (lit(t) ? ' on' : '') + '" data-chip="' + t + '" data-cid="' + id + '" data-ci="' + j + '" aria-label="#' + t + ', ' + esc(x.name) + ', ' + ordinal(j + 1) + ' car' +
                (tm ? ', sent at ' + tm : '') + '. Tap to change who got it.">' + '<span class="vs-t">' + t + '</span>' + (tm ? '<span class="vs-at">' + tm + '</span>' : '') + '</button>';
            }).join('') + '</div>'
              : '') + '</div>';
        }).join('') + '</div>' +
        '<p class="st-footer">Each valet’s tickets, in the order the cars went out, with the time you sent for each car. Tap a ticket to change who got it.</p>'
      : '<p class="st-footer">Nobody has signed in this shift yet.</p>') +
      (vui.confirmNew ? '<div class="dialog-back"><div class="dialog" role="alertdialog" aria-label="Start a new shift?">' +
        '<p>Start a new shift?</p><p class="dialog-sub">Clears this sheet and the line. Your list of valets stays.</p>' +
        '<div class="dialog-btns"><button class="pill chip" data-vs="cancel">Cancel</button>' +
        '<button class="pill chip danger" data-vs="new">New shift</button></div></div></div>' : '');
  }
  $('#vs-q').addEventListener('input', (ev) => {
    const q = ev.target.value.replace(/\D/g, '').slice(0, 6);
    if (q !== ev.target.value) ev.target.value = q;
    vui.q = q; vui.moved = null;
    renderVSheet();
  });
  $('#vs-q').addEventListener('keydown', (ev) => { if (ev.key === 'Enter') ev.target.blur(); });
  $('#vsheet').addEventListener('click', (ev) => {
    const b = ev.target.closest('button');
    if (!b) return;
    if (b.dataset.chip) { vui.pick = { t: b.dataset.chip, id: b.dataset.cid, i: +b.dataset.ci }; vui.sheet = 'spick'; renderVOver(); }
    else if (b.dataset.vs === 'cancel') { vui.confirmNew = false; renderVSheet(); }
    else if (b.dataset.vs === 'new') vNewShift();
  });
  $('#vs-new').addEventListener('click', () => { vui.confirmNew = true; renderVSheet(); });

  // Clears the sheet and the line; the list of valets stays
  function vNewShift() {
    vs.shift = null; vs.sent = null; saveValets();
    Object.assign(vui, { d: '', dup: '', prev: null, q: '', moved: null, confirmNew: false, note: null, car: null });
    $('#vs-q').value = '';
    show('vsignin');
  }
  // A sheet from an earlier shift: ask before adding to it
  function vCheckStale() {
    if (!['valets', 'vsheet', 'vsignin'].includes(state.view) || vui.sheet === 'stale' || !valetStale(vs.shift, Date.now())) return;
    vui.sheet = 'stale'; renderVOver();
  }
  // Valets opens on Sign in until the line is opened for the shift
  function openValets() {
    show(vs.shift && vs.shift.open && vs.shift.order.length ? 'valets' : 'vsignin');
    vCheckStale();
  }
  document.querySelectorAll('[data-go]').forEach((b) => b.addEventListener('click', () => show(b.dataset.go)));

  /* ----- Look: weight, daylight, night dimming, burn-in drift ----- */

  function applyLook() {
    const root = document.documentElement;
    root.style.setProperty('--clock-weight', settings.weight);
    root.classList.toggle('daylight', !!settings.daylight);
    root.classList.toggle('cards', settings.face === 'cards');
    root.classList.toggle('motion', !!settings.motion);
    applySbPanel(); // StandBy panel shown or swiped away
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
      // With motion on, glide slowly to the new spot instead of a quick shift
      stage.style.transition = settings.motion ? 'transform 40s ease-in-out' : '';
      stage.style.transform = 'translate(' + r() + 'px,' + r() + 'px)';
    } else if (stage.style.transform) {
      stage.style.transition = 'transform .5s ease';
      stage.style.transform = '';
    }
  }

  /* ----- StandBy date: full ("Monday, December 21"), or "Mon, Dec 21" if it won't fit beside Valets and Closing ----- */

  function fitSbDate(now) {
    const el = $('#sb-date');
    now = now || new Date();
    el.textContent = now.toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric' });
    if (el.getClientRects().length && el.scrollWidth > el.clientWidth) {
      el.textContent = now.toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' });
    }
  }
  window.addEventListener('resize', () => fitSbDate());
  $('#sb-open-valets').addEventListener('click', openValets);
  $('#sb-open-drawer').addEventListener('click', () => show('drawer'));

  /* ----- StandBy: swipe down hides the prices and Check ticket, swipe up brings them back ----- */

  const sbEl = $('#standby'), sbBottom = sbEl.querySelector('.sb-bottom');
  const reduceMotion = () => { try { return window.matchMedia('(prefers-reduced-motion: reduce)').matches; } catch (e) { return false; } };
  // The panel's height, so hiding it frees exactly that much room for the clock
  const sbMeasure = () => { if (sbBottom.offsetHeight) sbEl.style.setProperty('--sb-h', sbBottom.offsetHeight + 'px'); };
  try { new ResizeObserver(sbMeasure).observe(sbBottom); } catch (e) { /* older phones: measured in applySbPanel */ }
  function applySbPanel() {
    const off = !settings.sbPanel;
    sbMeasure();
    sbEl.classList.toggle('sb-off', off);
    sbBottom.inert = off;
    if (off) sbBottom.setAttribute('aria-hidden', 'true'); else sbBottom.removeAttribute('aria-hidden');
  }
  let sbMoveTimer = null;
  function setSbPanel(show) {
    if (settings.sbPanel === show) return;
    settings.sbPanel = show;
    saveSettings();
    // Slides in about 250 ms; instant with Motion effects off or Reduce Motion on
    if (settings.motion && !reduceMotion() && sbEl.getClientRects().length) {
      sbEl.classList.add('sb-moving');
      clearTimeout(sbMoveTimer);
      sbMoveTimer = setTimeout(() => sbEl.classList.remove('sb-moving'), 320);
    }
    applySbPanel();
  }
  let sbStart = null, sbSwiped = 0;
  sbEl.addEventListener('pointerdown', (ev) => {
    sbStart = ev.isPrimary ? { x: ev.clientX, y: ev.clientY, id: ev.pointerId } : null;
  }, { passive: true });
  sbEl.addEventListener('pointerup', (ev) => {
    const st = sbStart; sbStart = null;
    if (!st || ev.pointerId !== st.id) return;
    const dir = swipeDir(st.x, st.y, ev.clientX, ev.clientY, window.innerHeight);
    if (!dir) return; // a tap: buttons work as before
    sbSwiped = Date.now();
    setSbPanel(dir === 'up');
  }, { passive: true });
  sbEl.addEventListener('pointercancel', () => { sbStart = null; }, { passive: true });
  // A swipe that ends on a button doesn't press it
  sbEl.addEventListener('click', (ev) => {
    if (Date.now() - sbSwiped < 500) { ev.stopPropagation(); ev.preventDefault(); }
  }, true);
  $('#sb-handle').addEventListener('click', () => setSbPanel(true));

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
    if (state.view === 'valets') renderValets(); // minutes on break
    applyLook();
    drift();
    clearTimeout(tickTimer);
    const now = new Date();
    tickTimer = setTimeout(tick, 60000 - (now.getSeconds() * 1000 + now.getMilliseconds()) + 20);
  }

  /* ----- Views ----- */

  let booted = false;
  // Effects cut short by a screen change must not replay when it comes back
  function clearFx(root) {
    root.querySelectorAll('[class*="fx-"]').forEach((el) =>
      [...el.classList].filter((c) => c.startsWith('fx-')).forEach((c) => el.classList.remove(c)));
  }
  function show(view) {
    clearFx(document.getElementById('stage'));
    vui.sheet = null; vui.who = null; vui.pick = null; renderVOver();
    state.view = view;
    document.body.dataset.view = view;
    if (view === 'checker') { renderChecker(); checkerTap(); }
    if (view === 'settings') { ui.editHours = null; ui.priceMsg = ''; renderSettings(); $('#settings').scrollTop = 0; }
    if (view === 'drawer') { dui.confirmClear = false; dui.addMsg = ''; renderDrawer(); $('#drawer').scrollTop = 0; }
    if (view === 'valets') renderValets();
    if (view === 'vsignin') { vui.siAdd = false; vui.siEdit = false; renderSignIn(); $('#vsignin').scrollTop = 0; }
    if (view === 'vsheet') { vui.q = ''; vui.moved = null; vui.confirmNew = false; $('#vs-q').value = ''; renderVSheet(); $('#vsheet').scrollTop = 0; }
    pvLoop(view === 'settings');
    if (booted && view === 'clock') { fx($('#rows'), 'fx-rows'); fx($('#sb-rows'), 'fx-rows'); }
    // Screen change: the new screen fades and rises in
    if (booted && settings.motion) {
      document.querySelectorAll('.screen').forEach((scr) => {
        scr.classList.remove('enter');
        if (scr.getClientRects().length) { void scr.offsetWidth; scr.classList.add('enter'); }
      });
    }
    booted = true;
  }

  function touched() {
    const wasIdle = Date.now() - state.lastTouch > 2 * MIN;
    state.lastTouch = Date.now();
    if (wasIdle) { applyLook(); drift(); }
    requestWake();
  }

  document.addEventListener('pointerdown', touched, { passive: true });
  document.addEventListener('touchstart', () => {}, { passive: true }); // lets :active show on iPhone

  // No zooming: iPhone Safari can ignore the viewport setting, so also block
  // its pinch gestures, two-finger moves, and Ctrl/Cmd zoom on a computer.
  const noZoom = (ev) => ev.preventDefault();
  ['gesturestart', 'gesturechange', 'gestureend'].forEach((t) =>
    document.addEventListener(t, noZoom, { passive: false }));
  document.addEventListener('touchmove', (ev) => {
    if (ev.touches.length > 1) ev.preventDefault();
  }, { passive: false });
  document.addEventListener('wheel', (ev) => {
    if (ev.ctrlKey || ev.metaKey) ev.preventDefault();
  }, { passive: false });
  document.addEventListener('keydown', (ev) => {
    if ((ev.ctrlKey || ev.metaKey) && ['+', '=', '-', '_', '0'].includes(ev.key)) ev.preventDefault();
  });
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') { tick(); requestWake(); vCheckStale(); }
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
  $('#open-drawer').addEventListener('click', () => show('drawer'));
  $('#drawer-done').addEventListener('click', () => show('clock'));
  $('#open-valets').addEventListener('click', openValets);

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
    navigator.serviceWorker.ready.then(checkVersion).catch(() => {});
  }

  // Update notice: the version is the newest "parkclock-vN" cache. The first
  // open just remembers it; a later open with a newer one shows a note.
  const VERSION_KEY = 'parkclock.version';
  async function checkVersion() {
    let current = 0;
    try {
      (await caches.keys()).forEach((k) => {
        const m = /^parkclock-v(\d+)$/.exec(k);
        if (m) current = Math.max(current, +m[1]);
      });
    } catch (e) { return; }
    if (!current) return;
    let seen = null;
    try { seen = +localStorage.getItem(VERSION_KEY) || null; } catch (e) { return; }
    try { localStorage.setItem(VERSION_KEY, String(current)); } catch (e) { /* ignore */ }
    if (seen && current > seen) showToast('Updated to the latest version (v' + current + ')');
  }

  function showToast(text) {
    const t = $('#toast');
    t.textContent = text;
    t.classList.remove('out');
    t.hidden = false;
    fx(t, 'fx-swing');
    const hide = () => { t.classList.add('out'); setTimeout(() => { t.hidden = true; }, 400); };
    const timer = setTimeout(hide, 5000);
    t.onclick = () => { clearTimeout(timer); hide(); };
  }

  // Exposed for checking in the browser console during development.
  window.parkclock = { settings, state, ck, releaseWake, vs, vui };
})();
