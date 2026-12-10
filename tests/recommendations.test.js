const assert = require('node:assert/strict');
const test = require('node:test');
const fs = require('node:fs');
const data = require('../web/traits/sets/19/data.json');
const labels = require('../web/traits/sets/19/zh_CN.json');
const Collab = require('../web/traits/collab.js');
const BoardScore = require('../web/traits/board-score.js');
const SU = require('../web/traits/search-utils.js');
const Recommendations = require('../web/traits/recommendations.js');
const highs = require('../web/traits/vendor/highs.js')({
  wasmBinary: fs.readFileSync(require.resolve('../web/traits/vendor/highs.wasm')),
});

test('all S19 roster labels, trait memberships and first thresholds match the snapshot', () => {
  assert.equal(labels.gameBuild, data.gameBuild);
  for (const champion of data.champions) {
    assert.ok(labels.champions[champion.key]);
    for (const trait of champion.traits) assert.ok(data.traits[trait]);
  }
  for (const [key, trait] of Object.entries(data.traits)) {
    assert.ok(labels.traits[key]);
    assert.equal(trait.minUnits, trait.bp.length ? Math.min(...trait.bp) : null);
    assert.equal(SU.isUnique(trait), trait.minUnits === 1);
  }
  assert.equal(SU.scoreFloor(data.traits.Heartsteel), Infinity);
  assert.equal(SU.scoreFloor(data.traits.RB), Infinity);
});

test('manual Collab is unlimited, idempotent and removable without mutating Sona', () => {
  const keys = data.champions.map(c => c.key);
  const all = Collab.applyCollabGroup(data, null, [...keys, ...keys]);
  assert.ok(all.champions.every(c => c.traits.filter(t => t === 'Collab').length === 1));
  assert.deepEqual(data.champions.filter(c => c.traits.includes('Collab')).map(c => c.name), ['Sona']);
  const indexes = ['Sona', 'Lucian', 'Bard', 'Galio', 'Kayn'].map(name => data.champions.findIndex(c => c.name === name));
  for (const count of [2, 3, 4, 5]) {
    const db = Collab.applyCollabGroup(data, null, indexes.slice(0, count).map(i => keys[i]));
    const T = BoardScore.tables(db);
    const row = BoardScore.scoreRoster(db, T, indexes, [], []);
    const collab = row.active.find(([t]) => T.traitKeys[t] === 'Collab');
    assert.equal(collab?.[2] ?? -1, count < 3 ? -1 : count < 5 ? 0 : 1);
    assert.equal(row.live, count < 3 ? 1 : 2);
    assert.equal(row.active.length, count < 3 ? 3 : 4);
  }
});

test('both recommendations match brute-force top-five objectives under a population ceiling', async () => {
  const names = ['Neeko','Yunara','Ziggs','Annie','Gragas','Lucian','Lux','Tristana','Bard','Galio','Sona','Rell'];
  const db = Collab.applyCollabGroup(data, null, names.slice(0, 5).map(name =>
    data.champions.find(c => c.name === name).key));
  const T = BoardScore.tables(db);
  const pool = names.map(name => db.champions.findIndex(c => c.name === name));
  for (const [mode, tier] of [['smeech', 2], ['jazz', 2], ['jazz', 3]]) {
    const opts = { mode, size: 8, jazzTier: tier, reqIdx: [pool[5]], poolIdx: pool, excludeFive: true };
    const expected = [];
    for (let mask = 1; mask < (1 << pool.length); mask++) {
      const roster = pool.filter((c, i) => mask & (1 << i));
      if (roster.length > opts.size || !roster.includes(pool[5])) continue;
      const row = BoardScore.scoreRoster(db, T, roster, [], []);
      if (mode === 'smeech' && (row.live < 9 || roster.some(i => T.cost[i] === 5))) continue;
      if (mode === 'jazz' && !row.active.some(([t, n]) => T.traitKeys[t] === 'Jazz' && n >= tier)) continue;
      expected.push({ units: roster, nonUnique: row.live, cost: row.gold / 3 });
    }
    const result = Recommendations.solve(await highs, db, T, opts);
    assert.equal(result.proved, true);
    const objective = row => mode === 'smeech' ? row.cost : [row.nonUnique, row.cost];
    assert.deepEqual(result.rows.map(objective), expected.sort(Recommendations.rank(mode)).slice(0, 5).map(objective));
    assert.equal(new Set(result.rows.map(r => r.units.join(','))).size, result.rows.length);
    for (const row of result.rows) assert.ok(row.units.includes(pool[5]));
  }
});

test('conflicting locks are explicit, and an impossible trait requirement is infeasible', async () => {
  const T = BoardScore.tables(data);
  const five = T.cost.indexOf(5), lucian = T.championIndex.get('DA_Lucian19');
  const opts = { mode: 'smeech', size: 8, poolIdx: [lucian], reqIdx: [five], excludeFive: true };
  assert.match(Recommendations.solve(await highs, data, T, opts).error, /锁定/);
  assert.equal(Recommendations.solve(await highs, data, T, { ...opts, reqIdx: [] }).infeasible, true);
  assert.equal(Recommendations.solve(await highs, data, T, {
    ...opts, mode: 'jazz', jazzTier: 2, reqIdx: [lucian],
  }).infeasible, true);
});
