// Unit tests for the INSIGHTS block in index.html (goalLogic + insightLogic).
// Run: node --test tests/*.test.js
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');

const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
const src = html.slice(html.indexOf('/* INSIGHTS-BEGIN'), html.indexOf('/* INSIGHTS-END */'));
const { goalLogic, insightLogic } = new Function(src + '\nreturn { goalLogic, insightLogic };')();

// n consecutive date keys ending 2026-12-03 (a Thursday), oldest first
function keys(n) {
  const out = [];
  for (let i = n - 1; i >= 0; i--) {
    const d = new Date(2026, 11, 3);
    d.setDate(d.getDate() - i);
    out.push(`${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`);
  }
  return out;
}

const missions = [
  { id: 'half', label: 'Run a half marathon', column: 'body' },
  { id: 'books', label: 'Read 24 books', column: 'mind' },
];
const columns = [{ key: 'body', label: 'Body' }, { key: 'mind', label: 'Mind' }, { key: 'biz', label: 'Business' }];
const habits = [
  { id: 'workout', label: 'Workout', goalId: 'half' },
  { id: 'read', label: 'Read', goalId: 'books' },
  { id: 'meditate', label: 'Meditate', area: 'mind' },
  { id: 'post', label: 'Post' },
];

test('habitArea: goal column wins, then own area, else null', () => {
  assert.strictEqual(goalLogic.habitArea(habits[0], missions), 'body');
  assert.strictEqual(goalLogic.habitArea({ id: 'x', goalId: 'half', area: 'mind' }, missions), 'body');
  assert.strictEqual(goalLogic.habitArea(habits[2], missions), 'mind');
  assert.strictEqual(goalLogic.habitArea(habits[3], missions), null);
});

test('dangling goalId is ignored and falls back to area', () => {
  const h = { id: 'x', goalId: 'deleted', area: 'biz' };
  assert.strictEqual(goalLogic.habitGoal(h, missions), null);
  assert.strictEqual(goalLogic.habitArea(h, missions), 'biz');
});

test('old habits without new fields read as unlinked', () => {
  const old = { id: 'wake', label: 'Wake', section: 'routines', xp: 10 };
  assert.strictEqual(goalLogic.habitGoal(old, missions), null);
  assert.strictEqual(goalLogic.habitArea(old, missions), null);
  assert.deepStrictEqual(goalLogic.habitsForGoal('half', [old, habits[0]]).map(h => h.id), ['workout']);
});

test('completionCount and consistency skip leading empty days and skips', () => {
  const ks = keys(10);
  const log = {};
  // nothing logged on first 4 days; days 4-9: done, done, skip, miss, done, done
  log[ks[4]] = { read: true }; log[ks[5]] = { read: true };
  log[ks[6]] = { read: { skipped: true, prevStreak: 2 } };
  log[ks[7]] = { workout: true };
  log[ks[8]] = { read: true }; log[ks[9]] = { read: true };
  assert.strictEqual(goalLogic.completionCount(log, 'read', ks), 4);
  assert.strictEqual(goalLogic.consistency(log, 'read', ks), 4 / 5);
  assert.strictEqual(goalLogic.consistency({}, 'read', ks), null);
});

test('lift finds the habit that raises the rest of the day', () => {
  const ks = keys(28);
  const log = {};
  ks.forEach((k, i) => {
    const worked = i % 2 === 0;
    // workout days: read + meditate + post done; other days: only read
    log[k] = worked ? { workout: true, read: true, meditate: true, post: true } : { read: true };
  });
  const r = insightLogic.lift(log, habits, ks);
  assert.ok(r);
  assert.strictEqual(r.habitId, 'workout');
  assert.strictEqual(r.withDays, 14);
  assert.strictEqual(r.withoutDays, 14);
  assert.ok(Math.abs(r.withPct - 1) < 1e-9);
  assert.ok(Math.abs(r.withoutPct - 1 / 3) < 1e-9);
});

test('lift returns null when data is too thin or flat', () => {
  const ks = keys(10);
  const log = {};
  ks.forEach((k, i) => { log[k] = i % 2 ? { workout: true, read: true } : { read: true }; });
  assert.strictEqual(insightLogic.lift(log, habits, ks), null); // only 5 days each side
  const flat = {};
  keys(30).forEach(k => { flat[k] = { workout: true, read: true, meditate: true, post: true }; });
  assert.strictEqual(insightLogic.lift(flat, habits, keys(30)), null); // never a "without" day
  assert.strictEqual(insightLogic.lift({}, habits, keys(30)), null);
});

test('areaTrends compares last 30 days with the 30 before', () => {
  const ks = keys(60);
  const log = {};
  ks.forEach((k, i) => {
    const recent = i >= 30;
    log[k] = {
      workout: recent ? true : i % 2 === 0,   // body 50% -> 100%
      read: true, meditate: recent ? i % 2 === 0 : true, // mind 100% -> 75%
    };
  });
  const r = insightLogic.areaTrends(log, habits, missions, columns, ks);
  const body = r.find(a => a.area === 'body');
  const mind = r.find(a => a.area === 'mind');
  assert.strictEqual(r.find(a => a.area === 'biz'), undefined); // no habits there
  assert.strictEqual(body.current, 1);
  assert.strictEqual(body.previous, 0.5);
  assert.strictEqual(body.change, 0.5);
  assert.strictEqual(mind.current, 0.75);
  assert.strictEqual(mind.change, -0.25);
  assert.strictEqual(body.points.length, 2);
});

test('areaTrends gives no change without a full previous month', () => {
  const ks = keys(40);
  const log = {};
  ks.forEach(k => { log[k] = { workout: true }; });
  const body = insightLogic.areaTrends(log, habits, missions, columns, ks).find(a => a.area === 'body');
  assert.strictEqual(body.current, 1);
  assert.strictEqual(body.change, null);
});

test('slipping names the most-missed habit and its weekdays', () => {
  const ks = keys(28); // 2026-11-06 (Fri) .. 2026-12-03 (Thu)
  const log = {};
  ks.forEach(k => {
    const [y, m, d] = k.split('-').map(Number);
    const wd = new Date(y, m - 1, d).getDay();
    // post missed every Monday and Tuesday, everything else always done
    log[k] = { workout: true, read: true, meditate: true, post: wd !== 1 && wd !== 2 };
  });
  const r = insightLogic.slipping(log, habits, ks);
  assert.strictEqual(r.habitId, 'post');
  assert.strictEqual(r.missed, 8);
  assert.strictEqual(r.counted, 28);
  assert.deepStrictEqual(r.weekdays, [1, 2]);
});

test('slipping ignores skips and small numbers of misses', () => {
  const ks = keys(30);
  const log = {};
  ks.forEach((k, i) => {
    log[k] = { workout: true, read: true, meditate: true,
      post: i < 10 ? { skipped: true, prevStreak: 0 } : (i < 13 ? false : true) };
  });
  assert.strictEqual(insightLogic.slipping(log, habits, ks), null); // 3 misses < 4
});

test('overallConsistency counts all habits, skips excluded', () => {
  const ks = keys(3);
  const log = {
    [ks[0]]: { workout: true, read: true },
    [ks[1]]: { workout: true, post: { skipped: true, prevStreak: 0 } },
    [ks[2]]: {},
  };
  // day0 2/4, day1 1/3, day2 0/4 -> 3/11
  assert.strictEqual(goalLogic.overallConsistency(log, habits, ks), 3 / 11);
  assert.strictEqual(goalLogic.overallConsistency({}, habits, ks), null);
});
