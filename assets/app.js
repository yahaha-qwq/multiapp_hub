'use strict';

/* ---------- 常量 ---------- */
const STATUS_ORDER = ['提审中', '已拒审', '已过审', '已撤回', '下架/终止'];
const STAGE_ORDER = ['待开发', '开发中', '测试中'];
const STAGE_TONE = { '待开发': 'orange', '开发中': 'orange', '测试中': 'orange', '提审中': 'blue', '已结束': 'gray' };
const STATUS_CLASS = { '提审中': 'blue', '已拒审': 'red', '已过审': 'green', '已撤回': 'purple', '下架/终止': 'gray', '其他': 'gray' };
const TABS = [
  { id: 'version', label: '分版本状态' },
  { id: 'terminated', label: 'Meego 终止需求池' },
  { id: 'board', label: '数据看板' },
  { id: 'coverage', label: '数据覆盖核对' },
];
const REPO_URL = 'https://github.com/yahaha-qwq/multiapp_hub';

let DATA = null;

const state = { platform: 'iOS', tab: 'version', status: 'all', version: 'all', q: '', shelfOnly: false };

/* ---------- 工具 ---------- */
const $ = (id) => document.getElementById(id);
const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const countBy = (arr, fn) => arr.filter(fn).length;

const fmtPct = (n, total) => total ? Math.round((n / total) * 1000) / 10 + '%' : '0%';
const trimNum = (n) => String(Number(n.toFixed(1)));
// 时长展示：X 天 X 小时（总 X 小时）
const fmtDur = (h) => {
  const d = Math.floor(h / 24);
  const rem = h - d * 24;
  return `${d} 天 ${trimNum(rem)} 小时（总 ${trimNum(h)} 小时）`;
};
// 版本号展示归一：1.0.0 → 1.0、1.1.0 → 1.1；保留两位（1.0 不变）
function normVer(v) {
  if (!v) return '';
  const parts = String(v).split('.').map(Number);
  if (!parts.length || parts.some((x) => Number.isNaN(x))) return '';
  while (parts.length > 2 && parts[parts.length - 1] === 0) parts.pop();
  return parts.join('.');
}
function verCmp(a, b) {
  if (a === '版本未标注') return 1;
  if (b === '版本未标注') return -1;
  const pa = a.split('.').map(Number), pb = b.split('.').map(Number);
  for (let i = 0; i < Math.max(pa.length, pb.length); i += 1) {
    const d = (pa[i] || 0) - (pb[i] || 0);
    if (d) return d;
  }
  return 0;
}

// 时长统计（reviewHours = 提审→过审；reviewAgeHours = 已提审时长，均由 build_data.py 计算）
function durationStats(pkgs, hoursKey, exactKey) {
  const valid = pkgs.filter((p) => typeof p[hoursKey] === 'number');
  const exactN = countBy(valid, (p) => p[exactKey]);
  if (!valid.length) return { n: 0, exactN: 0, total: pkgs.length };
  const arr = valid.map((p) => p[hoursKey]).sort((a, b) => a - b);
  const avg = arr.reduce((a, b) => a + b, 0) / arr.length;
  const mid = arr.length % 2 ? arr[(arr.length - 1) / 2] : (arr[arr.length / 2 - 1] + arr[arr.length / 2]) / 2;
  const buckets = { '≤24h': 0, '24–72h': 0, '72–168h': 0, '>168h': 0 };
  arr.forEach((h) => {
    if (h <= 24) buckets['≤24h'] += 1;
    else if (h <= 72) buckets['24–72h'] += 1;
    else if (h <= 168) buckets['72–168h'] += 1;
    else buckets['>168h'] += 1;
  });
  const byH = valid.slice().sort((a, b) => a[hoursKey] - b[hoursKey]);
  return {
    n: arr.length, exactN, total: pkgs.length, avg, median: mid,
    min: arr[0], max: arr[arr.length - 1],
    minName: byH[0].name, maxName: byH[byH.length - 1].name, buckets,
  };
}

function statsHtml(st, kind) {
  if (!st.n) return '';
  const isPass = kind === 'pass';
  const exactLabel = isPass ? `两端精确到分 ${st.exactN} 个` : `提审时间精确到分 ${st.exactN} 个`;
  const unitLabel = isPass ? '单包提审→过审' : '单包已提审时长';
  const note = isPass
    ? '按当前在架版本匹配提审/过审时间；带 <b>≈</b> 的为提审或过审日期只到天（按当日 00:00 估算）；时间缺失的包不计入样本。'
    : `按当前提审版本匹配提审时间，算到数据生成时间（${esc(DATA.meta.generatedAt)}）；带 <b>≈</b> 的为提审日期只到天（按当日 00:00 估算）；提审时间缺失的包不计入样本。`;
  const b = Object.entries(st.buckets).map(([k, v]) => `${k}：${v}`).join(' · ');
  return `<div class="rv-stats">
    <div class="rv-grid">
      <div class="rv-cell"><div class="sl">样本（可算时长）</div><div class="sn">${st.n}<span class="rv-of"> / ${st.total}</span></div><div class="ss">${exactLabel}</div></div>
      <div class="rv-cell"><div class="sl">平均</div><div class="sn">${fmtDur(st.avg)}</div><div class="ss">中位 ${fmtDur(st.median)}</div></div>
      <div class="rv-cell"><div class="sl">最短</div><div class="sn">${fmtDur(st.min)}</div><div class="ss">${unitLabel} · 包：<b>${esc(st.minName)}</b></div></div>
      <div class="rv-cell"><div class="sl">最长</div><div class="sn">${fmtDur(st.max)}</div><div class="ss">${unitLabel} · 包：<b>${esc(st.maxName)}</b></div></div>
    </div>
    <div class="rv-buckets">分布：${esc(b)}</div>
    <div class="rv-note">${note}</div>
  </div>`;
}

