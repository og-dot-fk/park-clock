// Park clock logic tests. Run with: node tests.js
// Times are checked in New York time so the daylight-saving tests are real.
process.env.TZ = 'America/New_York';

const assert = require('assert');
const app = require('./app.js');
const { fee, resolveEntry, nextIncrease, change, minutesParked, windows,
  formatWhen, paidOptions, DEFAULT_RATES, validateRates, formatDuration,
  formatTicketDate, formatLongDate, formatSince,
  encodeSettings, decodeSettings, DEFAULT_SETTINGS, swipeDir } = app;

let passed = 0, failed = 0;
function test(name, fn) {
  try { fn(); passed++; console.log('  ok   ' + name); }
  catch (e) { failed++; console.log('  FAIL ' + name + '\n       ' + e.message); }
}
// Local time helper: at(2026, 12, 17, 17, 17) = Dec 17, 2026 5:17 PM
const at = (y, mo, d, h, mi) => new Date(y, mo - 1, d, h, mi, 0, 0);
const R = DEFAULT_RATES;
const hm = (d) => d.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });
const sameDay = (a, b) => a.toDateString() === b.toDateString();
const yesterday = (d) => { const x = new Date(d); x.setDate(x.getDate() - 1); return x; };

console.log('\nfee(minutes): section 7 table');
[[0, 9], [60, 9], [61, 11], [120, 11], [121, 13], [1440, 13], [1441, 26], [2880, 26], [2881, 39],
 [24 * 60 + 1, 26], [49 * 60, 39]].forEach(([m, f]) => {
  test(`${m} min = $${f}`, () => assert.strictEqual(fee(m, R), f));
});

console.log('\nWindows at 5:17 PM (section 2 table)');
const t517 = at(2026, 12, 17, 17, 17);
const w = windows(t517, R);
const expectWin = [
  [9, at(2026, 12, 17, 16, 17), at(2026, 12, 17, 17, 17)],
  [11, at(2026, 12, 17, 15, 17), at(2026, 12, 17, 16, 16)],
  [13, at(2026, 12, 16, 17, 17), at(2026, 12, 17, 15, 16)],
  [26, at(2026, 12, 15, 17, 17), at(2026, 12, 16, 17, 16)],
  [39, at(2026, 12, 14, 17, 17), at(2026, 12, 15, 17, 16)],
];
expectWin.forEach(([f, from, to], i) => {
  test(`$${f}: ${from.toLocaleString('en-US')} – ${to.toLocaleString('en-US')}`, () => {
    assert.strictEqual(w[i].fee, f);
    assert.strictEqual(w[i].from.getTime(), from.getTime());
    assert.strictEqual(w[i].to.getTime(), to.getTime());
  });
});
test('labels: today has no day, yesterday reads "Yest.", older reads the date', () => {
  assert.strictEqual(formatWhen(w[1].from, t517), '3:17 PM');
  assert.strictEqual(formatWhen(w[2].from, t517), 'Yest. 5:17 PM');
  assert.strictEqual(formatWhen(w[3].from, t517), '12/15 5:17 PM');
});

console.log('\nWindows at 12:30 AM cross midnight');
const t1230 = at(2026, 12, 18, 0, 30);
const w2 = windows(t1230, R);
test('$9 window starts "Yest. 11:30 PM"', () => assert.strictEqual(formatWhen(w2[0].from, t1230), 'Yest. 11:30 PM'));
test('$11 window is "Yest. 10:30 PM – Yest. 11:29 PM"', () => {
  assert.strictEqual(formatWhen(w2[1].from, t1230), 'Yest. 10:30 PM');
  assert.strictEqual(formatWhen(w2[1].to, t1230), 'Yest. 11:29 PM');
});
test('landscape style uses lower-case "yest."', () =>
  assert.strictEqual(formatWhen(w2[0].from, t1230, true), 'yest. 11:30 PM'));

console.log('\nSmart AM/PM');
test('at 5:17 PM, 135 = 1:35 PM today, 3 h 42 min, $13', () => {
  const e = resolveEntry('135', t517, null, 0);
  assert.strictEqual(hm(e.date), '1:35 PM');
  assert.ok(sameDay(e.date, t517));
  assert.strictEqual(minutesParked(e.date, t517), 3 * 60 + 42);
  assert.strictEqual(fee(minutesParked(e.date, t517), R), 13);
});
test('at 5:17 PM, 900 = 9:00 AM today', () => {
  const e = resolveEntry('900', t517, null, 0);
  assert.strictEqual(hm(e.date), '9:00 AM');
  assert.ok(sameDay(e.date, t517));
});
test('at 5:17 PM, 9 = 9:00 AM today (1–2 digits are the hour)', () => {
  assert.strictEqual(hm(resolveEntry('9', t517, null, 0).date), '9:00 AM');
});
test('at 5:17 PM, 1135 = 11:35 AM today', () => {
  assert.strictEqual(hm(resolveEntry('1135', t517, null, 0).date), '11:35 AM');
});
const t100 = at(2026, 12, 18, 1, 0);
test('at 1:00 AM, 1100 = 11:00 PM yesterday, 2 h 0 min, $11', () => {
  const e = resolveEntry('1100', t100, null, 0);
  assert.strictEqual(hm(e.date), '11:00 PM');
  assert.ok(sameDay(e.date, yesterday(t100)));
  assert.strictEqual(minutesParked(e.date, t100), 120);
  assert.strictEqual(fee(120, R), 11);
});
test('PM override landing in the future moves back one day', () => {
  const e = resolveEntry('900', t517, 'PM', 0);
  assert.strictEqual(hm(e.date), '9:00 PM');
  assert.ok(sameDay(e.date, yesterday(t517)));
});
test('AM override keeps today when in the past', () => {
  const e = resolveEntry('135', t517, 'AM', 0);
  assert.strictEqual(hm(e.date), '1:35 AM');
  assert.ok(sameDay(e.date, t517));
});
test('date set 2 days back: 135 = 1:35 PM on that date (most recent past moment)', () => {
  const e = resolveEntry('135', t517, null, 2);
  assert.strictEqual(hm(e.date), '1:35 PM');
  assert.strictEqual(e.date.getDate(), 15);
});

