let recommendationWorker = null;

function initializeRecommendations() {
  for (let size = 2; size <= MAX_SIZE; size++) $('recSize').add(new Option(size, size));
  $('recSize').addEventListener('change', () => {
    $('size').value = $('recSize').value;
    $('size').dispatchEvent(new Event('input'));
  });
  for (const button of $('recPanel').querySelectorAll('[data-mode]')) {
    button.addEventListener('click', () => {
      stopWorkers(true);
      stopMainSolver();
      closeUpgrade();
      recommendationMode = button.dataset.mode;
      refreshRecommendations();
      buildPool();
      run(true);
    });
  }
  for (const id of ['excludeFive', 'jazzTier']) $(id).addEventListener('change', () => run(true));
  $('collabSearch').addEventListener('input', filterCollabChoices);
  $('collabChoices').addEventListener('change', event => {
    const input = event.target;
    if (!input.matches('input[type=checkbox]')) return;
    const group = Collab.validGroup(BASE_DB.collabGroups, activeCollabGroup);
    const keys = new Set(group?.champions || customCollab);
    if (input.checked) keys.add(input.value);
    else keys.delete(input.value);
    chooseCollabGroup(null, [...keys], false);
  });
}

function filterCollabChoices() {
  const query = $('collabSearch').value.trim().toLowerCase();
  for (const label of $('collabChoices').children) label.hidden = !label.dataset.search.includes(query);
}

function refreshRecommendations() {
  const enabled = ACTIVE_SET === '19';
  $('recPanel').hidden = !enabled;
  document.body.classList.toggle('recommending', Boolean(enabled && recommendationMode));
  if (!enabled) return;
  $('recSize').value = $('size').value;
  $('smeechSettings').hidden = recommendationMode !== 'smeech';
  $('jazzSettings').hidden = recommendationMode !== 'jazz';
  $('recOutput').hidden = !recommendationMode;
  for (const button of $('recPanel').querySelectorAll('[data-mode]')) {
    button.setAttribute('aria-pressed', String(button.dataset.mode === recommendationMode));
  }
  const group = Collab.validGroup(BASE_DB.collabGroups, activeCollabGroup);
  const selected = new Set(group?.champions || customCollab);
  const choices = $('collabChoices');
  if (!choices.children.length) {
    for (const c of BASE_DB.champions) {
      const label = document.createElement('label');
      const checkbox = document.createElement('input');
      checkbox.type = 'checkbox';
      checkbox.value = c.key;
      const zh = localizedNames?.champions[c.key] || c.name;
      const duplicateName = BASE_DB.champions.some(other => other.key !== c.key && other.name === c.name);
      const form = duplicateName ? ' · ' + (localizedNames?.traits[c.traits.at(-1)] || c.traits.at(-1)) : '';
      label.dataset.search = (zh + ' ' + c.name + form).toLowerCase();
      label.title = c.name + form + ' · ' + c.cost + ' 费';
      label.append(checkbox, zh + form);
      choices.append(label);
    }
  }
  for (const input of choices.querySelectorAll('input')) input.checked = selected.has(input.value);
  $('collabSummary').textContent = selected.size ? '已选 ' + selected.size + ' 人' : '选择英雄';
}

function cancelRecommendation() {
  recommendationWorker?.terminate();
  recommendationWorker = null;
  if (recommendationMode) {
    $('recRows').replaceChildren();
    $('recStatus').textContent = '正在求解…';
  }
}

function activationLabels(active, tables) {
  const nonUnique = active.filter(([t]) => tables.bps[t][0] >= 2).length;
  return '<span class="active">非唯一激活羁绊数 <b>' + nonUnique + '</b></span>'
    + '<span>总激活羁绊数 <b>' + active.length + '</b></span>';
}

function recommendationCard(row) {
  const traits = row.active.map(([t, points, tier]) => {
    const key = BOARD_TABLES.traitKeys[t], trait = DB.traits[key];
    const name = localizedNames?.traits[key] || trait.name;
    const bp = BOARD_TABLES.bps[t];
    const label = name + ' ' + traitCountLabel(trait, points);
    return '<span class="tb ' + styleAt(trait, points) + (bp[0] === 1 ? ' uq' : '') +
      '" title="' + escapeHtml(trait.name) + ' · ' + (bp[0] === 1 ? '唯一' : '非唯一') +
      ' · 达到 ' + bp[tier] + ' 档">' + escapeHtml(label) + '</span>';
  }).join('');
  const units = row.units.map(i => {
    const c = DB.champions[i];
    return '<span class="rec-unit c' + c.cost + '" title="' + escapeHtml(c.name) + ' · ' + c.cost +
      ' 费"><img loading="lazy" alt="" src="' + c.icon + '">' +
      escapeHtml(localizedNames?.champions[c.key] || c.name) + '</span>';
  }).join('');
  return '<article class="comp rec-card"><div class="rec-heading"><strong>' + row.cost +
    ' 金币</strong><div class="score">' + activationLabels(row.active, BOARD_TABLES) +
    '<span>' + row.slots + ' 人口</span></div></div><div class="rec-units">' + units +
    '</div><div class="tline">' + traits + '</div></article>';
}

function dispatchRecommendation(generation, options) {
  let worker;
  try {
    worker = new Worker('solver-worker.js?v=s19-recommend-1');
  } catch (error) {
    $('recStatus').textContent = '无法启动求解器：' + error.message;
    return;
  }
  recommendationWorker = worker;
  const opts = { ...options, mode: recommendationMode, excludeFive: $('excludeFive').checked,
    jazzTier: Number($('jazzTier').value) };
  function finish() {
    worker.terminate();
    if (worker === recommendationWorker) recommendationWorker = null;
  }
  worker.onerror = event => {
    if (generation === searchGeneration) $('recStatus').textContent = '求解失败：' + event.message;
    finish();
  };
  worker.onmessage = ({ data }) => {
    if (generation !== searchGeneration) return;
    if (data.type === 'ready') {
      worker.postMessage({ type: 'search', id: generation, opts });
      return;
    }
    if (data.type !== 'solver' && data.type !== 'init-error') return;
    const rows = data.rows || [];
    $('recRows').innerHTML = rows.map(recommendationCard).join('');
    if (data.error) $('recStatus').textContent = data.error;
    else if (data.infeasible) $('recStatus').textContent = '当前条件无解，可调整人口、手牌或费用筛选。';
    else if (!rows.length) $('recStatus').textContent = '在搜索时限内未找到方案，可以锁定更多手牌后重算。';
    else $('recStatus').textContent = rows.length + ' 个方案 · ' +
      (data.proved ? '已验证首选最优' : '当前找到的推荐') + (data.partial ? ' · 正在查找备选…' : '');
    if (!data.partial) finish();
  };
  worker.postMessage({ type: 'init', db: DB });
}