// 按当前在架版本分组，汇总已过审包的提审→过审时长
function versionDurGroups(passItems) {
  const map = new Map();
  passItems.forEach((p) => {
    const v = normVer(p.inShelf || p.inReview) || '版本未标注';
    if (!map.has(v)) map.set(v, []);
    map.get(v).push(p);
  });
  return Array.from(map.keys()).sort(verCmp).map((v) => {
    const items = map.get(v);
    return { version: v, items, st: durationStats(items, 'reviewHours', 'reviewHoursExact') };
  });
}

function versionDurTable(passItems) {
  const rows = versionDurGroups(passItems);
  const body = rows.map(({ version, st }) => {
    if (!st.n) {
      return `<tr><td class="c-ver"><strong>${esc(version)}</strong></td><td class="c-ver">0 / ${st.total}</td>` +
        '<td class="c-note">—</td><td class="c-note">—</td><td class="c-note">—</td><td class="c-note">—</td></tr>';
    }
    return `<tr>
      <td class="c-ver"><strong>${esc(version)}</strong></td>
      <td class="c-ver">${st.n} / ${st.total}</td>
      <td class="c-dur">${fmtDur(st.avg)}</td>
      <td class="c-dur">${fmtDur(st.median)}</td>
      <td class="c-dur"><div>${fmtDur(st.min)}</div><div class="vd-name">最短 · ${esc(st.minName)}</div></td>
      <td class="c-dur"><div>${fmtDur(st.max)}</div><div class="vd-name">最长 · ${esc(st.maxName)}</div></td>
    </tr>`;
  }).join('');
  return `<div class="sec vd-sec">
    <div class="sec-head"><span class="sec-title">按在架版本汇总</span>
      <span class="sec-sub">已过审包的提审→过审时长 · ${rows.length} 个版本（1.0.0 归入 1.0）</span></div>
    <div class="table-wrap"><table class="pkg vd-table">
      <thead><tr><th>版本</th><th>样本</th><th>平均</th><th>中位</th><th>最短（包名）</th><th>最长（包名）</th></tr></thead>
      <tbody>${body}</tbody></table></div>
  </div>`;
}

function allPkgs() { return DATA.packages.concat(DATA.meegoAhead || []); }
function inPlatform(p) { return state.platform === 'all' || p.platform === state.platform; }
function scopeAll() { return allPkgs().filter(inPlatform); }
function scopeSheet() { return DATA.packages.filter(inPlatform); }
function scopeAhead() { return (DATA.meegoAhead || []).filter(inPlatform); }
function platLabel() {
  return state.platform === 'all' ? '全部平台' : state.platform;
}
function platShort() {
  return state.platform === 'all' ? '全部' : state.platform;
}

/* ---------- 统计 ---------- */
function computeStats() {
  const all = scopeAll();
  const sheet = scopeSheet();
  const ahead = scopeAhead();
  const g = (grp) => countBy(sheet, (p) => p.statusGroup === grp);
  const st = (stage) => countBy(all, (p) => p.currentStage === stage);
  const shelf = sheet.filter((p) => p.hasInShelf);
  const nextMissing = countBy(sheet, (p) => p.nextVersionMissing);
  const s = (group, withShelf) => countBy(sheet, (p) => p.statusGroup === group && p.hasInShelf === withShelf);

  return {
    total: sheet.length,
    ahead: ahead.length,
    pass: g('已过审'),
    passInShelf: s('已过审', true),
    review: g('提审中'),
    reject: g('已拒审'),
    rejectWithShelf: s('已拒审', true),
    shelf: shelf.length,
    shelfPass: s('已过审', true),
    shelfReview: s('提审中', true),
    shelfReject: s('已拒审', true),
    shelfWithdrawn: s('已撤回', true),
    down: g('下架/终止'),
    withdrawn: g('已撤回'),
    stageTodo: st('待开发'),
    stageDoing: st('开发中'),
    stageTesting: st('测试中'),
    nextMissing,
  };
}

/* ---------- 筛选 ---------- */
function matches(p) {
  if (!inPlatform(p)) return false;
  if (state.shelfOnly && !p.hasInShelf) return false;
  if (state.status !== 'all') {
    if (STAGE_ORDER.includes(state.status)) {
      if (p.currentStage !== state.status) return false;
    } else if (p.statusGroup !== state.status) {
      return false;
    }
  }
  if (state.version !== 'all' && p.versionFamily !== state.version) return false;
  if (state.q) {
    const q = state.q.trim().toLowerCase();
    if (q && !(p.name || '').toLowerCase().includes(q)) return false;
  }
  return true;
}