console.log('\nTicket dates (day button picks the date)');
const fri850 = at(2026, 12, 18, 8, 50); // Friday, December 18, 8:50 AM
test('240 PM dated 12/15, checked Fri 12/18 8:50 AM: Tuesday December 15, 2 days 18 h 10 min, $39', () => {
  const e = resolveEntry('240', fri850, 'PM', 3);
  assert.strictEqual(e.date.getTime(), at(2026, 12, 15, 14, 40).getTime());
  assert.strictEqual(formatLongDate(e.date, fri850), 'Tuesday, December 15');
  const mins = minutesParked(e.date, fri850);
  assert.strictEqual(formatDuration(mins), '2 days 18 h 10 min');
  assert.strictEqual(fee(mins, R), 39);
});
test('the same ticket at 240 AM gives $52', () => {
  const e = resolveEntry('240', fri850, 'AM', 3);
  assert.strictEqual(e.date.getTime(), at(2026, 12, 15, 2, 40).getTime());
  assert.strictEqual(fee(minutesParked(e.date, fri850), R), 52);
});
test('240 with smart AM/PM at 9:07 AM today = 2:40 AM today', () => {
  const now = at(2026, 12, 18, 9, 7);
  const e = resolveEntry('240', now, null, 0);
  assert.strictEqual(e.date.getTime(), at(2026, 12, 18, 2, 40).getTime());
  assert.strictEqual(e.daysAgo, 0);
});
test('older date, smart AM/PM: the latest moment that day (240 on 12/15 = 2:40 PM)', () => {
  const e = resolveEntry('240', fri850, null, 3);
  assert.strictEqual(e.date.getTime(), at(2026, 12, 15, 14, 40).getTime());
});
test('today with a time later than now moves back to yesterday', () => {
  const e = resolveEntry('900', fri850, 'PM', 0);
  assert.strictEqual(e.date.getTime(), at(2026, 12, 17, 21, 0).getTime());
  assert.strictEqual(e.daysAgo, 1);
});
test('an older date never moves, even for a late time', () => {
  const e = resolveEntry('1159', fri850, 'PM', 1);
  assert.strictEqual(e.date.getTime(), at(2026, 12, 17, 23, 59).getTime());
});
test('day button label is the paper-ticket date', () => {
  assert.strictEqual(formatTicketDate(fri850), 'Fri 12/18');
  assert.strictEqual(formatTicketDate(at(2026, 12, 17, 9, 0)), 'Thu 12/17');
  assert.strictEqual(formatTicketDate(at(2026, 12, 15, 9, 0)), 'Tue 12/15');
});
test('full date line: "Today, Friday, December 18" or just the date', () => {
  assert.strictEqual(formatLongDate(at(2026, 12, 18, 2, 40), fri850), 'Today, Friday, December 18');
  assert.strictEqual(formatLongDate(at(2026, 12, 17, 21, 0), fri850), 'Thursday, December 17');
});
test('customer "since" line in English and Spanish', () => {
  const d = at(2026, 12, 15, 14, 40);
  assert.strictEqual(formatSince(d, 'en'), 'Since Tuesday, December 15, 2:40 PM');
  assert.strictEqual(formatSince(d, 'es'), 'Desde el martes 15 de diciembre, 2:40 PM');
});
test('time parked: "1 day", days in Spanish, no "0 h"', () => {
  assert.strictEqual(formatDuration(24 * 60 + 3 * 60 + 5), '1 day 3 h 5 min');
  assert.strictEqual(formatDuration(2 * 1440 + 18), '2 days 18 min');
  assert.strictEqual(formatDuration(45), '45 min');
  assert.strictEqual(formatDuration(3 * 60 + 42), '3 h 42 min');
  assert.strictEqual(formatDuration(1440 + 60, 'es'), '1 día 1 h 0 min');
  assert.strictEqual(formatDuration(2 * 1440 + 18 * 60 + 10, 'es'), '2 días 18 h 10 min');
});
test('hour above 12 or minutes above 59 is invalid', () => {
  assert.strictEqual(resolveEntry('13', t517, null, 0).valid, false);
  assert.strictEqual(resolveEntry('160', t517, null, 0).valid, false);
  assert.strictEqual(resolveEntry('1260', t517, null, 0).valid, false);
});
test('no digits gives nothing', () => assert.strictEqual(resolveEntry('', t517, null, 0), null));

console.log('\nPrice goes up warning');
test('entry 4:40 PM at 5:30 PM: $9, goes to $11 at 5:41 PM', () => {
  const now = at(2026, 12, 17, 17, 30);
  const e = resolveEntry('440', now, null, 0);
  assert.strictEqual(fee(minutesParked(e.date, now), R), 9);
  const n = nextIncrease(e.date, now, R);
  assert.strictEqual(n.fee, 11);
  assert.strictEqual(hm(n.at), '5:41 PM');
  assert.strictEqual(n.minutesLeft, 11);
  assert.ok(n.minutesLeft <= 15, 'inside the default 15-minute warning');
});
test('warning time 5 min: not white at 5:30, white at 5:36', () => {
  const e = at(2026, 12, 17, 16, 40);
  assert.ok(nextIncrease(e, at(2026, 12, 17, 17, 30), R).minutesLeft > 5);
  assert.ok(nextIncrease(e, at(2026, 12, 17, 17, 36), R).minutesLeft <= 5);
});
test('1:35 PM yesterday checked at 12:01 AM goes to $26 at 1:36 PM', () => {
  const now = at(2026, 12, 18, 0, 1);
  const n = nextIncrease(at(2026, 12, 17, 13, 35), now, R);
  assert.strictEqual(n.fee, 26);
  assert.strictEqual(hm(n.at), '1:36 PM');
});

console.log('\nChange calculator');
test('fee $13 with $20 paid = change $7', () => assert.strictEqual(change(13, 20), 7));
test('fee $13 shows $20, $50, $100; the $10 button is hidden', () =>
  assert.deepStrictEqual(paidOptions(13), [20, 50, 100]));
test('fee $9 shows $10, $20, $50', () => assert.deepStrictEqual(paidOptions(9), [10, 20, 50]));
test('paid less than the fee gives no change', () => assert.strictEqual(change(13, 10), null));

console.log('\nDaylight saving (real time parked)');
test('November: 12:30 AM to 2:00 AM on Nov 1 is 2 h 30 min, $13 (clock says 1 h 30)', () => {
  const now = new Date('2026-11-01T07:00:00Z'); // 2:00 AM EST
  const e = resolveEntry('1230', now, null, 0);
  assert.strictEqual(minutesParked(e.date, now), 150);
  assert.strictEqual(fee(150, R), 13);
});
test('March: 1:30 AM to 3:30 AM on Mar 14, 2027 is 1 h, $9 (clock says 2 h)', () => {
  const now = at(2027, 3, 14, 3, 30);
  const e = resolveEntry('130', now, null, 0);
  assert.strictEqual(minutesParked(e.date, now), 60);
  assert.strictEqual(fee(60, R), 9);
});

