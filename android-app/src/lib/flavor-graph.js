import { html, qs } from './ui.js';

export function pairLabel(value) {
  const raw = String(value || '').toLowerCase();
  if (raw.includes('very high')) return '很高';
  if (raw.includes('high')) return '高';
  if (raw.includes('moderate')) return '中等';
  if (raw.includes('low')) return '低';
  return '搭配度';
}

const GRAPH_W = 400;
const GRAPH_H = 190;
const GRAPH_CX = GRAPH_W / 2;
const GRAPH_CY = GRAPH_H / 2 - 4;
const COLORS = ['#b94132', '#b89a63', '#6f8b78', '#a9775f', '#7d6b8f', '#5f7f8c', '#b07a42', '#8c6b4f'];
const CATEGORY_LABELS = {
  soy: '豆制品',
  veg: '蔬菜',
  vegetable: '蔬菜',
  spice: '香料',
  fungi: '菌菇',
  seasoning: '调味',
  condiment: '调味品',
  'fat/oil': '油脂',
  fat: '油脂',
  oil: '油脂',
  dairy: '乳制品',
  grain: '谷物',
  meat: '肉类',
  seafood: '水产',
  fish: '鱼类',
  poultry: '禽类',
  legume: '豆类',
  legumes: '豆类',
  pantry: '厨房常备',
  produce: '生鲜',
  protein: '蛋白类',
  nuts: '坚果',
  nut: '坚果',
  sweet: '甜味',
  beverage: '饮品',
  fruit: '水果',
  herb: '香草',
  herbs: '香草'
};

export function categoryLabel(value) {
  const raw = String(value || '').trim();
  if (!raw) return '食材';
  return CATEGORY_LABELS[raw.toLowerCase()] || raw;
}

function cleanText(value, max = 16) {
  return String(value || '').replace(/\s+/g, ' ').trim().slice(0, max);
}