function resetFilters() {
  state.status = 'all';
  state.version = 'all';
  state.q = '';
  state.shelfOnly = false;
  const input = $('search');
  if (input) input.value = '';
}

/* ---------- 卡片弹窗 ---------- */
function openCardModal(key) {
  if (!DATA) return;
  const defs = cardDefs(computeStats());
  const d = defs.find((x) => x.key === key);
  if (!d) return;
  $('modalTitle').textContent = `${d.title} · ${d.num}`;
  $('modalMeta').textContent = d.sub || '';
  const items = d.items || [];
  let body = '';
  if (d.key === 'pass') {
    body = statsHtml(durationStats(items, 'reviewHours', 'reviewHoursExact'), 'pass') +
      modalTable(items, d.extraCol, state.platform === 'all');
  } else if (d.key === 'review') {
    body = statsHtml(durationStats(items, 'reviewAgeHours', 'reviewAgeExact'), 'review') +
      modalTable(items, d.extraCol, state.platform === 'all');
  } else if (d.key === 'verDur') {
    body = statsHtml(durationStats(items, 'reviewHours', 'reviewHoursExact'), 'pass') +
      versionDurTable(items);
  } else {
    body = modalTable(items, d.extraCol, state.platform === 'all');
  }
  $('modalBody').innerHTML = items.length ? body : '<div class="empty">当前范围内没有符合条件的包</div>';
  lastFocus = document.activeElement;
  $('modal').classList.remove('hidden');
  document.body.classList.add('modal-open');
  $('modalClose').focus();
}
let lastFocus = null;
function closeModal() {
  $('modal').classList.add('hidden');
  document.body.classList.remove('modal-open');
  if (lastFocus && lastFocus.focus) lastFocus.focus();
}

/* ---------- 头部 ---------- */
function renderHead() {
  const m = DATA.meta;
  const c = computeStats();
  $('chipSheet').textContent = `状态表 rev ${m.sheetRevision}`;
  $('chipMeego').textContent = `Meego 工作项 ${m.meegoTotal} · 终止池 ${m.meegoTerminated}`;
  $('chipGen').textContent = `生成 ${m.generatedAt}`;

  const counts = { iOS: 0, Android: 0, all: DATA.packages.length };
  DATA.packages.forEach((p) => { if (counts[p.platform] !== undefined) counts[p.platform] += 1; });
  const seg = $('platformSeg');
  seg.innerHTML = '';
  [['iOS', 'iOS'], ['Android', 'Android'], ['all', '全部']].forEach(([key, label]) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = state.platform === key ? 'active' : '';
    b.innerHTML = `${esc(label)}<span class="seg-n">${counts[key]}</span>`;
    b.addEventListener('click', () => {
      if (state.platform === key) return;
      state.platform = key;
      resetFilters();
      render();
    });
    seg.appendChild(b);
  });
  $('scopeText').textContent = `当前范围：${platShort()} · ${c.total + c.ahead} 个包`;
}

/* ---------- 统计卡片 ---------- */
function cardDefs(s) {
  const all = scopeAll();
  const sheet = scopeSheet();
  const ahead = scopeAhead();
  const byStatus = (g) => sheet.filter((p) => p.statusGroup === g);
  const byStage = (g) => all.filter((p) => p.currentStage === g);
  const passItems = byStatus('已过审');
  const rv = durationStats(passItems, 'reviewHours', 'reviewHoursExact');
  const passSub = `在架 ${s.passInShelf}` + (rv.n ? ` · 提审→过审 均 ${fmtDur(rv.avg)} · ${rv.n}/${passItems.length} 可算` : '');
  const reviewItems = byStatus('提审中').concat(ahead);
  const ra = durationStats(reviewItems, 'reviewAgeHours', 'reviewAgeExact');
  const reviewSub = `台账 ${s.review} · Meego 先行 ${s.ahead}` +
    (ra.n ? ` · 已提审均 ${fmtDur(ra.avg)} · ${ra.n}/${reviewItems.length} 可算` : '（状态表未登记）');
  const verRows = versionDurGroups(passItems);
  const verActive = verRows.filter((r) => r.st.n).length;
  return [
    {
      key: 'total', title: '总包量', num: s.total, tone: 'dark',
      sub: `${platLabel()} 包${s.ahead ? ` · Meego 先行 ${s.ahead}` : ''}`,
      items: sheet,
    },
    {
      key: 'pass', title: '过审包', num: s.pass, tone: 'green', sub: passSub, items: passItems,
      extraCol: {
        label: '提审→过审',
        render: (p) => typeof p.reviewHours === 'number'
          ? (p.reviewHoursExact ? '' : '≈') + fmtDur(p.reviewHours) : '—',
      },
    },
    {
      key: 'review', title: '提审包', num: s.review, tone: 'blue', sub: reviewSub, items: reviewItems,
      extraCol: {
        label: '已提审时长',
        render: (p) => typeof p.reviewAgeHours === 'number'
          ? (p.reviewAgeExact ? '' : '≈') + fmtDur(p.reviewAgeHours) : '—',
      },
    },
    {
      key: 'verDur', title: '提审时长·版本汇总', num: rv.n, tone: 'green', items: passItems,
      sub: rv.n ? `按在架版本 ${verActive} 组 · 均 ${fmtDur(rv.avg)}` : '暂无可算样本（提审时间缺失）',
    },
    {
      key: 'reject', title: '拒审包', num: s.reject, tone: 'red',
      sub: `含旧版在架·新版被拒 ${s.rejectWithShelf}`,
      items: byStatus('已拒审'),
    },
    {
      key: 'shelf', title: '有在架版本', num: s.shelf, tone: 'dark',
      sub: `过审 ${s.shelfPass} · 提审中 ${s.shelfReview} · 拒审 ${s.shelfReject}${s.shelfWithdrawn ? ` · 撤回 ${s.shelfWithdrawn}` : ''}`,
      items: sheet.filter((p) => p.hasInShelf),
    },
    { key: 'down', title: '下架包', num: s.down, tone: 'gray', sub: '账号终止 / 暂停', items: byStatus('下架/终止') },
    { key: 'todo', title: '待开发', num: s.stageTodo, tone: 'orange', sub: '在研版本尚未动工（含 1.2 待开始）', items: byStage('待开发') },
    { key: 'doing', title: '开发中', num: s.stageDoing, tone: 'orange', sub: 'Meego 阶段为开发中 / 已启动', items: byStage('开发中') },
    { key: 'testing', title: '测试中', num: s.stageTesting, tone: 'orange', sub: 'Meego 阶段为测试中', items: byStage('测试中') },
    {
      key: 'next', title: '待建新版本', num: s.nextMissing, tone: 'purple',
      sub: '已过审，在架版本 +1 在 Meego 无建项',
      items: sheet.filter((p) => p.nextVersionMissing),
    },
  ];
}