console.log('\nSettings');
test('custom prices change the fee and windows', () => {
  const r = { tiers: [{ max: 60, price: 10 }, { max: 120, price: 12 }, { max: 1440, price: 15 }], day: 15 };
  assert.strictEqual(fee(30, r), 10);
  assert.strictEqual(fee(1441, r), 30);
  assert.strictEqual(windows(t517, r)[0].fee, 10);
});
test('empty, zero or out-of-order prices are rejected', () => {
  assert.ok(validateRates(R));
  assert.ok(!validateRates({ tiers: [{ max: 60, price: 0 }, { max: 120, price: 11 }, { max: 1440, price: 13 }], day: 13 }));
  assert.ok(!validateRates({ tiers: [{ max: 60, price: 12 }, { max: 120, price: 11 }, { max: 1440, price: 13 }], day: 13 }));
  assert.ok(!validateRates({ tiers: [{ max: 60, price: NaN }, { max: 120, price: 11 }, { max: 1440, price: 13 }], day: 13 }));
});
test('a settings code round-trips; a broken code gives null', () => {
  const s = JSON.parse(JSON.stringify(DEFAULT_SETTINGS));
  s.warn = 5; s.weight = 600; s.rates.tiers[0].price = 10;
  const code = encodeSettings(s);
  assert.ok(code.length < 120, 'code is short: ' + code.length);
  assert.deepStrictEqual(decodeSettings(code), s);
  assert.strictEqual(decodeSettings('hello'), null);
  assert.strictEqual(decodeSettings(code.slice(0, -3) + 'zzz'), null);
});
test('the code keeps the clock animation, face and motion choices', () => {
  const s = JSON.parse(JSON.stringify(DEFAULT_SETTINGS));
  s.anim = 'focus'; s.face = 'cards'; s.motion = false;
  assert.deepStrictEqual(decodeSettings(encodeSettings(s)), s);
  s.anim = 'off';
  assert.deepStrictEqual(decodeSettings(encodeSettings(s)), s);
});
test('a code copied from the older version still restores, with Slide and motion on', () => {
  const old = 'PC1-4mo.p0.99c.uk.3340.104.104.15o.2bc.0.2s.0.0.2s.2s.2tuo.rs0.2s-17';
  const s = decodeSettings(old);
  assert.ok(s, 'old code decodes');
  assert.strictEqual(s.weight, 300);
  assert.strictEqual(s.anim, 'slide');
  assert.strictEqual(s.face, 'plain');
  assert.strictEqual(s.motion, true);
});
test('the code keeps the StandBy panel shown or hidden', () => {
  const s = JSON.parse(JSON.stringify(DEFAULT_SETTINGS));
  assert.strictEqual(s.sbPanel, true); // shown by default
  s.sbPanel = false;
  assert.deepStrictEqual(decodeSettings(encodeSettings(s)), s);
});
test('a code from version 7 still restores, with the StandBy panel shown', () => {
  const v7 = 'PC1-4mo.p0.99c.uk.3340.104.104.15o.2bc.0.2s.0.0.2s.2s.2tuo.rs0.2s.5k.2s.2s-l5';
  const s = decodeSettings(v7);
  assert.ok(s, 'v7 code decodes');
  assert.strictEqual(s.anim, 'flip');
  assert.strictEqual(s.face, 'cards');
  assert.strictEqual(s.sbPanel, true);
  const older = 'PC1-4mo.p0.99c.uk.3340.104.104.15o.2bc.0.2s.0.0.2s.2s.2tuo.rs0.2s-17'; // before animations
  assert.strictEqual(decodeSettings(older).sbPanel, true);
});
test('new settings default to Slide, plain face, motion on', () => {
  assert.strictEqual(DEFAULT_SETTINGS.anim, 'slide');
  assert.strictEqual(DEFAULT_SETTINGS.face, 'plain');
  assert.strictEqual(DEFAULT_SETTINGS.motion, true);
});

/* ---- StandBy swipe ---- */
console.log('\nStandBy swipe');
const H = 390; // phone sideways
test('a swipe down or up of 40 px or more counts', () => {
  assert.strictEqual(swipeDir(400, 100, 405, 160, H), 'down');
  assert.strictEqual(swipeDir(400, 300, 390, 200, H), 'up');
  assert.strictEqual(swipeDir(400, 100, 400, 140, H), 'down'); // exactly 40 px
});
test('a tap or a short move is not a swipe', () => {
  assert.strictEqual(swipeDir(400, 100, 400, 100, H), '');
  assert.strictEqual(swipeDir(400, 100, 402, 139, H), ''); // 39 px
});
test('a mostly sideways move is not a swipe', () => {
  assert.strictEqual(swipeDir(300, 100, 400, 160, H), ''); // 100 across, 60 down
  assert.strictEqual(swipeDir(300, 100, 360, 160, H), ''); // as much across as down
  assert.strictEqual(swipeDir(300, 100, 359, 160, H), 'down');
});
test('a swipe starting within 40 px of the bottom edge is left to the iPhone', () => {
  assert.strictEqual(swipeDir(400, 351, 400, 200, H), ''); // home gesture area
  assert.strictEqual(swipeDir(400, 389, 400, 300, H), '');
  assert.strictEqual(swipeDir(400, 350, 400, 200, H), 'up'); // exactly 40 px above
  assert.strictEqual(swipeDir(400, 351, 400, 395, H), ''); // down from there too
});
test('missing positions are not a swipe', () => {
  assert.strictEqual(swipeDir(NaN, 100, 400, 200, H), '');
  assert.strictEqual(swipeDir(400, 100, 400, 200, undefined), '');
});

