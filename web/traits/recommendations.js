// S19 recommendations use a population ceiling and one-copy shop prices.
(function (root, factory) {
  const api = factory(root.BoardScore || require('./board-score.js'),
    root.LpModel || require('./lp-model.js'));
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.Recommendations = api;
})(typeof self !== 'undefined' ? self : globalThis, function (BoardScore, LpModel) {
  function rank(mode) {
    return (a, b) => (mode === 'jazz' ? b.nonUnique - a.nonUnique : 0)
      || a.cost - b.cost || a.units.join(',').localeCompare(b.units.join(','));
  }

  function solve(highs, db, T, opts, progress) {
    const smeech = opts.mode === 'smeech';
    const locked = opts.reqIdx;
    const allowed = c => !smeech || (db.champions[c].key !== 'DA_Smeech19'
      && !(opts.excludeFive && T.cost[c] === 5));
    if (locked.some(c => !allowed(c))) {
      return { error: '已锁定史密奇或被排除的 5 费卡。请调整锁定手牌或费用筛选。' };
    }
    if (locked.reduce((sum, c) => sum + T.slots[c], 0) > opts.size) {
      return { error: '已锁定手牌超过人口上限。' };
    }

    const pool = [...new Set([...locked, ...opts.poolIdx.filter(allowed)])];
    const rows = [], cuts = [];
    const plus = terms => terms.join(' + ');
    const constraints = [];
    if (!pool.length) return { rows, infeasible: true };
    constraints.push(plus(pool.map(c => 'x' + c)) + ' >= 1');
    constraints.push(plus(pool.map(c => T.slots[c] + ' x' + c)) + ' <= ' + opts.size);
    for (const c of locked) constraints.push('x' + c + ' = 1');
    const groups = new Map();
    for (const c of pool) {
      const group = T.group[c];
      if (!group) continue;
      if (!groups.has(group)) groups.set(group, []);
      groups.get(group).push('x' + c);
    }
    for (const members of groups.values()) constraints.push(plus(members) + ' <= 1');

    const byTrait = T.traitKeys.map(() => []);
    for (const c of pool) {
      for (const [t, points] of BoardScore.pointsForChampion(T, c, opts.stars)) {
        byTrait[t].push(points + ' x' + c);
      }
    }
    const { emblemCounts } = BoardScore.rosterCounts(T, [], opts.emblems);
    const indicators = [];
    for (let t = 0; t < byTrait.length; t++) {
      const minUnits = T.bps[t][0];
      if (!(minUnits >= 2) || (!byTrait[t].length && !emblemCounts[t])) continue;
      const indicator = 'y' + t;
      indicators.push(indicator);
      // An indicator may be 1 only if the board reaches the first tier.
      constraints.push(minUnits + ' ' + indicator + byTrait[t].map(term => ' - ' + term).join('')
        + ' <= ' + emblemCounts[t]);
    }
    if (smeech) {
      if (indicators.length < 9) return { rows, infeasible: true };
      constraints.push(plus(indicators) + ' >= 9');
    } else {
      const t = T.traitIndex.get('Jazz');
      const needed = opts.jazzTier - emblemCounts[t];
      if (needed > 0 && !byTrait[t].length) return { rows, infeasible: true };
      if (needed > 0) constraints.push(plus(byTrait[t]) + ' >= ' + needed);
    }
    // One additional active trait outweighs the entire cost of any legal board.
    const weight = opts.size * Math.max(...pool.map(c => T.cost[c])) + 1;
    const objective = plus(pool.map(c => T.cost[c] + ' x' + c))
      + (smeech ? '' : indicators.map(v => ' - ' + weight + ' ' + v).join(''));
    const variables = [...pool.map(c => 'x' + c), ...indicators].join(' ');
    const deadline = performance.now() + 12000;
    let proved = false;
    for (let i = 0; i < 5; i++) {
      const remaining = (deadline - performance.now()) / 1000;
      if (remaining < 0.1) break;
      const lp = ['Minimize', ' obj: ' + objective, 'Subject To',
        ...[...constraints, ...cuts].map((line, n) => ' c' + n + ': ' + line),
        'Binary', ' ' + variables, 'End'].join('\n');
      const solution = highs.solve(lp, { output_flag: false, mip_rel_gap: 0,
        time_limit: Math.min(i === 0 ? 6 : 2, remaining) });
      if (solution.Status === 'Infeasible') return { rows, proved, infeasible: !rows.length };
      const units = LpModel.rosterOf(solution);
      // Time-limited solves sometimes have no integer incumbent. Validate every
      // candidate against the actual board before displaying it.
      const row = BoardScore.scoreRoster(db, T, units, opts.emblems, [], opts.stars);
      const nonUnique = row.active.filter(([t]) => T.bps[t][0] >= 2).length;
      const chosen = new Set(units);
      const forms = units.map(c => T.group[c]).filter(Boolean);
      if (!units.length || !locked.every(c => chosen.has(c)) || row.slots > opts.size
          || new Set(forms).size !== forms.length
          || (smeech ? nonUnique < 9 : !row.active.some(([t, count]) =>
            T.traitKeys[t] === 'Jazz' && count >= opts.jazzTier))) break;
      rows.push({ units, active: row.active, nonUnique, total: row.active.length,
        cost: units.reduce((sum, c) => sum + T.cost[c], 0), slots: row.slots });
      rows.sort(rank(opts.mode));
      if (i === 0) proved = solution.Status === 'Optimal';
      progress?.({ rows: [...rows], proved });
      // A smaller board and any of its supersets are distinct legal answers.
      cuts.push(plus(units.map(c => 'x' + c))
        + pool.filter(c => !chosen.has(c)).map(c => ' - x' + c).join('')
        + ' <= ' + (units.length - 1));
    }
    return { rows, proved };
  }
  return { solve, rank };
});