function modalTable(items, extraCol, showPlat) {
  const head = `<tr><th>包名</th><th>当前版本</th><th>当前状态</th>${extraCol ? `<th>${esc(extraCol.label)}</th>` : ''}<th>Meego 建项</th><th>备注</th></tr>`;
  const body = items.map((p) => `<tr>
      <td class="c-name">${nameCell(p, showPlat)}</td>
      <td class="c-ver">${esc(p.currentVersion || '—')}</td>
      <td>${statusPill(p)}</td>
      ${extraCol ? `<td class="c-note">${noteCell(extraCol.render(p))}</td>` : ''}
      <td class="c-meego">${meegoCell(p)}</td>
      <td class="c-note">${noteCell(p.note)}</td>
    </tr>`).join('');
  return `<div class="table-wrap"><table class="pkg"><thead>${head}</thead><tbody>${body}</tbody></table></div>`;
}

function renderCards() {
  const s = computeStats();
  const defs = cardDefs(s);
  const wrap = $('cards');
  wrap.innerHTML = '';
  defs.forEach((d) => {
    const el = document.createElement('div');
    el.className = `card tone-${d.tone}`;
    el.dataset.card = d.key;
    el.innerHTML = `
      <div class="ctop"><span>${esc(d.title)}</span><button type="button" class="more">查看 ›</button></div>
      <div class="num">${esc(d.num)}</div>
      <div class="csub">${esc(d.sub)}</div>`;
    el.addEventListener('click', () => openCardModal(d.key));
    wrap.appendChild(el);
  });
}

/* ---------- Tabs ---------- */
function renderTabs() {
  const nav = $('tabs');
  nav.innerHTML = '';
  TABS.forEach((t) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'tab' + (state.tab === t.id ? ' active' : '');
    b.dataset.tab = t.id;
    b.textContent = t.label;
    b.addEventListener('click', () => { state.tab = t.id; render(); });
    nav.appendChild(b);
  });
}

/* ---------- 表格通用 ---------- */
function statusPill(p) {
  const cls = STATUS_CLASS[p.statusGroup] || 'gray';
  return `<span class="pill pill-${cls}">${esc(p.statusGroup)}</span>`;
}
function meegoCell(p) {
  if (!p.meego || !p.meego.length) return '<span class="muted">—</span>';
  const parts = p.meego.map((m) => `${m.version ? esc(m.version) + ' ' : ''}${esc(m.stage)}`);
  const title = p.meego.map((m) => `${m.name} | ${m.status} | ${m.updated}${m.ops ? ' | ' + m.ops : ''}`).join('\n');
  return `<span title="${esc(title)}">${parts.join(' / ')}</span>`;
}
function nameCell(p, showPlatform) {
  return `<strong>${esc(p.name)}</strong>` +
    (p.meegoAhead ? '<span class="badge-ahead">Meego 先行</span>' : '') +
    (showPlatform ? `<span class="plat-tag">${esc(p.platform)}</span>` : '');
}
function noteCell(text) {
  const t = text || '';
  return `<span class="clamp" title="${esc(t)}">${esc(t)}</span>`;
}
function pkgTable(rows, opts) {
  opts = opts || {};
  const showPlat = state.platform === 'all';
  const verLabel = opts.verLabel || '当前版本';
  const head = `<tr><th>包名</th><th>${esc(verLabel)}</th><th>当前状态</th><th>Meego 建项</th><th>备注</th></tr>`;
  const body = rows.map((p) => `
    <tr>
      <td class="c-name">${nameCell(p, showPlat)}</td>
      <td class="c-ver">${esc(p.currentVersion || '—')}</td>
      <td>${opts.pill || statusPill(p)}</td>
      <td class="c-meego">${meegoCell(p)}</td>
      <td class="c-note">${noteCell(p.note)}</td>
    </tr>`).join('');
  return `<div class="table-wrap"><table class="pkg">${'<thead>' + head + '</thead>'}<tbody>${body}</tbody></table></div>`;
}