/* ---- Closing (Tickets Cashiered) ---- */
console.log('\nClosing');
const { drawerRows, drawerTotal, migrateDrawerCounts } = app;
const CR = drawerRows(DEFAULT_RATES, []);
const row = (k) => CR.find((r) => r.key === k);
test('rows follow the closing sheet, groups in order, cheapest first', () => {
  assert.deepStrictEqual(CR.map((r) => r.key), ['sc', 'grace', 'pink', 't1', 't2', 't3',
    'd2', 'd3', 'd4', 'd5', 'd6', 'd7', 'hc', 'hc2', 'hc3', 'hc4', 'hc5', 'hc6', 'cmf', 'void']);
  assert.deepStrictEqual(CR.filter((r) => r.group === 'day').map((r) => r.price), [0, 0, 5, 9, 11, 13]);
  assert.deepStrictEqual(['d2', 'd3', 'd4', 'd5', 'd6', 'd7'].map((k) => row(k).price), [26, 39, 52, 65, 78, 91]);
  assert.deepStrictEqual(['hc', 'hc2', 'hc3', 'hc4', 'hc5', 'hc6'].map((k) => row(k).price), [5, 10, 15, 20, 25, 30]);
  assert.strictEqual(row('cmf').price, null);
  assert.strictEqual(row('void').price, 0);
});
test('hidden rows: 3–7 days, HC 2–6 days, and the Other group', () => {
  assert.deepStrictEqual(CR.filter((r) => r.hidden).map((r) => r.key),
    ['d3', 'd4', 'd5', 'd6', 'd7', 'hc2', 'hc3', 'hc4', 'hc5', 'hc6', 'cmf', 'void']);
});
test('closing sheet: 1 comp, 1 grace, 3 pink, 14 × $9, 9 × $11, 22 × $13, 1 × $26, 2 handicap = 53 tickets, $562.00', () => {
  const t = drawerTotal(CR, { sc: 1, grace: 1, pink: 3, t1: 14, t2: 9, t3: 22, d2: 1, hc: 2 }, 0);
  assert.strictEqual(t.tickets, 53);
  assert.strictEqual(t.sales, 562);
  assert.strictEqual(t.total, 562);
});
test("Children's Med Fund counts as a ticket but adds no money", () => {
  const t = drawerTotal(CR, { cmf: 2, void: 1, t1: 1 }, 0);
  assert.strictEqual(t.tickets, 4);
  assert.strictEqual(t.sales, 9);
});
test('starting cash is added to the drawer total', () =>
  assert.strictEqual(drawerTotal(CR, { t1: 2 }, 100).total, 118));
test('empty, negative or broken counts count as zero', () => {
  const t = drawerTotal(CR, { t1: '', t2: -3, t3: 'abc', d2: 1, hc: 'x' }, '');
  assert.strictEqual(t.tickets, 1);
  assert.strictEqual(t.total, 26);
});
test('saved counts from the old Drawer move to the new rows', () => {
  const old = { val: 3, val2: 1, val3: 2, hc: 4, 9: 10, 11: 2, 13: 5, 26: 1, 39: 2, 20: 7 };
  assert.deepStrictEqual(migrateDrawerCounts(old, DEFAULT_RATES),
    { pink: 3, hc2: 1, hc3: 2, hc: 4, t1: 10, t2: 2, t3: 5, d2: 1, d3: 2, 20: 7 });
});
test('counts already on the new rows are left alone', () =>
  assert.deepStrictEqual(migrateDrawerCounts({ pink: 2, t1: 5 }, DEFAULT_RATES), { pink: 2, t1: 5 }));
test('added prices still count, under Other', () => {
  const rows = drawerRows(DEFAULT_RATES, [20]);
  assert.strictEqual(rows.find((r) => r.key === '20').group, 'other');
  assert.strictEqual(drawerTotal(rows, { 20: 2 }, 0).sales, 40);
});
test('cents add up exactly', () =>
  assert.strictEqual(drawerTotal(drawerRows(DEFAULT_RATES, [2.5, 0.1]), { '2.5': 3, '0.1': 3 }, 0.2).total, 8));

console.log('\nValets: the line');
const { valetShift, valetNext, valetSkipped, valetOwner, valetJoin, valetUnjoin, valetSend,
  valetSkip, valetToggle, valetLeave, valetChange, valetMove, valetInitials, valetClash,
  valetLoad, ordinal, nameList, valetTime, valetSendTo, valetStale, valetReorder } = app;
