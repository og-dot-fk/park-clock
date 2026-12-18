// Park clock logic tests. Run with: node tests.js
// Times are checked in New York time so the daylight-saving tests are real.
process.env.TZ = 'America/New_York';

const assert = require('assert');
const app = require('./app.js');
const { fee, resolveEntry, nextIncrease, change, minutesParked, windows,
  formatWhen, paidOptions, DEFAULT_RATES, validateRates,
  encodeSettings, decodeSettings, DEFAULT_SETTINGS } = app;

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
test('day button moves back whole days, keeping AM/PM', () => {
  const e = resolveEntry('135', t517, null, 2);
  assert.strictEqual(hm(e.date), '1:35 PM');
  assert.strictEqual(e.date.getDate(), 15);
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
test('new settings default to Slide, plain face, motion on', () => {
  assert.strictEqual(DEFAULT_SETTINGS.anim, 'slide');
  assert.strictEqual(DEFAULT_SETTINGS.face, 'plain');
  assert.strictEqual(DEFAULT_SETTINGS.motion, true);
});

/* ---- Drawer ---- */
const { drawerPrices, drawerRows, drawerTotal } = app;
test('drawer prices come from the rates, plus 2- and 3-day prices', () =>
  assert.deepStrictEqual(drawerPrices(DEFAULT_RATES, []), [9, 11, 13, 26, 39]));
test('added prices join the list in order, without repeats', () =>
  assert.deepStrictEqual(drawerPrices(DEFAULT_RATES, [5, 13, 20]), [5, 9, 11, 13, 20, 26, 39]));
test('drawer rows start with Validation 1, 2 and 3 days ($5 a day) and Handicap, then each price', () => {
  const rows = drawerRows(DEFAULT_RATES, []);
  assert.deepStrictEqual(rows.map((r) => r.key), ['val', 'val2', 'val3', 'hc', '9', '11', '13', '26', '39']);
  assert.deepStrictEqual(rows.slice(0, 4).map((r) => r.price), [5, 10, 15, 5]);
});
test('drawer total: validation 2 × 1 day + 1 × 2 days, 1 handicap, 10 × $9, 3 × $13, 2 × $26 = $206', () => {
  const t = drawerTotal(drawerRows(DEFAULT_RATES, []), { val: 2, val2: 1, hc: 1, 9: 10, 13: 3, 26: 2 }, 0);
  assert.strictEqual(t.tickets, 19);
  assert.strictEqual(t.sales, 206);
  assert.strictEqual(t.total, 206);
});
test('starting cash is added to the total', () =>
  assert.strictEqual(drawerTotal(drawerRows(DEFAULT_RATES, []), { 9: 2 }, 100).total, 118));
test('empty, negative or broken counts count as zero', () => {
  const t = drawerTotal(drawerRows(DEFAULT_RATES, []), { 9: '', 11: -3, 13: 'abc', 26: 1, hc: 'x' }, '');
  assert.strictEqual(t.tickets, 1);
  assert.strictEqual(t.total, 26);
});
test('counts for prices no longer on the list are left out', () =>
  assert.strictEqual(drawerTotal(drawerRows(DEFAULT_RATES, []), { 9: 1, 17: 5 }, 0).total, 9));
test('cents add up exactly', () =>
  assert.strictEqual(drawerTotal(drawerRows(DEFAULT_RATES, [2.5, 0.1]), { '2.5': 3, '0.1': 3 }, 0.2).total, 8));

console.log(`\n${passed} passed, ${failed} failed\n`);
process.exit(failed ? 1 : 0);