/* ---------- Tab 1：分版本状态 ---------- */
function versionKey(name) {
  const m = /^(\d+)\.(\d+)/.exec(name || '');
  return m ? [Number(m[1]), Number(m[2])] : [9999, 9999];
}

function renderVersion() {
  const all = scopeAll();
  const sheet = scopeSheet();
  const ahead = scopeAhead();

  // 当前状态 chips
  const stCounts = {};
  STATUS_ORDER.forEach((g) => { stCounts[g] = countBy(sheet, (p) => p.statusGroup === g); });
  const aheadByStatus = {};
  ahead.forEach((p) => { aheadByStatus[p.statusGroup] = (aheadByStatus[p.statusGroup] || 0) + 1; });
  const stageCounts = {};
  STAGE_ORDER.forEach((g) => { stageCounts[g] = countBy(all, (p) => p.currentStage === g); });

  const chip = (value, label, count, badge) => {
    const active = state.status === value ? ' active' : '';
    const badgeHtml = badge ? `<span class="badge">+${badge}</span>` : '';
    const n = count === null ? '' : `<span class="fchip-n">${count}</span>`;
    return `<button type="button" class="fchip${active}" data-filter="status" data-value="${esc(value)}">${esc(label)}${n}${badgeHtml}</button>`;
  };

  let statusHtml = chip('all', '全部', sheet.length, ahead.length || 0);
  STATUS_ORDER.forEach((g) => {
    if (stCounts[g] || g === '下架/终止') {
      statusHtml += chip(g, g === '下架/终止' ? '已下架/终止' : g, stCounts[g], aheadByStatus[g] || 0);
    }
  });
  STAGE_ORDER.forEach((g) => { statusHtml += chip(g, g, stageCounts[g], 0); });
  $('statusChips').innerHTML = statusHtml;

  // 需求版本 chips
  const famAll = {};
  all.forEach((p) => { famAll[p.versionFamily] = (famAll[p.versionFamily] || 0) + 1; });
  const famAhead = {};
  ahead.forEach((p) => { famAhead[p.versionFamily] = (famAhead[p.versionFamily] || 0) + 1; });
  const fams = Object.keys(famAll).sort((a, b) => {
    const ka = versionKey(a), kb = versionKey(b);
    return ka[0] - kb[0] || ka[1] - kb[1];
  });
  let versionHtml = chip('all', '全部', all.length, 0);
  fams.forEach((f) => { versionHtml += chip(f, f, famAll[f], famAhead[f] || 0); });
  // 版本 chips 用 value 前缀区分，避免与状态值冲突（数值版本不会重名，'版本未标注' 也不会）
  $('versionChips').innerHTML = versionHtml;

  // 绑定 chips
  document.querySelectorAll('#statusChips .fchip').forEach((b) => {
    b.addEventListener('click', () => { state.status = b.dataset.value; state.shelfOnly = false; render(); });
  });
  document.querySelectorAll('#versionChips .fchip').forEach((b) => {
    b.addEventListener('click', () => { state.version = b.dataset.value; render(); });
  });

  // 搜索框 & 计数
  const input = $('search');
  if (input.value !== state.q) input.value = state.q;
  if (!input._bound) {
    input._bound = true;
    input.addEventListener('input', () => { state.q = input.value; renderVersion(); });
  }
  const list = all.filter(matches);
  const aheadInList = countBy(list, (p) => p.meegoAhead);
  $('countText').innerHTML = `共 ${list.length} 个包 · Meego 先行 ${aheadInList} 个（不计入上方统计）` +
    (state.shelfOnly ? ' <button type="button" class="shelf-tag" id="clearShelf">在架版本筛选 ✕</button>' : '');
  const clearBtn = $('clearShelf');
  if (clearBtn) clearBtn.addEventListener('click', () => { state.shelfOnly = false; render(); });

  // 分组
  if (!list.length) {
    $('groups').innerHTML = '<div class="empty">没有符合条件的包 · 试试切换筛选或清空搜索</div>';
    return;
  }
  const groups = new Map();
  list.forEach((p) => {
    const k = p.versionFamily || '版本未标注';
    if (!groups.has(k)) groups.set(k, []);
    groups.get(k).push(p);
  });
  const keys = Array.from(groups.keys()).sort((a, b) => {
    const ka = versionKey(a), kb = versionKey(b);
    return ka[0] - kb[0] || ka[1] - kb[1];
  });
  let html = '';
  keys.forEach((k) => {
    const items = groups.get(k).slice().sort((a, b) => {
      if (a.meegoAhead !== b.meegoAhead) return a.meegoAhead ? 1 : -1;
      if (a.meegoAhead) return (a.name || '').localeCompare(b.name || '');
      return (a.row || 0) - (b.row || 0);
    });
    const gSheet = countBy(items, (p) => !p.meegoAhead);
    const gAhead = countBy(items, (p) => p.meegoAhead);
    html += `<div class="group-head">
      <span class="gtitle">版本 ${esc(k)}</span>
      <span class="gmeta">${gSheet} 个包${gAhead ? ` · Meego 先行 ${gAhead}` : ''}${gAhead && gSheet ? `（共 ${items.length} 行）` : ''}</span>
    </div>` + pkgTable(items);
  });
  $('groups').innerHTML = html;
}