const T0 = at(2026, 12, 10, 6, 0).getTime();
const MIN = 60000;
// The 12/10 AM paper sheet: Raymond, Jon, Moe and Kaylee signed in that order
function sheet1210() {
  let s = valetShift(T0);
  [['RB', 'Raymond'], ['JT', 'Jon'], ['MR', 'Moe'], ['KA', 'Kaylee']].forEach(([id, n], i) => { s = valetJoin(s, id, n, T0 + i * MIN); });
  return s;
}
const tix = (s, id) => s.v[id].tickets.join(' ');
test('sign-in order is the line order', () => {
  const s = sheet1210();
  assert.deepStrictEqual(s.line, ['RB', 'JT', 'MR', 'KA']);
  assert.strictEqual(valetNext(s), 'RB');
});
test('the paper sheet comes out the same, in rounds', () => {
  let s = sheet1210();
  ['896', '899', '914', '904', '918', '931', '939', '916', '925', '926', '932', '911', '901', '924']
    .forEach((t) => { s = valetSend(s, t, T0); });
  assert.strictEqual(tix(s, 'RB'), '896 918 925 901');
  assert.strictEqual(tix(s, 'JT'), '899 931 926 924');
  assert.strictEqual(tix(s, 'MR'), '914 939 932');
  assert.strictEqual(tix(s, 'KA'), '904 916 911');
});
test('a send goes on the next valet\'s row and sends them to the end', () => {
  const s = valetSend(sheet1210(), '896', T0 + 5 * MIN);
  assert.strictEqual(tix(s, 'RB'), '896');
  assert.strictEqual(s.v.RB.status, 'ready'); // no "on a run" status: just back in line
  assert.deepStrictEqual(s.line, ['JT', 'MR', 'KA', 'RB']);
});
test('the shift passed in is left unchanged', () => {
  const a = sheet1210();
  valetSend(a, '896', T0);
  assert.strictEqual(a.v.RB.tickets.length, 0);
  assert.deepStrictEqual(a.line, ['RB', 'JT', 'MR', 'KA']);
});
test('nobody is skipped by the app: after a full round, the first is up next again', () => {
  let s = sheet1210();
  ['1', '2', '3', '4'].forEach((t) => { s = valetSend(s, t, T0); });
  assert.strictEqual(valetNext(s), 'RB');
});
test('Skip passes over the valet for one car; they keep their spot', () => {
  let s = valetSkip(sheet1210());
  assert.strictEqual(valetNext(s), 'JT');
  assert.deepStrictEqual(valetSkipped(s), ['RB']);
  s = valetSend(s, '899', T0);
  assert.strictEqual(tix(s, 'JT'), '899');
  assert.deepStrictEqual(s.line, ['RB', 'MR', 'KA', 'JT']);
  assert.strictEqual(valetNext(s), 'RB'); // skip was for that car only
});
test('skipping everyone starts over from the front', () => {
  let s = sheet1210();
  for (let i = 0; i < 4; i++) s = valetSkip(s);
  assert.deepStrictEqual(s.skip, []);
  assert.strictEqual(valetNext(s), 'RB');
});
test('break takes a valet off the line; back puts them at the end', () => {
  let s = valetToggle(sheet1210(), 'JT', T0);
  assert.strictEqual(s.v.JT.status, 'break');
  assert.deepStrictEqual(s.line, ['RB', 'MR', 'KA']);
  s = valetToggle(s, 'JT', T0);
  assert.strictEqual(s.v.JT.status, 'ready');
  assert.deepStrictEqual(s.line, ['RB', 'MR', 'KA', 'JT']);
});
test('a save from v5/v6 with someone "on a run" loads them as ready, same spot', () => {
  const old = { shift: { start: T0, open: true, order: ['RB', 'JT'], line: ['JT', 'RB'],
    v: { RB: { name: 'Raymond', tickets: ['896'], status: 'run', since: T0 }, JT: { name: 'Jon', tickets: [], status: 'ready' } } } };
  const b = valetLoad(old).shift;
  assert.strictEqual(b.v.RB.status, 'ready');
  assert.deepStrictEqual(b.line, ['JT', 'RB']);
});
test('a late valet joins the end of the line', () => {
  const s = valetJoin(valetSend(sheet1210(), '896', T0), 'AB', 'Ana', T0);
  assert.deepStrictEqual(s.line, ['JT', 'MR', 'KA', 'RB', 'AB']);
  assert.deepStrictEqual(s.order, ['RB', 'JT', 'MR', 'KA', 'AB']);
});
test('left for the day: off the line, cars stay on the sheet', () => {
  let s = valetSend(sheet1210(), '896', T0);
  s = valetLeave(s, 'RB', T0);
  assert.strictEqual(s.v.RB.status, 'gone');
  assert.strictEqual(tix(s, 'RB'), '896');
  assert.ok(!s.line.includes('RB'));
  assert.strictEqual(valetToggle(s, 'RB', T0), s); // Break/Back does nothing for someone who left
  s = valetJoin(s, 'RB', 'Raymond', T0); // added back
  assert.strictEqual(s.v.RB.status, 'ready');
  assert.strictEqual(tix(s, 'RB'), '896');
  assert.strictEqual(s.line[s.line.length - 1], 'RB');
  assert.deepStrictEqual(s.order, ['RB', 'JT', 'MR', 'KA']); // still 1st in
});
test('Change: the car goes to who picked it up; the one sent goes back to the front', () => {
  let s = valetSend(sheet1210(), '940', T0); // sent Raymond
  s = valetChange(s, '940', 'KA', T0 + MIN);
  assert.strictEqual(tix(s, 'RB'), '');
  assert.strictEqual(tix(s, 'KA'), '940');
  assert.strictEqual(s.v.RB.status, 'ready');
  assert.strictEqual(s.v.KA.status, 'ready');
  assert.deepStrictEqual(s.line, ['RB', 'JT', 'MR', 'KA']);
});
test('Change to a valet on break brings them back on the line', () => {
  let s = valetToggle(sheet1210(), 'MR', T0);
  s = valetSend(s, '940', T0);
  s = valetChange(s, '940', 'MR', T0);
  assert.strictEqual(s.v.MR.status, 'ready');
  assert.deepStrictEqual(s.line, ['RB', 'JT', 'KA', 'MR']);
});
test('fixing the sheet moves the ticket to the same place, line unchanged', () => {
  let s = sheet1210();
  ['896', '899', '914', '904', '918'].forEach((t) => { s = valetSend(s, t, T0); });
  const line = s.line.slice();
  s = valetMove(s, '918', 'KA');
  assert.strictEqual(tix(s, 'RB'), '896');
  assert.strictEqual(tix(s, 'KA'), '904 918');
  assert.deepStrictEqual(s.line, line);
  assert.strictEqual(valetMove(s, '918', 'KA'), s); // already there
  assert.strictEqual(valetMove(s, '777', 'KA'), s); // not on the sheet
});
test('a ticket\'s owner is found on any row, even someone who left', () => {
  let s = valetLeave(valetSend(sheet1210(), '896', T0), 'RB', T0);
  assert.strictEqual(valetOwner(s, '896'), 'RB');
  assert.strictEqual(valetOwner(s, '897'), null);
});
test('undo a sign-in only before any cars', () => {
  let s = valetUnjoin(sheet1210(), 'JT');
  assert.deepStrictEqual(s.order, ['RB', 'MR', 'KA']);
  assert.ok(!s.v.JT);
  s = valetSend(s, '896', T0);
  assert.strictEqual(valetUnjoin(s, 'RB'), s);
});
test('nobody in line: no next valet, sending does nothing', () => {
  const s = valetShift(T0);
  assert.strictEqual(valetNext(s), null);
  assert.strictEqual(valetSend(s, '896', T0), s);
});
test('initials: letters only, upper case, 3 at most; clashes are named', () => {
  assert.strictEqual(valetInitials('j.t4x z'), 'JTX');
  const roster = [{ id: 'JT', name: 'Jon' }];
  assert.strictEqual(valetClash(roster, 'JT'), 'Jon');
  assert.strictEqual(valetClash(roster, 'AB'), '');
});
test('ordinals and name lists read naturally', () => {
  assert.deepStrictEqual([1, 2, 3, 4, 11, 12, 13, 21, 22, 23, 101].map(ordinal),
    ['1st', '2nd', '3rd', '4th', '11th', '12th', '13th', '21st', '22nd', '23rd', '101st']);
  assert.strictEqual(nameList(['Jon']), 'Jon');
  assert.strictEqual(nameList(['Jon', 'Moe']), 'Jon and Moe');
  assert.strictEqual(nameList(['Jon', 'Moe', 'Kaylee']), 'Jon, Moe and Kaylee');
});
test('a saved shift loads back the same', () => {
  const s = valetSend(sheet1210(), '896', T0);
  const back = valetLoad(JSON.parse(JSON.stringify({ roster: [{ id: 'RB', name: 'Raymond' }], shift: s, sent: { id: 'RB', t: '896' } })));
  assert.deepStrictEqual(back.shift, s);
  assert.deepStrictEqual(back.sent, { id: 'RB', t: '896' });
});
test('a broken save loads as empty or drops the bad parts', () => {
  assert.deepStrictEqual(valetLoad(null), { roster: [], shift: null, sent: null });
  assert.deepStrictEqual(valetLoad('x'), { roster: [], shift: null, sent: null });
  const b = valetLoad({ roster: [{ id: 'jt', name: 'Jon' }, { id: 'MR', name: 'Moe' }, { id: 'MR', name: 'Dup' }],
    shift: { start: T0, v: { MR: { name: 'Moe', tickets: ['12', 'x', 5], status: 'weird' }, bad: {} }, line: ['MR', 'MR', 'ZZ'] },
    sent: { id: 'MR', t: '99' } });
  assert.deepStrictEqual(b.roster, [{ id: 'MR', name: 'Moe' }]);
  assert.deepStrictEqual(b.shift.v.MR.tickets, ['12', '5']);
  assert.strictEqual(b.shift.v.MR.status, 'ready');
  assert.deepStrictEqual(b.shift.line, ['MR']);
  assert.deepStrictEqual(b.shift.order, ['MR']);
  assert.strictEqual(b.sent, null);
});

