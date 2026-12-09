import { KITCHEN_STYLES } from '../../data/taxonomy.js';
import { api } from '../../lib/api.js';
import {
  getKitchenSelection,
  setKitchenSelection,
  toggleKitchenIngredient
} from '../../lib/store.js';
import { debounce, html, icon, openSheet, qs, toast } from '../../lib/ui.js';
import { bindFlavorGraph, categoryLabel, flavorGraphHtml, networkGraphHtml, pairLabel } from '../../lib/flavor-graph.js';

const INGREDIENT_CATEGORIES = [
  { id: '', label: '全部' },
  { id: 'Veg', label: '蔬菜' },
  { id: 'Meat', label: '肉类' },
  { id: 'Seafood', label: '水产' },
  { id: 'Fish', label: '鱼类' },
  { id: 'Legumes', label: '豆类' },
  { id: 'Grain', label: '谷物' },
  { id: 'Condiment', label: '调味' }
];
const DIFFICULTIES = [
  { id: 'easy', label: '简单' },
  { id: 'medium', label: '中等' },
  { id: 'hard', label: '进阶' }
];
const INNOVATIONS = [
  { id: 'low', label: '稳一点' },
  { id: 'mid', label: '有变化' },
  { id: 'high', label: '大胆创新' }
];

function itemOf(item) {
  return {
    id: item.name || item.cn || item.display,
    cn: item.cn || item.display || item.name,
    epicure: item.epicure || item.name || '',
    category: item.categoryCn || item.category || ''
  };
}

function selectedNames(list) {
  return (list || []).map((item) => item.cn || item.epicure || item.id).filter(Boolean);
}

/** 统一把任何来源的食材转成信息条可用的节点形状。 */
function focusOf(item) {
  const mapped = itemOf(item);
  return {
    id: item?.id || mapped.id,
    cn: mapped.cn,
    epicure: item?.epicure || mapped.epicure || mapped.cn,
    cat: mapped.category || item?.categoryCn || item?.category || '',
    level: Number(item?.level) || 0
  };
}

function ingredientPagerHtml(list, ingredientButton) {
  const pages = [];
  for (let index = 0; index < list.length; index += 8) pages.push(list.slice(index, index + 8));
  return html`
    <div class="kw-ingredient-pager" data-kw-pager aria-label="食材分页，左右滑动查看更多">
      ${pages.map((page) => html`
        <div class="kw-ingredient-page">${page.map((item) => ingredientButton(item))}</div>
      `)}
    </div>
  `;
}

function libraryHtml(state, ingredientButton) {
  const starterIds = new Set(state.starters.map((item) => itemOf(item).id));
  const list = state.query ? state.results : state.results.filter((item) => !starterIds.has(itemOf(item).id));
  const pageCount = Math.ceil(Math.min(list.length, 24) / 8);
  return html`
    ${!state.query && state.starters.length
      ? html`
          <div class="kw-starters">
            <span>常用起点</span>
            ${pageCount > 1 ? html`<span class="kw-pager-hint">左右滑动</span>` : ''}
            ${state.starters.slice(0, 8).map((item) => ingredientButton(item))}
          </div>
        `
      : ''}
    ${state.loading
      ? html`<div class="kw-loading">${icon('refresh')} 正在搜食材…</div>`
      : list.length
        ? ingredientPagerHtml(list.slice(0, 24), ingredientButton)
        : html`<p class="kw-empty">${state.query ? '没有找到这个食材，换一种写法试试。' : '食材库暂时没有返回，可以直接搜索。'}</p>`}
  `;
}