/* ---------- Tab 2：Meego 终止需求池 ---------- */
function renderTerminated() {
  const rows = DATA.meegoTerminated || [];
  const body = rows.map((x) => `<tr>
      <td class="c-name">${esc(x.name)}</td>
      <td><span class="pill pill-${x.status === '已结束' ? 'gray' : 'orange'}">${esc(x.status)}</span></td>
      <td class="c-ver">${esc(x.updated || '—')}</td>
      <td>${esc(x.ops || '—')}</td>
      <td class="c-ver">${esc(x.id)}</td>
    </tr>`).join('');
  $('viewTerminated').innerHTML = `
    <div class="sec">
      <div class="sec-head"><span class="sec-title">Meego 终止需求池</span>
        <span class="sec-sub">${rows.length} 个工作项 · Meego 状态为「已结束 / 待评估」，按更新时间倒序；不计入状态表包统计</span></div>
      ${rows.length ? `<div class="table-wrap"><table class="pkg">
        <thead><tr><th>工作项</th><th>状态</th><th>更新时间</th><th>负责人</th><th>ID</th></tr></thead>
        <tbody>${body}</tbody></table></div>` : '<div class="empty">终止池为空</div>'}
    </div>`;
}

/* ---------- Tab 4：数据看板 ---------- */
function barRow(label, n, total, tone, countOnly) {
  return `<div class="bar-row">
    <span class="bar-label">${esc(label)}</span>
    <div class="bar-track"><div class="bar-fill ${tone || ''}" style="width:${total ? Math.max(1, Math.round(n / total * 100)) : 0}%"></div></div>
    <span class="bar-num"><b>${n}</b> 个${countOnly ? '' : ` · ${fmtPct(n, total)}`}</span>
  </div>`;
}

function renderBoard() {
  const all = scopeAll();
  const sheet = scopeSheet();
  const ahead = scopeAhead();
  const s = computeStats();

  // 状态分布（状态表）
  const stItems = STATUS_ORDER.map((g) => ({ label: g, n: countBy(sheet, (p) => p.statusGroup === g) }))
    .filter((x) => x.n > 0);
  const stTotal = sheet.length;

  // 版本分布（状态表 + Meego 先行）
  const fams = {};
  all.forEach((p) => { fams[p.versionFamily] = (fams[p.versionFamily] || 0) + 1; });
  const famKeys = Object.keys(fams).sort((a, b) => {
    const ka = versionKey(a), kb = versionKey(b);
    return ka[0] - kb[0] || ka[1] - kb[1];
  });
  const famColors = ['blue', 'green', 'orange', 'purple', 'red', 'gray'];

  // Meego 阶段分布
  const stageItems = [
    { label: '待开发', n: countBy(all, (p) => p.currentStage === '待开发'), tone: 'orange' },
    { label: '开发中', n: countBy(all, (p) => p.currentStage === '开发中'), tone: 'orange' },
    { label: '测试中', n: countBy(all, (p) => p.currentStage === '测试中'), tone: 'orange' },
    { label: '提审中', n: countBy(all, (p) => p.currentStage === '提审中'), tone: 'blue' },
    { label: '未建项', n: countBy(all, (p) => !p.currentStage), tone: 'gray' },
  ];

  // 在架构成
  const shelfItems = [
    { label: '过审在架', n: s.shelfPass, tone: 'green' },
    { label: '提审中·旧版在架', n: s.shelfReview, tone: 'blue' },
    { label: '拒审·旧版在架', n: s.shelfReject, tone: 'red' },
    { label: '已撤回·旧版在架', n: s.shelfWithdrawn, tone: 'purple' },
  ].filter((x) => x.n > 0);
  const shelfTotal = s.shelf;

  const topBy = (key) => {
    const m = {};
    sheet.forEach((p) => {
      const v = (p[key] || '').trim();
      if (!v) return;
      // 只取日期部分 YYYY-MM-DD
      const dm = /\d{4}-\d{2}-\d{2}/.exec(v);
      const k = dm ? dm[0] : v;
      m[k] = (m[k] || 0) + 1;
    });
    return Object.entries(m).sort((a, b) => (a[0] < b[0] ? 1 : -1)).slice(0, 7);
  };
  const recentUpdate = topBy('updated');
  const maxUpd = Math.max(1, ...recentUpdate.map((x) => x[1]));

  $('viewBoard').innerHTML = `
    <div class="sec">
      <div class="sec-head"><span class="sec-title">当前状态分布</span><span class="sec-sub">状态表 ${stTotal} 个包（不含 Meego 先行 ${ahead.length} 个）</span></div>
      ${stItems.map((x) => barRow(x.label, x.n, stTotal, STATUS_CLASS[x.label] || 'gray')).join('')}
    </div>
    <div class="sec">
      <div class="sec-head"><span class="sec-title">需求版本分布</span><span class="sec-sub">状态表 + Meego 先行，共 ${all.length} 个包</span></div>
      ${famKeys.map((k, i) => barRow(k, fams[k], all.length, famColors[i % famColors.length])).join('')}
    </div>
    <div class="sec">
      <div class="sec-head"><span class="sec-title">Meego 阶段分布</span><span class="sec-sub">按每个包最高版本的进行中工作项归类；未建项 = 无进行中 Meego 建项</span></div>
      ${stageItems.map((x) => barRow(x.label, x.n, all.length, x.tone)).join('')}
    </div>
    <div class="sec">
      <div class="sec-head"><span class="sec-title">有在架版本构成</span><span class="sec-sub">共 ${shelfTotal} 个包有在架版本</span></div>
      ${shelfTotal ? shelfItems.map((x) => barRow(x.label, x.n, shelfTotal, x.tone)).join('') : '<div class="empty">暂无在架版本</div>'}
    </div>
    <div class="sec">
      <div class="sec-head"><span class="sec-title">最近更新分布</span><span class="sec-sub">状态表「最近更新」字段日期 Top ${recentUpdate.length}</span></div>
      ${recentUpdate.map(([d, n]) => barRow(d, n, maxUpd, 'blue', true)).join('')}
    </div>`;
}