console.log('\nValets: the time each car was sent for');
const tm = (s, id) => s.v[id].times.map((x) => x ? (x - T0) / MIN : 0).join(' ');
test('each send logs its time next to the ticket', () => {
  let s = valetSend(sheet1210(), '896', T0 + 12 * MIN);
  s = valetSend(s, '899', T0 + 15 * MIN);
  assert.strictEqual(valetTime(s, 'RB', '896'), T0 + 12 * MIN);
  assert.strictEqual(valetTime(s, 'JT', '899'), T0 + 15 * MIN);
  assert.strictEqual(valetTime(s, 'MR', '899'), 0);
});
test('Change keeps the time the car was sent for', () => {
  let s = valetSend(sheet1210(), '940', T0 + 30 * MIN);
  s = valetChange(s, '940', 'KA', T0 + 33 * MIN);
  assert.strictEqual(valetTime(s, 'KA', '940'), T0 + 30 * MIN);
  assert.deepStrictEqual(s.v.RB.times, []);
});
test('a ticket moved on the sheet keeps its time and goes in time order', () => {
  let s = sheet1210();
  [['896', 0], ['899', 5], ['914', 9], ['904', 14], ['918', 20], ['931', 26], ['939', 31], ['916', 37]]
    .forEach(([t, m]) => { s = valetSend(s, t, T0 + m * MIN); });
  // Kaylee: 904 (6:14), 916 (6:37). Raymond's 918 (6:20) goes between them.
  s = valetMove(s, '918', 'KA');
  assert.strictEqual(tix(s, 'KA'), '904 918 916');
  assert.strictEqual(tm(s, 'KA'), '14 20 37');
  assert.strictEqual(tix(s, 'RB'), '896');
  assert.strictEqual(tm(s, 'RB'), '0');
});
test('with the same number on two rows, Change moves the one just sent', () => {
  let s = valetSend(sheet1210(), '918', T0 + MIN); // Raymond
  s = valetSend(s, '918', T0 + 2 * MIN); // Jon, sent anyway
  s = valetChange(s, '918', 'MR', T0 + 3 * MIN, 'JT');
  assert.strictEqual(tix(s, 'RB'), '918');
  assert.strictEqual(tix(s, 'JT'), '');
  assert.strictEqual(tix(s, 'MR'), '918');
  assert.strictEqual(valetTime(s, 'MR', '918'), T0 + 2 * MIN);
});
test('on the sheet, the exact ticket tapped is the one moved', () => {
  let s = valetSend(sheet1210(), '918', T0 + MIN);
  s = valetSend(s, '918', T0 + 2 * MIN);
  s = valetMove(s, '918', 'KA', 'JT', 0);
  assert.strictEqual(tix(s, 'RB'), '918');
  assert.strictEqual(tix(s, 'KA'), '918');
  assert.strictEqual(valetTime(s, 'KA', '918'), T0 + 2 * MIN);
});
test('a sheet saved before times were logged still loads, times not known', () => {
  const old = { shift: { start: T0, open: true, v: { RB: { name: 'Raymond', tickets: ['896', '918'], status: 'ready' } }, order: ['RB'], line: ['RB'] } };
  const b = valetLoad(old).shift;
  assert.deepStrictEqual(b.v.RB.times, [0, 0]);
  const s = valetSend(b, '925', T0 + 40 * MIN);
  assert.strictEqual(tm(s, 'RB'), '0 0 40');
});
test('saved times stay with their tickets when bad tickets are dropped', () => {
  const b = valetLoad({ shift: { start: T0, v: { MR: { name: 'Moe', tickets: ['12', 'x', '5'], times: [T0, T0 + MIN, T0 + 2 * MIN] } } } });
  assert.deepStrictEqual(b.shift.v.MR.tickets, ['12', '5']);
  assert.deepStrictEqual(b.shift.v.MR.times, [T0, T0 + 2 * MIN]);
});

console.log('\nValets: reorder the line');
test('moving a valet to the front makes them up next', () => {
  const s = valetReorder(sheet1210(), 'MR', 0);
  assert.deepStrictEqual(s.line, ['MR', 'RB', 'JT', 'KA']);
  assert.strictEqual(valetNext(s), 'MR');
});
test('moving the one up next further back changes who is next', () => {
  const s = valetReorder(sheet1210(), 'RB', 2);
  assert.deepStrictEqual(s.line, ['JT', 'MR', 'RB', 'KA']);
  assert.strictEqual(valetNext(s), 'JT');
});
test('Move up / Move down: one place at a time, stopping at the ends', () => {
  let s = valetReorder(sheet1210(), 'KA', 3 - 1); // Move up
  assert.deepStrictEqual(s.line, ['RB', 'JT', 'KA', 'MR']);
  s = valetReorder(s, 'RB', -1); // already at the front
  assert.deepStrictEqual(s.line, ['RB', 'JT', 'KA', 'MR']);
  s = valetReorder(s, 'RB', 99); // past the end lands at the end
  assert.deepStrictEqual(s.line, ['JT', 'KA', 'MR', 'RB']);
});
test('dropping in the same place, or moving someone not in line, changes nothing', () => {
  const a = sheet1210();
  assert.strictEqual(valetReorder(a, 'JT', 1), a);
  const b = valetToggle(a, 'JT', T0); // on break: not in the line
  assert.strictEqual(valetReorder(b, 'JT', 0), b);
  assert.strictEqual(valetReorder(a, 'ZZ', 0), a);
  assert.strictEqual(valetReorder(a, 'MR', 1.5), a);
});
test('reordering clears skips, so the front of the line is up next', () => {
  let s = valetSkip(sheet1210()); // Raymond skipped: Jon up next
  s = valetReorder(s, 'KA', 1);
  assert.deepStrictEqual(s.skip, []);
  assert.strictEqual(valetNext(s), 'RB');
});
test('reordering leaves the shift passed in, the cars and the times alone', () => {
  const a = valetSend(sheet1210(), '896', T0 + 5 * MIN); // Raymond to the end
  const b = valetReorder(a, 'RB', 0);
  assert.deepStrictEqual(a.line, ['JT', 'MR', 'KA', 'RB']);
  assert.strictEqual(tix(b, 'RB'), '896');
  assert.strictEqual(valetTime(b, 'RB', '896'), T0 + 5 * MIN);
  assert.deepStrictEqual(b.order, a.order); // sign-in order on the sheet doesn't change
});
test('the new order survives a reload, and the next send follows it', () => {
  const s = valetReorder(sheet1210(), 'KA', 0);
  const saved = JSON.parse(JSON.stringify({ roster: [], shift: s, sent: null })); // as in parkclock.valets.v1
  const back = valetLoad(saved).shift;
  assert.deepStrictEqual(back.line, ['KA', 'RB', 'JT', 'MR']);
  assert.strictEqual(valetNext(back), 'KA');
  const after = valetSend(back, '940', T0);
  assert.strictEqual(tix(after, 'KA'), '940');
  assert.deepStrictEqual(after.line, ['RB', 'JT', 'MR', 'KA']);
});