export function createKitchenComposer(host, { onGenerate } = {}) {
  const state = {
    status: null,
    starters: [],
    results: [],
    total: 0,
    query: '',
    category: '',
    loading: false,
    analyzing: false,
    analysis: null,
    network: null,
    analyzingError: '',
    networkError: '',
    nodeInfo: null,
    error: '',
    selection: getKitchenSelection(),
    style: 'home',
    difficulty: 'medium',
    innovation: 'mid',
    servings: 2,
    dishName: '',
    taste: '',
    extra: '',
    allowAdd: true,
    busy: false,
    libraryPage: 0
  };
  let seq = 0;
  let analysisSeq = 0;
  let autoTimer = 0;
  let unbindGraph = null;

  function selected() {
    return state.selection;
  }

  function selectedSectionHtml() {
    return html`
      <div class="kw-selected__head"><b>本次选料</b><small>${selected().length} / 8</small></div>
      ${selected().length
        ? html`
            <div class="kw-selected__scroll">
              ${selected().map((item) => html`
                <span class="kw-selected-chip">${item.cn}<button type="button" data-kw-remove="${item.id}" aria-label="移除${item.cn}">${icon('x')}</button></span>
              `)}
            </div>
          `
        : html`<p class="kw-empty kw-empty--inline">从食材库选 1–8 种；选 2 种以上查看真实搭配。</p>`}
    `;
  }

  function render() {
    if (unbindGraph) {
      unbindGraph();
      unbindGraph = null;
    }
    const pager = qs('[data-kw-pager]', host);
    const libraryPage = pager?.clientWidth
      ? Math.round(pager.scrollLeft / pager.clientWidth)
      : state.libraryPage || 0;
    host.innerHTML = html`
      <div class="wx-compose kw-compose">
        <div class="wx-compose__intro">
          <div><span class="eyebrow">INGREDIENT KITCHEN</span><h2>把手边的食材，变成一道菜</h2></div>
          <span class="kw-status ${state.status?.ok ? 'is-ok' : state.status ? 'is-warn' : ''}" data-kw-status>
            ${state.status ? html`${icon(state.status.ok ? 'check' : 'alert')} ${state.status.ok ? 'Epicure 已连接' : state.status.label || '风味服务不可用'}` : html`${icon('refresh')} 检查风味服务…`}
          </span>
        </div>

        <div class="kw-search-row">
          <label class="wx-search">
            ${icon('search')}
            <input data-kw-search value="${state.query}" placeholder="搜索食材库，例如：香菇、牛腩、豆腐" maxlength="24" aria-label="搜索食材" />
            <button type="button" data-kw-clear aria-label="清空搜索" ${state.query ? '' : 'hidden'}>${icon('x')}</button>
          </label>
          <button class="wx-link-btn kw-common-btn" type="button" data-kw-common>常用</button>
        </div>

        <div class="kw-categories" role="tablist" aria-label="食材分类">
          ${INGREDIENT_CATEGORIES.map((item) => html`
            <button class="kw-category ${state.category === item.id ? 'is-on' : ''}" type="button" data-kw-category="${item.id}" role="tab" aria-selected="${state.category === item.id}">${item.label}</button>
          `)}
        </div>

        <div class="kw-scroll">
          <div class="kw-main">
            <div class="kw-main__left">
              <section class="kw-library" data-kw-library>${libraryHtml(state, ingredientButton)}</section>

              <section class="kw-selected" aria-label="已选食材">${selectedSectionHtml()}</section>
            </div>

            <div class="kw-main__right">
              <section class="kw-analysis" data-kw-analysis>${analysisHtml()}</section>
              <div class="kw-node-info" data-kw-node-info>${nodeInfoHtml()}</div>
            </div>
          </div>

          <div class="kw-bottom-row">
            <button class="wx-link-btn" type="button" data-kw-prefs>
              ${icon('settings')} <span class="kw-pref-label">配方偏好</span>
              <span class="kw-pref-summary">${KITCHEN_STYLES.find((x) => x.id === state.style)?.label || '家常'} · ${DIFFICULTIES.find((x) => x.id === state.difficulty)?.label || '中等'} · ${state.servings} 人</span>
            </button>
            <input class="wx-input wx-input--inline" data-kw-extra maxlength="120" value="${state.extra}" placeholder="特别要求：少油、无辣…" aria-label="特别要求" />
          </div>
        </div>

        <div class="kw-footer">
          <div class="wx-inline-error" data-error ${state.error ? '' : 'hidden'}>${icon('alert')}<span>${state.error}</span></div>
          <button class="wx-primary" type="button" data-kw-generate ${state.busy ? 'disabled' : ''}>
            ${state.busy ? html`${icon('refresh')} 正在分析风味并设计配方…` : html`${icon('sparkles')} 分析风味并设计配方`}
            <span>Epicure 真实搭配 + AI 设计菜谱</span>
          </button>
        </div>
      </div>
    `.toString();
    bind();
    const nextPager = qs('[data-kw-pager]', host);
    if (nextPager && nextPager.clientWidth) {
      nextPager.scrollLeft = libraryPage * nextPager.clientWidth;
      state.libraryPage = libraryPage;
    }
  }

  function ingredientButton(item) {
    const mapped = itemOf(item);
    const on = selected().some((x) => x.id === mapped.id);
    return html`
      <button class="kw-ingredient ${on ? 'is-on' : ''}" type="button" data-kw-ingredient="${mapped.id}" aria-pressed="${on}">
        <span>${mapped.cn}</span><small>${mapped.category || '食材'}</small>${on ? icon('check') : icon('plus')}
      </button>
    `;
  }

  function pairsOf() {
    return state.analysis?.results?.pairs || state.analysis?.pairs || [];
  }

  function selectedEpicureIds() {
    return selected()
      .map((item) => String(item.epicure || item.cn || item.id || '').trim())
      .filter(Boolean)
      .slice(0, 8);
  }

  function mergeNetworks(results, selectedIds) {
  const selected = new Set((selectedIds || []).map(String));
  const byId = new Map();
  const edgeMap = new Map();
  const centers = new Set();
  const unresolved = [];
  let failedCenters = 0;
  for (const net of results || []) {
    if (!net || net.ok === false) continue;
    for (const id of Array.isArray(net.centers) ? net.centers : []) centers.add(String(id));
    for (const node of Array.isArray(net.nodes) ? net.nodes : []) {
      const id = String(node?.epicure || node?.id || node?.cn || '');
      if (!id) continue;
      const previous = byId.get(id);
      const rawLevel = Number(node?.level);
      const level = selected.has(id) ? 0 : Number.isFinite(rawLevel) ? rawLevel : previous?.level ?? 1;
      byId.set(id, { ...(previous || {}), ...node, epicure: id, level });
    }
    for (const edge of Array.isArray(net.edges) ? net.edges : []) {
      const from = String(edge?.from || '');
      const to = String(edge?.to || '');
      if (!from || !to || from === to) continue;
      const key = [from, to].sort().join('|');
      if (!edgeMap.has(key)) edgeMap.set(key, { ...edge, from, to });
    }
    for (const item of Array.isArray(net.unresolved) ? net.unresolved : []) unresolved.push(item);
    failedCenters += Number(net.failedCenters) || 0;
  }
  const nodes = [...byId.values()];
  const edges = [...edgeMap.values()];
  if (!nodes.length || !edges.length) return null;
  return {
    ok: true,
    centers: [...centers],
    nodes,
    edges,
    unresolved: [...new Set(unresolved.map(String))],
    failedCenters,
    stats: { nodeCount: nodes.length, edgeCount: edges.length }
  };
}

function analysisHtml() {
    const pairs = pairsOf();
    const graph = state.network
      ? networkGraphHtml(state.network, selectedEpicureIds())
      : pairs.length
        ? flavorGraphHtml(pairs, selectedNames(selected()))
        : null;
    const hasSelection = selected().length > 0;
    const networkNodeIds = new Set(
      (state.network?.nodes || []).flatMap((node) => [node?.epicure, node?.id, node?.cn]).filter(Boolean).map(String)
    );
    const missingCenters = graph
      ? selected().filter(
          (item) => ![item.epicure, item.id, item.cn].filter(Boolean).map(String).some((id) => networkNodeIds.has(id))
        )
      : [];

    if (!hasSelection) {
      return html`
        <div class="kw-analysis-empty kw-analysis-empty--large">
          <div>${icon('network')}<span><b>Epicure 风味关系图</b><small>选一种食材，查看它在真实风味网络中的位置；选两种以上，还会计算搭配强度。</small></span></div>
        </div>
      `;
    }

    if (!graph && state.analyzing) {
      return html`<div class="kw-analysis-box is-loading">${icon('refresh')} 正在查询 Epicure 真实关联…</div>`;
    }

    if (!graph && state.networkError) {
      return html`
        <div class="kw-analysis-box is-error">
          ${icon('alert')}
          <span><b>风味图谱暂时没有返回</b><br />${state.networkError}</span>
          <button class="wx-link-btn" type="button" data-kw-analyze>重试</button>
        </div>
      `;
    }

    if (!graph) {
      return html`
        <div class="kw-analysis-empty kw-analysis-empty--large">
          <div>${icon('info')}<span><b>这次没有拿到可用的真实关联</b><small>${state.analysis?.error || 'Epicure 返回为空。可以换一种食材，或稍后重试。'}</small></span></div>
          <button class="wx-link-btn" type="button" data-kw-analyze>重试</button>
        </div>
      `;
    }

    return html`
      <div class="kw-analysis-box kw-analysis-box--ready ${state.analyzing ? 'is-refreshing' : ''}">
        <div class="kw-graph-head">
          <div>
            <b>Epicure 风味关系</b>
            <small>${state.network?.stats ? `Epicure 返回 ${state.network.stats.nodes ?? state.network.stats.nodeCount ?? state.network.nodes?.length ?? 0} 节点 · ${state.network.stats.edges ?? state.network.stats.edgeCount ?? state.network.edges?.length ?? 0} 关联` : '真实搭配网络'}</small>
          </div>
          <span class="kw-graph-head__actions">
            ${state.analyzing ? html`<em>${icon('refresh')} 更新中</em>` : ''}
            <button class="wx-link-btn" type="button" data-kw-analyze>刷新</button>
          </span>
        </div>
        <div data-kw-graph>${graph}</div>
        ${missingCenters.length && !state.analyzing
          ? html`<div class="kw-graph-warning">${icon('alert')} Epicure 未返回 ${missingCenters.map((item) => item.cn).join('、')} 的节点，这些食材仍保留在选料中。</div>`
          : ''}
        ${state.networkError
          ? html`<div class="kw-graph-warning">${icon('alert')} ${state.networkError} <button class="wx-link-btn" type="button" data-kw-analyze>重试</button></div>`
          : ''}
        ${pairs.length
          ? html`
              <div class="kw-pair-list">
                <div class="kw-mini-pairs__head"><b>真实搭配强度</b><small>${pairs.length} 组</small></div>
                ${pairs.slice(0, 4).map((pair) => html`
                  <div class="kw-pair"><span>${pair.a} × ${pair.b}</span><b>${Number(pair.score).toFixed(2)}</b><em>${pairLabel(pair.label)}</em></div>
                `)}
              </div>
            `
          : selected().length >= 2
            ? html`<p class="kw-graph-note">${state.analyzingError || '搭配强度暂时没有返回；图谱仍来自 Epicure 真实关联。'}</p>`
            : html`<p class="kw-graph-note">再选一种食材，Epicure 会计算搭配强度。</p>`}
        ${state.analysis?.notes?.length ? html`<p class="kw-graph-note">${state.analysis.notes[0]}</p>` : ''}
      </div>
    `;
  }

  function findNetworkNode(id) {
    return (state.network?.nodes || []).find((node) => String(node.epicure || node.id || node.cn) === String(id)) || null;
  }

  function selectedForNode(node) {
    if (!node) return undefined;
    return selected().find(
      (item) =>
        (item.cn && node.cn && String(item.cn) === String(node.cn)) ||
        (item.epicure && node.epicure && String(item.epicure) === String(node.epicure))
    );
  }

  function categoryForNode(node, fallback = '') {
    if (!node) return fallback;
    if (node.cat || node.category || node.categoryCn) return node.cat || node.category || node.categoryCn;
    const on = selectedForNode(node);
    return on ? focusOf(on).cat : fallback;
  }

  function currentNode() {
    if (state.nodeInfo?.cn) return state.nodeInfo;
    const latest = selected()[selected().length - 1];
    return latest ? focusOf(latest) : null;
  }

  function selectionLinksFor(node) {
    const nodeIds = new Set([node.epicure, node.id, node.cn].filter(Boolean).map(String));
    const nodeNames = new Set([node.cn].filter(Boolean).map(String));
    const pairs = pairsOf();
    return selected()
      .filter((item) => String(item.cn) !== String(node.cn) && String(item.epicure) !== String(node.epicure))
      .map((item) => {
        const peerIds = new Set([item.epicure, item.id, item.cn].filter(Boolean).map(String));
        const peerNames = new Set([item.cn].filter(Boolean).map(String));
        const pair = pairs.find((entry) => {
          const a = String(entry?.a || '');
          const b = String(entry?.b || '');
          return (nodeNames.has(a) && peerNames.has(b)) || (nodeNames.has(b) && peerNames.has(a));
        });
        let weight = Number(pair?.score);
        if (!Number.isFinite(weight)) {
          const edge = (state.network?.edges || []).find((entry) => {
            const from = String(entry.from);
            const to = String(entry.to);
            return (nodeIds.has(from) && peerIds.has(to)) || (nodeIds.has(to) && peerIds.has(from));
          });
          weight = Number(edge?.weight);
        }
        return Number.isFinite(weight) ? { name: item.cn, weight } : null;
      })
      .filter(Boolean)
      .sort((a, b) => b.weight - a.weight)
      .slice(0, 2);
  }

  function compactNodeSummary(node, isOn) {
    const links = selectionLinksFor(node);
    if (links.length) return links.map((link) => `搭 ${link.name} ${link.weight.toFixed(2)}`).join(' · ');
    return `${categoryLabel(node.cat || '')} · ${isOn ? '已加入风味分析队列' : '点击加入选料'}`;
  }

  function nodeInfoHtml() {
    const node = currentNode();
    if (!node) {
      return html`
        <div class="kw-node-card kw-node-card--compact is-placeholder">
          <div class="kw-node-card__main">
            <b class="kw-node-card__name">未选食材</b>
            <span class="kw-node-card__tag">未选</span>
            <span class="kw-node-card__meta">点选图谱、食材库或常用，查看搭配</span>
          </div>
          <button class="kw-node-card__action" type="button" disabled>加入</button>
        </div>
      `;
    }
    const isOn = Boolean(selectedForNode(node));
    const summary = compactNodeSummary(node, isOn);
    return html`
      <div class="kw-node-card kw-node-card--compact ${isOn ? 'is-on' : ''}">
        <div class="kw-node-card__main">
          <b class="kw-node-card__name">${node.cn}</b>
          <span class="kw-node-card__tag ${isOn ? 'is-on' : ''}">${isOn ? '已选' : '未选'}</span>
          <span class="kw-node-card__meta" title="${summary}">${summary}</span>
        </div>
        <button class="kw-node-card__action ${isOn ? 'is-remove' : ''}" type="button" data-kw-node-action data-kw-node-selected="${isOn ? '1' : '0'}">
          ${isOn ? '移出' : '加入'}
        </button>
      </div>
    `;
  }

  function paintNodeInfo() {
    const node = qs('[data-kw-node-info]', host);
    if (!node) return;
    node.innerHTML = nodeInfoHtml().toString();
    bindNodeInfo();
  }

  function setNodeInfo(id) {
    const node = findNetworkNode(id);
    if (node) {
      state.nodeInfo = {
        id: node.epicure || node.id || node.cn,
        epicure: node.epicure || node.id || node.cn,
        cn: node.cn || node.id,
        cat: categoryForNode(node),
        level: Number(node.level) || 0
      };
      paintNodeInfo();
      return;
    }
    const item = selected().find((entry) =>
      [entry.id, entry.epicure, entry.cn].filter(Boolean).some((value) => String(value) === String(id))
    );
    if (item) {
      state.nodeInfo = focusOf(item);
      paintNodeInfo();
    }
  }

  function bindSelectedRemoveButtons() {
    host.querySelectorAll('[data-kw-remove]').forEach((button) => {
      button.addEventListener('click', () => {
        const item = selected().find((x) => x.id === button.dataset.kwRemove);
        if (!item) return;
        toggleNodeSelection(focusOf(item));
      });
    });
  }

  function syncGraphSelection() {
    const onIds = new Set(selectedEpicureIds());
    const onNames = new Set(selected().map((item) => String(item.cn || item.name || '').trim()).filter(Boolean));
    host.querySelectorAll('[data-graph-node]').forEach((group) => {
      const id = String(group.dataset.graphNode || '');
      const name = String(group.dataset.graphName || '');
      const on = onIds.has(id) || (name && onNames.has(name));
      group.classList.toggle('is-selected', on);
      group.classList.toggle('is-related', !on);
      group.setAttribute('aria-pressed', String(on));
      const circle = group.querySelector('circle');
      if (!circle) return;
      circle.setAttribute('fill', on ? '#b94132' : '#fffefa');
      circle.setAttribute('stroke-width', on ? '2.5' : '1.7');
      // 中心节点被移出时，把圆内的白字还原成圆外标签，避免白字落在白圆上消失。
      const label = group.querySelector('text');
      if (!on && label?.classList.contains('is-center')) {
        const cy = Number(circle.getAttribute('cy')) || 0;
        const radius = Number(circle.getAttribute('r')) || 20;
        label.classList.remove('is-center');
        label.classList.add('flavor-node__label');
        label.removeAttribute('dy');
        label.setAttribute('y', (cy + radius + 12).toFixed(1));
        label.setAttribute('text-anchor', 'middle');
      }
    });
  }

  function paintSelectionState() {
    const box = qs('.kw-selected', host);
    if (box) {
      box.innerHTML = selectedSectionHtml().toString();
      bindSelectedRemoveButtons();
    }
    paintLibrary();
    paintNodeInfo();
    syncGraphSelection();
  }

  function toggleNodeSelection(node, { fromGraph = false } = {}) {
    const existing = selectedForNode(node);
    const isCenter = Number(node.level) === 0;
    // 图谱里点击唯一中心只回到详情，避免误清空；卡片按钮/选料 chip 仍然可以明确移除。
    if (fromGraph && existing && isCenter && selected().length <= 1) {
      setNodeInfo(node.epicure || node.id || node.cn);
      return;
    }
    if (!existing && selected().length >= 8) {
      toast('最多选择 8 种食材', 'warn');
      return;
    }
    toggleKitchenIngredient(existing || {
      id: node.cn,
      cn: node.cn,
      epicure: node.epicure,
      category: node.cat || ''
    });
    // 让仍在返回的旧分析失效，避免它用旧选料覆盖刚更新的图谱。
    analysisSeq += 1;
    state.selection = getKitchenSelection();
    state.nodeInfo = {
      id: node.id || node.epicure || node.cn,
      epicure: node.epicure || node.cn,
      cn: node.cn,
      cat: categoryForNode(node),
      level: Number(node.level) || 0
    };
    state.error = '';
    state.analysis = null;
    state.analyzingError = '';
    if (!selected().length) {
      state.nodeInfo = null;
      resetGraphForSelection();
      render();
      return;
    }
    paintSelectionState();
    scheduleAnalysis();
  }

  function toggleNodeById(id) {
    const node = findNetworkNode(id);
    if (!node) {
      setNodeInfo(id);
      return;
    }
    toggleNodeSelection(node, { fromGraph: true });
  }

  function resetGraphForSelection() {
    state.analysis = null;
    state.network = null;
    state.analyzingError = '';
    state.networkError = '';
  }

  function scheduleAnalysis(delay = 320) {
    clearTimeout(autoTimer);
    if (!selected().length) return;
    autoTimer = window.setTimeout(() => {
      analyze({ auto: true });
    }, delay);
  }

  async function analyze({ auto = false } = {}) {
    if (!selected().length) {
      if (!auto) toast('先选一种食材', 'warn');
      return;
    }
    const my = ++analysisSeq;
    state.analyzing = true;
    state.analyzingError = '';
    state.networkError = '';
    render();
    const ids = selectedEpicureIds();
    try {
      const chunks = ids.length > 6 ? [ids.slice(0, 6), ids.slice(6)] : [ids];
      const networkPromise = Promise.allSettled(
        chunks.map((chunk) => api.epicure.network({ ids: chunk, depth: 2, topK: 8, expand: 2 }))
      );
      const analysisPromise = selected().length >= 2
        ? api.epicure.analyze({ mode: 'multi', ingredients: selectedNames(selected()) })
        : Promise.resolve(null);
      const [netResults, analysisResult] = await Promise.all([networkPromise, analysisPromise.catch((error) => ({ __error: error }))]);
      if (my !== analysisSeq) return;
      const fulfilled = netResults.filter((item) => item.status === 'fulfilled').map((item) => item.value);
      const failed = netResults.filter((item) => item.status === 'rejected');
      const net = mergeNetworks(fulfilled, ids);
      if (net?.nodes?.length && net?.edges?.length) {
        state.network = net;
        state.networkError = failed.length ? '部分食材中心没有返回，图谱展示的是 Epicure 已返回的真实部分。' : '';
      } else {
        const first = fulfilled[0];
        state.network = null;
        state.networkError = first?.error === 'no-valid-ingredient'
          ? 'Epicure 暂时没有识别出这些食材，可以换一个常用名称再试。'
          : first?.error || failed[0]?.reason?.message || '这次没有取到可用的真实关联。';
      }

      if (analysisResult && !analysisResult.__error) {
        state.analysis = analysisResult;
        state.analyzingError = '';
      } else if (analysisResult?.__error) {
        state.analyzingError = analysisResult.__error.message || '搭配强度暂时没有返回。';
      }
    } finally {
      if (my === analysisSeq) {
        state.analyzing = false;
        render();
      }
    }
  }

  function bind() {
    qs('[data-kw-search]', host)?.addEventListener('input', debounce((event) => {
      state.query = event.target.value.trim();
      const clear = qs('[data-kw-clear]', host);
      if (clear) clear.hidden = !state.query;
      searchIngredients();
    }, 260));
    qs('[data-kw-clear]', host)?.addEventListener('click', () => {
      state.query = '';
      const input = qs('[data-kw-search]', host);
      if (input) {
        input.value = '';
        input.focus();
      }
      searchIngredients();
    });
    qs('[data-kw-common]', host)?.addEventListener('click', () => {
      state.query = '';
      state.category = '';
      searchIngredients();
    });
    host.querySelectorAll('[data-kw-category]').forEach((button) => {
      button.addEventListener('click', () => {
        state.category = button.dataset.kwCategory;
        searchIngredients();
      });
    });
    bindIngredientButtons();
    bindSelectedRemoveButtons();
    qs('[data-kw-analyze]', host)?.addEventListener('click', () => analyze());
    qs('[data-kw-prefs]', host)?.addEventListener('click', openPreferences);
    qs('[data-kw-extra]', host)?.addEventListener('input', (event) => {
      state.extra = event.target.value;
    });
    qs('[data-kw-generate]', host)?.addEventListener('click', () => {
      if (state.busy) return;
      if (!selected().length) {
        toast('先选至少一种食材', 'err');
        qs('[data-kw-search]', host)?.focus();
        return;
      }
      state.error = '';
      onGenerate?.({
        payload: payload(),
        selection: selected().map((item) => ({ ...item })),
        options: options(),
        analysis: state.analysis
      });
    });
    bindNodeInfo();
    bindPager();
    const graphHost = qs('[data-kw-graph]', host);
    if (graphHost) {
      unbindGraph = bindFlavorGraph(graphHost, { onNode: (id) => toggleNodeById(id) });
      syncGraphSelection();
    }
  }

  function bindNodeInfo() {
    qs('[data-kw-node-action]', host)?.addEventListener('click', () => {
      const node = currentNode();
      if (!node) return;
      toggleNodeSelection({ ...node, level: 0 });
    });
  }

  function bindIngredientButtons() {
    host.querySelectorAll('[data-kw-ingredient]').forEach((button) => {
      button.addEventListener('click', () => {
        const all = [...state.starters, ...state.results];
        const found = all.find((item) => itemOf(item).id === button.dataset.kwIngredient);
        if (!found) return;
        toggleNodeSelection(focusOf(found));
      });
    });
  }

  function bindPager() {
    const pager = qs('[data-kw-pager]', host);
    if (!pager) return;
    pager.addEventListener('scroll', () => {
      if (!pager.clientWidth) return;
      state.libraryPage = Math.round(pager.scrollLeft / pager.clientWidth);
    }, { passive: true });
  }

  function paintLibrary({ resetPage = false } = {}) {
    const node = qs('[data-kw-library]', host);
    if (!node) return;
    const current = qs('[data-kw-pager]', host);
    const page = resetPage || !current?.clientWidth
      ? 0
      : Math.round(current.scrollLeft / current.clientWidth);
    node.innerHTML = libraryHtml(state, ingredientButton).toString();
    const next = qs('[data-kw-pager]', node);
    if (next && next.clientWidth) {
      next.scrollLeft = page * next.clientWidth;
      state.libraryPage = page;
    }
    bindIngredientButtons();
    bindPager();
  }

  function paintCategoryState() {
    const current = state.category || '';
    host.querySelectorAll('[data-kw-category]').forEach((button) => {
      const on = (button.dataset.kwCategory || '') === current;
      button.classList.toggle('is-on', on);
      button.setAttribute('aria-selected', String(on));
    });
  }

  async function searchIngredients() {
    const my = ++seq;
    state.loading = true;
    paintCategoryState();
    paintLibrary({ resetPage: true });
    try {
      const res = await api.epicure.ingredients({ q: state.query, category: state.category, pageSize: 30, page: 1 });
      if (my !== seq) return;
      state.results = res.items || [];
      state.total = res.resultTotal || res.total || state.results.length;
    } catch (error) {
      if (my !== seq) return;
      state.results = [];
      state.error = error.message || '食材搜索失败';
    } finally {
      if (my === seq) {
        state.loading = false;
        paintLibrary({ resetPage: true });
      }
    }
  }

  async function loadStatus() {
    try {
      state.status = await api.epicure.status();
    } catch (error) {
      state.status = { ok: false, label: error.message || '风味服务状态读取失败' };
    }
    const node = qs('[data-kw-status]', host);
    if (node) {
      node.className = `kw-status ${state.status?.ok ? 'is-ok' : 'is-warn'}`;
      node.innerHTML = `${icon(state.status?.ok ? 'check' : 'alert')} ${state.status?.ok ? 'Epicure 已连接' : state.status?.label || '风味服务不可用'}`;
    }
  }

  async function loadStarters() {
    try {
      const res = await api.epicure.starters({ count: 10 });
      state.starters = res.items || [];
    } catch {
      state.starters = [];
    }
    paintLibrary();
  }

  function options() {
    return {
      style: state.style,
      difficulty: state.difficulty,
      innovation: state.innovation,
      servings: state.servings,
      dishName: state.dishName,
      taste: state.taste,
      extra: state.extra
    };
  }

  function payload() {
    return {
      ingredients: selected().map((item) => ({
        id: item.id,
        cn: item.cn,
        epicure: item.epicure,
        category: item.category
      })),
      allowAdd: state.allowAdd,
      style: state.style,
      difficulty: state.difficulty,
      innovation: state.innovation,
      servings: state.servings,
      dishName: state.dishName,
      cuisine: '',
      taste: state.taste,
      extra: state.extra,
      mode: 'standard'
    };
  }

  function openPreferences() {
    const sheet = openSheet({
      title: '配方偏好',
      sub: '不填也可以，AI 会按食材和真实搭配判断',
      content: html`
        <div class="wx-sheet-form">
          <section class="wx-field">
            <div class="wx-field__head"><b>风格</b><small>单选</small></div>
            <div class="wx-chip-grid wx-chip-grid--four">
              ${KITCHEN_STYLES.map((item) => html`<button class="wx-chip ${state.style === item.id ? 'is-on' : ''}" type="button" data-kw-style="${item.id}">${item.label}</button>`)}
            </div>
          </section>
          <section class="wx-field">
            <div class="wx-field__head"><b>难度</b><small>单选</small></div>
            <div class="wx-chip-grid wx-chip-grid--three">
              ${DIFFICULTIES.map((item) => html`<button class="wx-chip ${state.difficulty === item.id ? 'is-on' : ''}" type="button" data-kw-difficulty="${item.id}">${item.label}</button>`)}
            </div>
          </section>
          <section class="wx-field">
            <div class="wx-field__head"><b>创新程度</b><small>单选</small></div>
            <div class="wx-chip-grid wx-chip-grid--three">
              ${INNOVATIONS.map((item) => html`<button class="wx-chip ${state.innovation === item.id ? 'is-on' : ''}" type="button" data-kw-innovation="${item.id}">${item.label}</button>`)}
            </div>
          </section>
          <label class="wx-sheet-field"><span>份量</span><input class="wx-input" type="number" min="1" max="8" data-kw-servings value="${state.servings}" /></label>
          <label class="wx-sheet-field"><span>指定菜名 <em>可选</em></span><input class="wx-input" maxlength="24" data-kw-name value="${state.dishName}" placeholder="例如：菌香鸡" /></label>
          <label class="wx-sheet-field"><span>口味 / 忌口 <em>可选</em></span><input class="wx-input" maxlength="40" data-kw-taste value="${state.taste}" placeholder="少辣、清淡、不要香菜" /></label>
          <label class="wx-sheet-field"><span>特别要求 <em>可选</em></span><textarea class="wx-textarea" rows="2" maxlength="160" data-kw-extra-sheet placeholder="家里没有烤箱、孩子一起吃…">${state.extra}</textarea></label>
          <label class="wx-switch"><input type="checkbox" data-kw-allow ${state.allowAdd ? 'checked' : ''} /><span>允许 AI 补充少量食材</span></label>
          <button class="wx-primary" type="button" data-kw-prefs-done>完成</button>
        </div>
      `,
      onMount(body, close) {
        body.querySelectorAll('[data-kw-style]').forEach((button) => {
          button.addEventListener('click', () => {
            state.style = button.dataset.kwStyle;
            body.querySelectorAll('[data-kw-style]').forEach((x) => x.classList.toggle('is-on', x === button));
          });
        });
        body.querySelectorAll('[data-kw-difficulty]').forEach((button) => {
          button.addEventListener('click', () => {
            state.difficulty = button.dataset.kwDifficulty;
            body.querySelectorAll('[data-kw-difficulty]').forEach((x) => x.classList.toggle('is-on', x === button));
          });
        });
        body.querySelectorAll('[data-kw-innovation]').forEach((button) => {
          button.addEventListener('click', () => {
            state.innovation = button.dataset.kwInnovation;
            body.querySelectorAll('[data-kw-innovation]').forEach((x) => x.classList.toggle('is-on', x === button));
          });
        });
        qs('[data-kw-servings]', body)?.addEventListener('input', (event) => {
          state.servings = Math.min(8, Math.max(1, Number(event.target.value) || 2));
        });
        qs('[data-kw-name]', body)?.addEventListener('input', (event) => {
          state.dishName = event.target.value.trim();
        });
        qs('[data-kw-taste]', body)?.addEventListener('input', (event) => {
          state.taste = event.target.value.trim();
        });
        qs('[data-kw-extra-sheet]', body)?.addEventListener('input', (event) => {
          state.extra = event.target.value;
        });
        qs('[data-kw-allow]', body)?.addEventListener('change', (event) => {
          state.allowAdd = event.target.checked;
        });
        qs('[data-kw-prefs-done]', body)?.addEventListener('click', () => {
          render();
          close();
        });
      }
    });
    sheet.root.querySelector('.sheet')?.classList.add('sheet--options');
  }

  function restore(input = {}) {
    const restoredSelection = Array.isArray(input.selection) ? input.selection : Array.isArray(input.ingredients) ? input.ingredients : null;
    if (restoredSelection) {
      setKitchenSelection(restoredSelection);
      state.selection = getKitchenSelection();
    }
    if (input.options && typeof input.options === 'object') {
      state.style = input.options.style || state.style;
      state.difficulty = input.options.difficulty || state.difficulty;
      state.innovation = input.options.innovation || state.innovation;
      state.servings = Number(input.options.servings) || state.servings;
      state.dishName = String(input.options.dishName || '');
      state.taste = String(input.options.taste || '');
      state.extra = String(input.options.extra || '');
    }
    state.analysis = input.analysis || null;
    state.network = input.network || null;
    state.analyzingError = '';
    state.networkError = '';
    state.nodeInfo = null;
    state.error = '';
    render();
    if (selected().length) scheduleAnalysis(500);
  }

  function setBusy(value) {
    state.busy = Boolean(value);
    const button = qs('[data-kw-generate]', host);
    if (!button) return;
    button.disabled = state.busy;
    button.innerHTML = state.busy
      ? `${icon('refresh')} 正在分析风味并设计配方…<span>Epicure 实时计算 + AI 设计</span>`
      : `${icon('sparkles')} 分析风味并设计配方<span>Epicure 真实搭配 + AI 设计菜谱</span>`;
  }

  function setError(message) {
    state.error = String(message || '');
    const box = qs('[data-error]', host);
    if (!box) return;
    box.hidden = !state.error;
    const span = qs('span', box);
    if (span) span.textContent = state.error;
  }

  function setAnalysis(analysis) {
    if (!analysis) return;
    state.analysis = analysis;
    render();
  }

  function getInput() {
    return {
      selection: selected().map((item) => ({ ...item })),
      options: options(),
      analysis: state.analysis,
      network: state.network
    };
  }

  // 首屏异步加载不阻塞用户看到工作台
  render();
  loadStatus();
  loadStarters();
  searchIngredients();
  if (selected().length) scheduleAnalysis(700);

  return {
    el: host,
    getInput,
    getPayload: payload,
    restore,
    setBusy,
    setError,
    setAnalysis,
    focus: () => qs('[data-kw-search]', host)?.focus()
  };
}