/* ---------- Tab 5：数据覆盖核对 ---------- */
function renderCoverage() {
  const m = DATA.meta;
  const sheet = DATA.packages;
  const iosN = countBy(sheet, (p) => p.platform === 'iOS');
  const andN = countBy(sheet, (p) => p.platform === 'Android');
  const unmatched = DATA.meegoUnmatched || [];
  const noMeego = DATA.packagesWithoutMeego || [];
  const ahead = DATA.meegoAhead || [];

  const sum = `
    <div class="sumgrid">
      <div class="sumcell"><div class="sl">状态表 revision</div><div class="sn">${esc(m.sheetRevision)}</div><div class="ss">${esc(m.sheetRows)} 行（含空行占位）</div></div>
      <div class="sumcell"><div class="sl">状态表包数</div><div class="sn">${sheet.length}</div><div class="ss">iOS ${iosN} · Android ${andN}</div></div>
      <div class="sumcell"><div class="sl">Meego 工作项</div><div class="sn">${esc(m.meegoTotal)}</div><div class="ss">已匹配 ${esc(m.matchedMeego)} · 未匹配 ${esc(m.unmatchedMeego)}</div></div>
      <div class="sumcell"><div class="sl">Meego 先行 / 终止池</div><div class="sn">${esc(m.meegoAhead)} / ${esc(m.meegoTerminated)}</div><div class="ss">先行 = 提审中但状态表未登记</div></div>
    </div>`;

  const unmatchedRows = unmatched.map((x) => `<tr>
      <td class="c-name">${esc(x.name)}</td>
      <td><span class="pill pill-gray">${esc(x.status || '—')}</span></td>
      <td class="c-ver">${esc(x.updated || '—')}</td>
      <td class="c-meego">${esc(x.base || '—')}</td>
      <td>${esc(x.ops || '—')}</td>
      <td class="c-ver">${esc(x.id)}</td>
    </tr>`).join('');

  const noMeegoRows = noMeego.map((x) => `<tr>
      <td><span class="plat-tag" style="margin-left:0">${esc(x.platform)}</span></td>
      <td class="c-name">${esc(x.name)}</td>
      <td class="c-ver">第 ${esc(x.row)} 行</td>
    </tr>`).join('');

  $('viewCoverage').innerHTML = `
    <div class="sec">
      <div class="sec-head"><span class="sec-title">数据覆盖概览</span><span class="sec-sub">生成时间 ${esc(m.generatedAt)}（Asia/Shanghai）</span></div>
      ${sum}
    </div>
    <div class="sec">
      <div class="sec-head"><span class="sec-title">匹配口径</span></div>
      <ul class="notes">
        <li>状态表主键：<span class="code">平台 + 包名</span>；一行一个包，来自《多包过审&amp;拒审状态表》的「状态总表」sheet（<span class="code">f44a30</span>）。</li>
        <li>Meego 建项匹配：取工作项名称去掉版本号（如 <span class="code">v1.1</span>、<span class="code">1.2.0</span>）后的首词，与状态表包名首词做小写匹配；少数别名（<span class="code">taste→tastetrace</span>、<span class="code">cloud→cloudpost</span>、<span class="code">ameber→amber</span>、<span class="code">sitin→sitin.ai</span>）除外。</li>
        <li>当前状态分组：按关键词语义归类为 提审中 / 已拒审 / 已过审 / 已撤回 / 下架·终止；Meego 阶段分组：待开发（含待评估/设计中/待开始）、开发中、测试中、提审中（含等待审核中/已提审/已过审）、已结束。</li>
        <li>需求版本：取「当前提审版本」的主版本号（major.minor），无提审版本则取在架版本；都没有标「版本未标注」。</li>
        <li>待建新版本：状态为「在架／已过审」，且 Meego 中没有在架版本 minor+1 的工作项。</li>
        <li>Meego 先行：Meego 工作项已到提审阶段，但状态表里还没登记该包（按匹配键归组）。</li>
        <li>提审→过审时长：已过审包取「当前在架版本」，按版本号匹配「提审时间」「过审时间」字段中的日期时间，差值换算为小时（精确到 0.1 小时）；版本号匹配不到时用无版本标注的条目；含「时间未注明」或缺失则不计算，以 <span class="code">≈</span> 标记日期只到天的估算值。</li>
        <li>已提审时长（提审中包）：取「当前提审版本」的提审时间，算到数据生成时间（meta.generatedAt）；同版本后续重提取最新重提时间；缺失/未注明不计算，日期级估算标 <span class="code">≈</span>。</li>
        <li>提审时长·版本汇总：按已过审包的当前在架版本（去除尾部 .0，如 1.0.0 归入 1.0）分组，统计提审→过审时长的样本数、平均、中位、最短、最长，并标记最短/最长对应的包；时长展示为「X 天 X 小时（总 X 小时）」。</li>
        <li>终止池：Meego 状态为「已结束 / 待评估」的工作项。</li>
      </ul>
    </div>
    <div class="sec">
      <div class="sec-head"><span class="sec-title">Meego 未匹配工作项</span>
        <span class="sec-sub">${unmatched.length} 个 · 名称无法对应到状态表中的包（可能为新包、安卓线或历史项）</span></div>
      ${unmatched.length ? `<div class="table-wrap"><table class="pkg">
        <thead><tr><th>工作项</th><th>状态</th><th>更新时间</th><th>解析后名称</th><th>负责人</th><th>ID</th></tr></thead>
        <tbody>${unmatchedRows}</tbody></table></div>` : '<div class="empty">没有未匹配的工作项</div>'}
    </div>
    <div class="sec">
      <div class="sec-head"><span class="sec-title">状态表无 Meego 建项的包</span>
        <span class="sec-sub">${noMeego.length} 个 · 包名首词在 Meego Features 中找不到任何工作项</span></div>
      ${noMeego.length ? `<div class="table-wrap"><table class="pkg">
        <thead><tr><th>平台</th><th>包名</th><th>状态表行号</th></tr></thead>
        <tbody>${noMeegoRows}</tbody></table></div>` : '<div class="empty">所有包都匹配到了 Meego 建项</div>'}
    </div>
    <div class="sec">
      <div class="sec-head"><span class="sec-title">Meego 先行（状态表未登记）</span><span class="sec-sub">${ahead.length} 个</span></div>
      ${ahead.length ? pkgTable(ahead) : '<div class="empty">当前没有 Meego 先行项</div>'}
    </div>`;
}