console.log('\nValets: tap who takes it, and old sheets');
test('tapping a valet sends them; the one up next keeps their spot', () => {
  const s = valetSendTo(sheet1210(), '940', 'MR', T0 + 9 * MIN); // Raymond was next, Moe took it
  assert.strictEqual(tix(s, 'MR'), '940');
  assert.strictEqual(valetTime(s, 'MR', '940'), T0 + 9 * MIN);
  assert.deepStrictEqual(s.line, ['RB', 'JT', 'KA', 'MR']);
  assert.strictEqual(valetNext(s), 'RB');
});
test('tapping a valet on break sends them and puts them back in line', () => {
  let s = valetToggle(sheet1210(), 'JT', T0);
  s = valetSendTo(s, '940', 'JT', T0);
  assert.strictEqual(s.v.JT.status, 'ready');
  assert.deepStrictEqual(s.line, ['RB', 'MR', 'KA', 'JT']);
});
test('tapping a valet clears skips; someone who left can\'t be sent', () => {
  let s = valetSkip(sheet1210());
  s = valetSendTo(s, '940', 'KA', T0);
  assert.deepStrictEqual(s.skip, []);
  const g = valetLeave(s, 'MR', T0);
  assert.strictEqual(valetSendTo(g, '941', 'MR', T0), g);
});
test('a sheet 12 hours old asks for a new shift; Keep waits another 12 hours', () => {
  const s = sheet1210(); // started 6:00 AM
  assert.strictEqual(valetStale(s, T0 + 11 * 60 * MIN), false);
  assert.strictEqual(valetStale(s, T0 + 12 * 60 * MIN), true);
  const kept = Object.assign({}, s, { kept: T0 + 12 * 60 * MIN });
  assert.strictEqual(valetStale(kept, T0 + 20 * 60 * MIN), false);
  assert.strictEqual(valetStale(kept, T0 + 24 * 60 * MIN), true);
  assert.strictEqual(valetStale(valetShift(T0), T0 + 48 * 60 * MIN), false); // nobody signed in: nothing to ask
  assert.strictEqual(valetStale(null, T0), false);
});
test('Keep this sheet is remembered after reopening', () => {
  const s = Object.assign(sheet1210(), { kept: T0 + 13 * 60 * MIN });
  assert.strictEqual(valetLoad({ shift: JSON.parse(JSON.stringify(s)) }).shift.kept, T0 + 13 * 60 * MIN);
});