function uniqueBy(items, keyOf) {
  const seen = new Set();
  return (items || []).filter((item) => {
    const key = keyOf(item);
    if (!key || seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

/**
 * Epicure /api/epicure/network 返回的是真实节点和真实边。
 * 这里只负责布局和绘制，不生成任何节点、关系或强度。
 */
export function networkGraphHtml(network, selectedIds = [], options = {}) {
  const rawNodes = Array.isArray(network?.nodes) ? network.nodes : [];
  const rawEdges = Array.isArray(network?.edges) ? network.edges : [];
  if (!rawNodes.length || !rawEdges.length) return null;

  const selected = new Set((Array.isArray(selectedIds) ? selectedIds : []).map(String));
  const nodes = uniqueBy(
    rawNodes
      .map((node) => ({
        id: String(node?.epicure || node?.id || node?.cn || ''),
        name: cleanText(node?.cn || node?.display || node?.epicure || ''),
        level: Number(node?.level) || 0,
        category: cleanText(node?.cat || '', 20),
        chinaFriendly: node?.chinaFriendly !== false
      }))
      .filter((node) => node.id && node.name),
    (node) => node.id
  );
  if (!nodes.length) return null;

  const nodeById = new Map(nodes.map((node) => [node.id, node]));
  const edges = uniqueBy(
    rawEdges
      .map((edge) => ({
        from: String(edge?.from || ''),
        to: String(edge?.to || ''),
        weight: Math.max(0, Math.min(1, Number(edge?.weight) || 0))
      }))
      .filter((edge) => edge.from !== edge.to && nodeById.has(edge.from) && nodeById.has(edge.to)),
    (edge) => [edge.from, edge.to].sort().join('|')
  );
  if (!edges.length) return null;

  // 选料里可能只有中文名（例如从食材库加入的“苹果”），不能只按 epicure id 匹配。
  const selectedNodeIds = new Set(
    nodes.filter((node) => selected.has(node.id) || selected.has(node.name)).map((node) => node.id)
  );
  const selectedNodes = nodes.filter((node) => selectedNodeIds.has(node.id));
  const centers = selectedNodes.length ? selectedNodes : nodes.filter((node) => node.level === 0);
  const centerIds = new Set((centers.length ? centers : nodes.slice(0, 1)).map((node) => node.id));
  const related = nodes
    .filter((node) => !centerIds.has(node.id))
    .map((node) => {
      const weight = edges
        .filter((edge) => (edge.from === node.id && centerIds.has(edge.to)) || (edge.to === node.id && centerIds.has(edge.from)))
        .reduce((max, edge) => Math.max(max, edge.weight), 0);
      return { ...node, weight };
    })
    .sort((a, b) => b.weight - a.weight || a.name.localeCompare(b.name, 'zh'))
    .slice(0, 11);

  const drawNodes = [...(centers.length ? centers : nodes.slice(0, 1)), ...related];
  const drawById = new Map(drawNodes.map((node) => [node.id, node]));
  const drawEdges = edges.filter((edge) => drawById.has(edge.from) && drawById.has(edge.to));
  if (!drawNodes.length || !drawEdges.length) return null;

  const positions = new Map();
  const centerList = drawNodes.filter((node) => centerIds.has(node.id));
  /*
   * 图谱整体压扁后，中心食材排成一行、关联食材分列上下两排。
   * 这样比同心圆更适合横向空间，也能避免 7–8 个中心节点互相叠住。
   */
  const centerRadius = centerList.length > 6 ? 18 : centerList.length > 4 ? 20 : 22;
  const centerGap = centerList.length > 6 ? 4 : 6;
  const centerSpan = centerList.length * centerRadius * 2 + Math.max(0, centerList.length - 1) * centerGap;
  const centerStart = GRAPH_CX - centerSpan / 2 + centerRadius;
  centerList.forEach((node, index) => {
    positions.set(node.id, {
      x: centerStart + index * (centerRadius * 2 + centerGap),
      y: GRAPH_CY
    });
  });

  const outer = drawNodes.filter((node) => !centerIds.has(node.id));
  const topCount = Math.ceil(outer.length / 2);
  outer.forEach((node, index) => {
    const onTop = index < topCount;
    const rowIndex = onTop ? index : index - topCount;
    const rowCount = onTop ? topCount : Math.max(1, outer.length - topCount);
    const rowWidth = 300;
    const rowLeft = GRAPH_CX - rowWidth / 2;
    positions.set(node.id, {
      x: rowLeft + ((rowIndex + 0.5) * rowWidth) / rowCount,
      y: onTop ? GRAPH_CY - 62 : GRAPH_CY + 66
    });
  });

  const degree = new Map(drawNodes.map((node) => [node.id, 0]));
  drawEdges.forEach((edge) => {
    degree.set(edge.from, (degree.get(edge.from) || 0) + 1);
    degree.set(edge.to, (degree.get(edge.to) || 0) + 1);
  });
  const radiusOf = (node) => (centerIds.has(node.id) ? centerRadius : 12 + Math.min(3, (degree.get(node.id) || 0) * 0.8));
  const edgeLines = drawEdges.map((edge) => {
    const a = positions.get(edge.from);
    const b = positions.get(edge.to);
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const length = Math.max(1, Math.hypot(dx, dy));
    const ux = dx / length;
    const uy = dy / length;
    const ra = radiusOf(drawById.get(edge.from));
    const rb = radiusOf(drawById.get(edge.to));
    return {
      ...edge,
      x1: a.x + ux * (ra + 3),
      y1: a.y + uy * (ra + 3),
      x2: b.x - ux * (rb + 3),
      y2: b.y - uy * (rb + 3)
    };
  });

  return graphMarkup({
    nodes: drawNodes,
    edges: edgeLines,
    positions,
    radiusOf,
    centerIds,
    selectedIds: selectedNodeIds,
    degree,
    countText: `${drawNodes.length} 种食材`,
    edgeText: `${drawEdges.length} 条真实关联`,
    note: '节点和连线来自 Epicure 真实返回。'
  });
}

/** 保留旧调用：只有搭配对、没有网络时也能画出真实关系。 */
export function flavorGraphHtml(pairs, names = []) {
  const cleanPairs = (Array.isArray(pairs) ? pairs : [])
    .map((pair) => ({
      from: cleanText(pair?.a, 20),
      to: cleanText(pair?.b, 20),
      weight: Math.max(0, Math.min(1, Number(pair?.score) || 0)),
      label: String(pair?.label || '')
    }))
    .filter((pair) => pair.from && pair.to && pair.from !== pair.to);
  if (cleanPairs.length < 1) return null;
  const nodes = uniqueBy(
    [...(Array.isArray(names) ? names : []), ...cleanPairs.flatMap((pair) => [pair.from, pair.to])]
      .map((name) => ({ id: cleanText(name, 20), name: cleanText(name, 20), level: 0 }))
      .filter((node) => node.id),
    (node) => node.id
  );
  const network = { nodes, edges: cleanPairs };
  return networkGraphHtml(network, (Array.isArray(names) ? names : []).map((name) => cleanText(name, 20)));
}

function graphMarkup({ nodes, edges, positions, radiusOf, centerIds, selectedIds, degree, countText, edgeText, note }) {
  const nodeById = new Map(nodes.map((node) => [node.id, node]));
  const selectedSet = selectedIds instanceof Set ? selectedIds : new Set(selectedIds || []);
  const categories = [...new Set(nodes.map((node) => node.category).filter(Boolean))];
  const colorOf = (node) => {
    const index = categories.indexOf(node.category);
    return index >= 0 ? COLORS[index % COLORS.length] : COLORS[0];
  };
  return html`
    <div class="flavor-graph flavor-graph--large" data-flavor-graph-wrap>
      <div class="flavor-graph__head">
        <div><strong>${countText}</strong><span>${edgeText}</span></div>
        <div class="flavor-graph__tools" aria-label="图谱缩放">
          <button type="button" data-graph-zoom="out" aria-label="缩小">−</button>
          <span data-graph-zoom-label>1.0×</span>
          <button type="button" data-graph-zoom="in" aria-label="放大">+</button>
          <button type="button" data-graph-reset aria-label="复位">复位</button>
        </div>
      </div>
      ${categories.length
        ? html`<div class="flavor-graph__legend" aria-label="节点分类">
            ${categories.map((category) => html`<span><i style="background:${COLORS[categories.indexOf(category) % COLORS.length]}"></i>${categoryLabel(category)}</span>`)}
          </div>`
        : ''}
      <svg class="flavor-graph__canvas" data-flavor-graph viewBox="0 0 ${GRAPH_W} ${GRAPH_H}" role="img"
        aria-label="Epicure 食材风味关联图谱，共 ${nodes.length} 种食材、${edges.length} 条真实关联">
        <g data-graph-view>
          ${edges.map(
            (edge) => html`
              <line
                x1="${edge.x1.toFixed(1)}" y1="${edge.y1.toFixed(1)}"
                x2="${edge.x2.toFixed(1)}" y2="${edge.y2.toFixed(1)}"
                stroke="${edge.weight >= 0.5 ? '#b94132' : '#b89a63'}"
                stroke-width="${(1 + edge.weight * 2.4).toFixed(2)}"
                stroke-opacity="${(0.18 + edge.weight * 0.6).toFixed(2)}"
                stroke-linecap="round">
                <title>${nodeById.get(edge.from)?.name || edge.from} × ${nodeById.get(edge.to)?.name || edge.to}：相似度 ${edge.weight.toFixed(2)}</title>
              </line>
            `
          )}
          ${nodes.map((node) => {
            const point = positions.get(node.id);
            const radius = radiusOf(node);
            const isCenter = centerIds.has(node.id);
            const isSelected = isCenter || selectedSet.has(node.id);
            const count = degree.get(node.id) || 0;
            const color = colorOf(node);
            const cat = categoryLabel(node.category);
            return html`
              <g class="flavor-node ${isSelected ? 'is-selected' : 'is-related'}" data-graph-node="${node.id}" data-graph-name="${node.name}"
                role="button" tabindex="0" aria-pressed="${isSelected}"
                aria-label="${node.name}，${cat}，${count} 条关联，${isSelected ? '已加入本次选料，点击移出' : '点击加入本次选料'}">
                <title>${node.name}（${cat}）：${count} 条真实关联${isSelected ? '，已加入本次选料' : '，点击加入本次选料'}</title>
                <circle cx="${point.x.toFixed(1)}" cy="${point.y.toFixed(1)}" r="${radius}"
                  fill="${isSelected ? '#b94132' : '#fffefa'}"
                  stroke="${color}" stroke-width="${isSelected ? 2.5 : 1.7}" />
                ${isCenter
                  ? html`<text x="${point.x.toFixed(1)}" y="${point.y.toFixed(1)}" dy="0.35em"
                      text-anchor="middle" class="flavor-node__name is-center">${node.name.slice(0, 5)}</text>`
                  : html`<text x="${point.x.toFixed(1)}" y="${(point.y + radius + 12).toFixed(1)}"
                      text-anchor="middle" class="flavor-node__label">${node.name.slice(0, 7)}</text>`}
              </g>
            `;
          })}
        </g>
      </svg>
      <p class="flavor-graph__hint">拖动 / 双指缩放 · 点击关联食材直接加入或移出选料。${note}</p>
    </div>
  `;
}

export function bindFlavorGraph(host, { onNode: onNodePick } = {}) {
  const wrap = qs('[data-flavor-graph-wrap]', host);
  const svg = qs('[data-flavor-graph]', wrap || host);
  const view = qs('[data-graph-view]', svg || host);
  if (!wrap || !svg || !view) return () => {};

  const CLICK_SLOP = 6;
  let zoom = 1;
  let offsetX = 0;
  let offsetY = 0;
  let drag = null;
  let nodePress = null;
  let moved = false;
  const pointers = new Map();
  let pinch = null;
  const apply = () => {
    view.setAttribute(
      'transform',
      `translate(${offsetX.toFixed(1)} ${offsetY.toFixed(1)}) translate(${GRAPH_CX} ${GRAPH_CY}) scale(${zoom.toFixed(2)}) translate(${-GRAPH_CX} ${-GRAPH_CY})`
    );
    const label = qs('[data-graph-zoom-label]', wrap);
    if (label) label.textContent = `${zoom.toFixed(1)}×`;
  };
  const setZoom = (next) => {
    zoom = Math.max(0.8, Math.min(2.6, next));
    if (zoom === 1) {
      offsetX = 0;
      offsetY = 0;
    }
    apply();
  };
  const onZoom = (event) => {
    const button = event.target.closest('[data-graph-zoom]');
    if (!button) return;
    setZoom(zoom + (button.dataset.graphZoom === 'in' ? 0.2 : -0.2));
  };
  const onReset = (event) => {
    if (!event.target.closest('[data-graph-reset]')) return;
    zoom = 1;
    offsetX = 0;
    offsetY = 0;
    apply();
  };
  const onWheel = (event) => {
    if (!event.ctrlKey && !event.metaKey) return;
    event.preventDefault();
    setZoom(zoom + (event.deltaY < 0 ? 0.12 : -0.12));
  };
  const distanceFrom = (start, event) => Math.hypot(event.clientX - start.x, event.clientY - start.y);
  const onDown = (event) => {
    if (event.pointerType === 'mouse' && event.button !== 0) return;
    const node = event.target.closest('.flavor-node');
    pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });

    // 双指按下优先判定为缩放，不把任何一根手指当成节点点击。
    if (pointers.size === 2) {
      const [a, b] = [...pointers.values()];
      pinch = { distance: Math.max(1, Math.hypot(a.x - b.x, a.y - b.y)), zoom };
      drag = null;
      nodePress = null;
      moved = true;
      svg.setPointerCapture?.(event.pointerId);
      svg.classList.add('is-dragging');
      return;
    }
    if (pointers.size > 2) {
      moved = true;
      return;
    }

    moved = false;
    if (node) {
      // 只记录按下点；抬起时位移小于 6px 才由 click 判定为点选。
      nodePress = { pointerId: event.pointerId, x: event.clientX, y: event.clientY, node };
      drag = null;
      return;
    }

    nodePress = null;
    drag = { x: event.clientX, y: event.clientY, offsetX, offsetY };
    svg.setPointerCapture?.(event.pointerId);
    svg.classList.add('is-dragging');
  };
  const onMove = (event) => {
    if (pointers.has(event.pointerId)) {
      pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
    }
    if (pinch && pointers.size >= 2) {
      const [a, b] = [...pointers.values()];
      const distance = Math.max(1, Math.hypot(a.x - b.x, a.y - b.y));
      zoom = Math.max(0.8, Math.min(2.6, pinch.zoom * (distance / pinch.distance)));
      apply();
      return;
    }
    if (nodePress && event.pointerId === nodePress.pointerId) {
      if (distanceFrom(nodePress, event) >= CLICK_SLOP) moved = true;
      return;
    }
    if (!drag) return;
    const width = svg.getBoundingClientRect().width || GRAPH_W;
    const unit = GRAPH_W / width;
    if (distanceFrom(drag, event) > 3) moved = true;
    offsetX = drag.offsetX + (event.clientX - drag.x) * unit;
    offsetY = drag.offsetY + (event.clientY - drag.y) * unit;
    apply();
  };
  const endDrag = (event) => {
    if (event?.pointerId != null) {
      if (nodePress && event.pointerId === nodePress.pointerId) {
        if (distanceFrom(nodePress, event) >= CLICK_SLOP) moved = true;
        nodePress = null;
      }
      pointers.delete(event.pointerId);
      if (pointers.size < 2) pinch = null;
      try {
        svg.releasePointerCapture?.(event.pointerId);
      } catch {
        /* 指针已经释放 */
      }
    }
    if (pointers.size === 0) {
      drag = null;
      svg.classList.remove('is-dragging');
    }
  };
  const cancelDrag = (event) => {
    moved = true;
    nodePress = null;
    endDrag(event);
  };
  const onNodeClick = (event) => {
    const node = event.target.closest('.flavor-node');
    if (!node) return;
    if (moved) {
      moved = false;
      return;
    }
    event.preventDefault();
    onNodePick?.(node.dataset.graphNode, node);
  };
  const onKey = (event) => {
    if (event.key !== 'Enter' && event.key !== ' ') return;
    const node = event.target.closest('.flavor-node');
    if (!node) return;
    event.preventDefault();
    onNodePick?.(node.dataset.graphNode, node);
  };

  wrap.addEventListener('click', onZoom);
  wrap.addEventListener('click', onReset);
  wrap.addEventListener('click', onNodeClick);
  wrap.addEventListener('keydown', onKey);
  wrap.addEventListener('wheel', onWheel, { passive: false });
  svg.addEventListener('pointerdown', onDown);
  svg.addEventListener('pointermove', onMove);
  svg.addEventListener('pointerup', endDrag);
  svg.addEventListener('pointercancel', cancelDrag);
  // 节点没有 pointer capture，指针移出 SVG 后松开也要清掉按下状态，避免下一次误判成双指。
  window.addEventListener('pointerup', endDrag);
  window.addEventListener('pointercancel', cancelDrag);
  apply();

  return () => {
    wrap.removeEventListener('click', onZoom);
    wrap.removeEventListener('click', onReset);
    wrap.removeEventListener('click', onNodeClick);
    wrap.removeEventListener('keydown', onKey);
    wrap.removeEventListener('wheel', onWheel);
    svg.removeEventListener('pointerdown', onDown);
    svg.removeEventListener('pointermove', onMove);
    svg.removeEventListener('pointerup', endDrag);
    svg.removeEventListener('pointercancel', cancelDrag);
    window.removeEventListener('pointerup', endDrag);
    window.removeEventListener('pointercancel', cancelDrag);
  };
}