/* ---------- footer ---------- */
function renderFoot() {
  $('foot').innerHTML = `
    <div class="right">数据由 <span class="code">scripts/build_data.py</span> 生成 · <a href="${REPO_URL}" target="_blank" rel="noopener">GitHub 仓库</a></div>
    <div>唯一信源：《多包过审&amp;拒审状态表》（只读）+ Meego「社交业务线」→「Features」工作项。</div>
    <div>状态口径：当前状态以状态表为准，需求建项/阶段以 Meego 为准；Meego 先行 = Meego 已流转到提审但状态表未登记（不计入上方统计）。</div>
    <div>平台筛选作用于全部视图与计数。</div>`;
}

/* ---------- 主渲染 ---------- */
function render() {
  if (!DATA) return;
  renderHead();
  renderCards();
  renderTabs();
  const views = { version: 'viewVersion', terminated: 'viewTerminated', board: 'viewBoard', coverage: 'viewCoverage' };
  Object.entries(views).forEach(([tab, id]) => { $(id).classList.toggle('hidden', state.tab !== tab); });
  if (state.tab === 'version') renderVersion();
  else if (state.tab === 'terminated') renderTerminated();
  else if (state.tab === 'board') renderBoard();
  else if (state.tab === 'coverage') renderCoverage();
  renderFoot();
}

async function init() {
  try {
    const res = await fetch('data/panel.json?t=' + Date.now(), { cache: 'no-store' });
    if (!res.ok) throw new Error('HTTP ' + res.status);
    DATA = await res.json();
  } catch (err) {
    document.getElementById('cards').innerHTML = `<div class="empty" style="grid-column:1/-1">数据加载失败：${esc(err.message)}<br>请先在仓库根目录运行 <span class="code">python3 scripts/build_data.py</span> 生成 data/panel.json</div>`;
    return;
  }
  $('modalClose').addEventListener('click', closeModal);
  $('modal').addEventListener('mousedown', (e) => { if (e.target === $('modal')) closeModal(); });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && !$('modal').classList.contains('hidden')) closeModal();
  });
  render();
}
init();