console.log('\nValets: waiting cars (who came first)');
const { valetWaiting, valetOut, valetOutUpTo, valetGive, OUT_MINS } = app;
// Jon, Kaylee, Raymond, Moe in line; cars sent over 12 minutes
function busy() {
  let s = valetShift(T0);
  [['JT', 'Jon'], ['KA', 'Kaylee'], ['RB', 'Raymond'], ['MR', 'Moe']].forEach(([id, n]) => { s = valetJoin(s, id, n, T0); });
  s = valetSendTo(s, '204', 'MR', T0 + 1 * MIN);
  s = valetSendTo(s, '3301', 'RB', T0 + 4 * MIN);
  s = valetSendTo(s, '918', 'KA', T0 + 6 * MIN);
  s = valetSendTo(s, '926', 'MR', T0 + 9 * MIN);
  s = valetSendTo(s, '931', 'JT', T0 + 12 * MIN);
  return s;
}
const wt = (s, now, max) => valetWaiting(s, now, max || 60).map((c) => c.t + ':' + c.id).join(' ');
const NOW = T0 + 13 * MIN;
test('every car sent waits, in the order the customers came, oldest first', () => {
  assert.strictEqual(wt(busy(), NOW), '204:MR 3301:RB 918:KA 926:MR 931:JT');
  const w = valetWaiting(busy(), NOW, 60);
  assert.deepStrictEqual(w[3], { t: '926', id: 'MR', i: 1, at: T0 + 9 * MIN });
});
test('nothing has to be tapped: a send alone puts the car on Waiting', () => {
  const s = valetSend(busy(), '940', NOW);
  assert.strictEqual(wt(s, NOW).split(' ').pop(), '940:RB');
});
test('Out takes one car off Waiting; it stays on the sheet', () => {
  const s = valetOut(busy(), [{ id: 'KA', i: 0, t: '918' }], NOW);
  assert.strictEqual(wt(s, NOW), '204:MR 3301:RB 926:MR 931:JT');
  assert.strictEqual(tix(s, 'KA'), '918');
  assert.strictEqual(s.v.KA.outs[0], NOW);
  assert.strictEqual(valetOut(s, [{ id: 'KA', i: 0, t: '777' }], NOW), s); // wrong number: nothing changes
});
test('Out, with the ones before it, clears that car and every older one', () => {
  const s = valetOutUpTo(busy(), 'KA', 0, NOW, 60);
  assert.strictEqual(wt(s, NOW), '926:MR 931:JT');
  const all = valetOutUpTo(busy(), 'JT', 0, NOW, 60); // the newest car clears them all
  assert.strictEqual(wt(all, NOW), '');
  assert.strictEqual(valetOutUpTo(busy(), 'KA', 5, NOW, 60).v.KA.outs.length, 1); // not waiting: unchanged
});
test('after the minutes in Settings, a car is assumed out', () => {
  const s = busy();
  assert.strictEqual(wt(s, T0 + 15 * MIN, 15), '204:MR 3301:RB 918:KA 926:MR 931:JT'); // #204 waited 14 min: still there
  assert.strictEqual(wt(s, T0 + 16 * MIN, 15), '3301:RB 918:KA 926:MR 931:JT'); // 15 min: #204 counts as out
  assert.strictEqual(wt(s, T0 + 16 * MIN, 30), '204:MR 3301:RB 918:KA 926:MR 931:JT'); // a longer setting brings it back
  assert.strictEqual(wt(s, T0 + 80 * MIN, 60), '');
  assert.strictEqual(tix(s, 'MR'), '204 926'); // still on the sheet
});
test('cars with no known time (saves from v5) never wait', () => {
  const b = valetLoad({ shift: { start: T0, v: { MR: { name: 'Moe', tickets: ['12', '13'] } }, line: ['MR'] } }).shift;
  assert.deepStrictEqual(b.v.MR.outs, [0, 0]);
  assert.deepStrictEqual(valetWaiting(b, NOW, 60), []);
  assert.deepStrictEqual(valetWaiting(null, NOW, 60), []);
});
test('a helper gets a waiting car: it keeps its place, they go to the end of the line', () => {
  const s0 = busy(); // each valet went to the end after their car
  assert.deepStrictEqual(s0.line, ['RB', 'KA', 'MR', 'JT']);
  const s = valetGive(s0, 'KA', 0, 'RB');
  assert.strictEqual(wt(s, NOW), '204:MR 3301:RB 918:RB 926:MR 931:JT'); // #918 still 3rd
  assert.strictEqual(tix(s, 'KA'), '');
  assert.strictEqual(tix(s, 'RB'), '3301 918');
  assert.strictEqual(valetTime(s, 'RB', '918'), T0 + 6 * MIN); // keeps the time it was sent
  assert.deepStrictEqual(s.line, ['KA', 'MR', 'JT', 'RB']); // Kaylee keeps her spot (now first), Raymond to the end
  assert.strictEqual(valetNext(s), 'KA');
});
test('a helper on break who takes a car is back in line, at the end', () => {
  const s = valetGive(valetToggle(busy(), 'JT', NOW), 'MR', 0, 'JT');
  assert.strictEqual(s.v.JT.status, 'ready');
  assert.deepStrictEqual(s.line, ['RB', 'KA', 'MR', 'JT']);
  assert.strictEqual(tix(s, 'JT'), '204 931'); // in time order on the row
});
test('someone new helping out joins the line, takes the car, and stays', () => {
  let s = valetJoin(busy(), 'DL', 'Dee', NOW);
  s = valetGive(s, 'KA', 0, 'DL');
  assert.strictEqual(tix(s, 'DL'), '918');
  assert.deepStrictEqual(s.line, ['RB', 'KA', 'MR', 'JT', 'DL']);
  assert.strictEqual(s.v.DL.status, 'ready');
  s = valetSend(s, '950', NOW); // next car: the line carries on as usual
  assert.deepStrictEqual(s.line, ['KA', 'MR', 'JT', 'DL', 'RB']);
});
test('give does nothing to the same valet, a valet who left, or a car not there', () => {
  const s = busy();
  assert.strictEqual(valetGive(s, 'KA', 0, 'KA'), s);
  assert.strictEqual(valetGive(valetLeave(s, 'RB', NOW), 'KA', 0, 'RB').v.KA.tickets.length, 1);
  assert.strictEqual(valetGive(s, 'KA', 4, 'RB'), s);
  assert.strictEqual(valetGive(s, 'ZZ', 0, 'RB'), s);
});
test('a car marked out stays out when it is moved on the sheet or changed', () => {
  let s = valetOut(busy(), [{ id: 'MR', i: 0, t: '204' }], NOW);
  s = valetMove(s, '204', 'KA', 'MR', 0);
  assert.deepStrictEqual([tix(s, 'KA'), s.v.KA.outs.join(' ')], ['204 918', NOW + ' 0']);
  assert.strictEqual(wt(s, NOW), '3301:RB 918:KA 926:MR 931:JT');
  const c = valetChange(busy(), '931', 'KA', NOW, 'JT'); // just sent, not out: still waiting, with Kaylee
  assert.strictEqual(wt(c, NOW).split(' ').pop(), '931:KA');
});
test('out times are saved and load back', () => {
  const s = valetOut(busy(), [{ id: 'RB', i: 0, t: '3301' }], NOW);
  const back = valetLoad(JSON.parse(JSON.stringify({ shift: s }))).shift;
  assert.deepStrictEqual(back, s);
  assert.strictEqual(wt(back, NOW), '204:MR 918:KA 926:MR 931:JT');
});
test('the settings code keeps the minutes before a car counts as out', () => {
  const s = JSON.parse(JSON.stringify(DEFAULT_SETTINGS));
  assert.strictEqual(s.assumeOut, 60);
  assert.deepStrictEqual(OUT_MINS, [15, 20, 30, 45, 60]);
  s.assumeOut = 20;
  assert.deepStrictEqual(decodeSettings(encodeSettings(s)), s);
  s.assumeOut = 25; // not one of the choices
  assert.strictEqual(decodeSettings(encodeSettings(s)), null);
});
test('a code from version 8 still restores, with 60 minutes', () => {
  const v7 = 'PC1-4mo.p0.99c.uk.3340.104.104.15o.2bc.0.2s.0.0.2s.2s.2tuo.rs0.2s.5k.2s.2s-l5';
  assert.strictEqual(decodeSettings(v7).assumeOut, 60);
  const s = JSON.parse(JSON.stringify(DEFAULT_SETTINGS));
  s.sbPanel = false;
  const v8 = encodeSettings(s).replace(/\.[0-9a-z]+-[0-9a-z]{2}$/, ''); // drop the last number: a v8 code
  const body = v8.slice(4);
  let h = 7; for (let i = 0; i < body.length; i++) h = (h * 31 + body.charCodeAt(i)) % 1296;
  const r = decodeSettings(v8 + '-' + h.toString(36).padStart(2, '0'));
  assert.ok(r, 'v8 code decodes');
  assert.strictEqual(r.sbPanel, false);
  assert.strictEqual(r.assumeOut, 60);
});

console.log(`\n${passed} passed, ${failed} failed\n`);
process.exit(failed ? 1 : 0);
