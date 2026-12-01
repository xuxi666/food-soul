import { api } from '../lib/api.js';
import { currentUser } from '../lib/store.js';
import {
  closeSheet,
  emptyState,
  formatTime,
  html,
  icon,
  image,
  openConfirm,
  openSheet,
  qs,
  qsa,
  raw,
  toast
} from '../lib/ui.js';
import { ChinaMap } from '../lib/map-engine.js';
import { CUISINES, TASTES } from '../data/taxonomy.js';
import {
  MAP_CUISINE_COLORS,
  MAP_NEUTRAL,
  MAP_TASTE_COLORS,
  colorForCategory
} from '../data/map-taxonomy.js';
import { formatDistance, getCurrentPosition, nearestCity } from '../lib/location.js';

const LEVEL_TEXT = {
  national: '全国视角',
  regional: '区域视角',
  city: '城市视角'
};

function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

function categoryList(mode) {
  return mode === 'taste' ? TASTES : CUISINES;
}

function categoryColor(mode, id) {
  return mode === 'taste' ? MAP_TASTE_COLORS[id] : MAP_CUISINE_COLORS[id];
}

function categoryName(mode, id) {
  return categoryList(mode).find((x) => x.id === id)?.name || '';
}

function shortDishTastes(dish) {
  return (dish.tasteNames || []).slice(0, 2).join(' · ');
}

function clampText(text, length = 120) {
  const value = String(text || '').replace(/\s+/g, ' ').trim();
  return value.length > length ? `${value.slice(0, length)}…` : value;
}

export default {
  title: '美食地图 · 食有灵',
  tab: 'map',

  async mount(root, ctx) {
    root.classList.add('page--map');
    root.innerHTML = html`
      <div class="map-page" data-map-page>
        <header class="map-head">
          <div class="map-head__brand">
            <span class="map-head__eyebrow">FOOD SOUL · CHINESE FOOD EXPLORATION</span>
            <div class="map-head__title-row">
              <h1>美食地图</h1>
              <span>食有灵</span>
            </div>
            <p>探索中国每一座城市的味道。</p>
          </div>
          <button class="map-search-trigger" type="button" data-map-search aria-label="搜索省份、城市、菜系、味型或菜品">
            ${icon('search')}<span>搜索</span>
          </button>
        </header>

        <div class="map-toolbar" data-map-toolbar>
          <div class="map-mode" role="group" aria-label="地图分类">
            <button type="button" class="is-active" data-map-mode="cuisine">菜系</button>
            <button type="button" data-map-mode="taste">味型</button>
          </div>
          <div class="map-chips" data-map-chips></div>
        </div>

        <div class="map-stage" data-map-stage>
          <div class="map-loading" data-map-loading>
            <span class="map-loading__ring"></span>
            <strong>正在展开中国味觉地图…</strong>
            <small>加载省级边界与菜品分布</small>
          </div>
          <div class="map-level-badge" data-map-level>全国视角</div>
          <div class="map-controls" data-map-controls>
            <button type="button" data-map-zoom="in" aria-label="放大地图">${icon('plus')}</button>
            <button type="button" data-map-zoom="out" aria-label="缩小地图">${icon('minus')}</button>
            <button type="button" data-map-reset aria-label="回到全国">${icon('globe')}</button>
            <button type="button" data-map-locate aria-label="定位附近美食">${icon('mapPin')}</button>
          </div>
          <div class="map-legend" data-map-legend></div>
          <div class="map-card-layer" data-map-card-layer></div>
          <div class="map-checkin-layer" data-map-checkin-layer></div>
          <button class="map-checkin-fab" type="button" data-map-checkin>
            ${icon('camera')}<span>打卡</span>
          </button>
        </div>

        <section class="map-city-panel" data-map-city-panel hidden></section>
        <section class="map-search-panel" data-map-search-panel hidden></section>
        <div class="map-data-note" data-map-data-note></div>
      </div>
    `;

    const page = qs('[data-map-page]', root);
    const stage = qs('[data-map-stage]', root);
    const cardLayer = qs('[data-map-card-layer]', root);
    const checkinLayer = qs('[data-map-checkin-layer]', root);
    const panel = qs('[data-map-city-panel]', root);
    const searchPanel = qs('[data-map-search-panel]', root);
    const chips = qs('[data-map-chips]', root);
    const legend = qs('[data-map-legend]', root);
    const levelBadge = qs('[data-map-level]', root);
    const dataNote = qs('[data-map-data-note]', root);

    const state = {
      catalog: null,
      mode: 'cuisine',
      activeId: '',
      selectedCity: null,
      cityDetail: null,
      view: { zoom: 1, level: 'national' },
      checkins: [],
      myCheckins: [],
      searchOpen: false,
      nearbyBusy: false,
      cardFrame: 0,
      user: currentUser(),
      query: ctx.query || {}
    };

    let map;
    let disposed = false;

    // 搜索输入用事件委托绑定一次，避免重绘 DOM 后监听器丢失。
    searchPanel.addEventListener('input', (event) => {
      if (!event.target.matches?.('[data-map-search-input]')) return;
      const results = qs('[data-map-search-results]', searchPanel);
      if (results) results.innerHTML = renderSearchResultsOnly(event.target.value);
      bindSearchResults();
    });

    function renderChips() {
      const list = categoryList(state.mode);
      chips.innerHTML = html`
        <button type="button" class="map-chip ${state.activeId ? '' : 'is-active'}" data-map-category="">
          全部
        </button>
        ${list.map(
          (item) => html`
            <button
              type="button"
              class="map-chip ${state.activeId === item.id ? 'is-active' : ''}"
              data-map-category="${item.id}"
              style="--chip-color:${categoryColor(state.mode, item.id)}"
            >
              <span class="map-chip__dot"></span>${item.name}
            </button>
          `
        )}
      `;
      qsa('[data-map-category]', chips).forEach((button) => {
        button.addEventListener('click', () => {
          const id = button.dataset.mapCategory || '';
          state.activeId = state.activeId === id ? '' : id;
          map?.setMode(state.mode, state.activeId);
          renderChips();
          renderLegend();
          if (state.activeId) {
            const c = categoryColor(state.mode, state.activeId);
            const name = categoryName(state.mode, state.activeId);
            toast(`正在看${name}的分布`, 'info', 1800);
            void c;
          }
        });
      });
    }

    function renderLegend() {
      const list = categoryList(state.mode);
      if (state.activeId) {
        const item = list.find((x) => x.id === state.activeId);
        legend.innerHTML = html`
          <span class="map-legend__active" style="--legend-color:${categoryColor(state.mode, state.activeId)}">
            <i></i>${item?.name || state.activeId}
          </span>
          <span class="map-legend__hint">颜色越深，可定位菜品越多</span>
        `;
        return;
      }
      legend.innerHTML = html`
        <div class="map-legend__row">
          ${list.map(
            (item) => html`
              <span class="map-legend__item">
                <i style="background:${categoryColor(state.mode, item.id)}"></i>${item.name}
              </span>
            `
          )}
        </div>
        <span class="map-legend__hint">省份颜色取当地数量最多的分类 · 点省份看城市</span>
      `;
    }

    function setMode(mode) {
      state.mode = mode === 'taste' ? 'taste' : 'cuisine';
      state.activeId = '';
      qsa('[data-map-mode]', root).forEach((button) => {
        button.classList.toggle('is-active', button.dataset.mapMode === state.mode);
      });
      map?.setMode(state.mode, '');
      renderChips();
      renderLegend();
    }

    function scheduleCards() {
      if (state.cardFrame) return;
      state.cardFrame = requestAnimationFrame(() => {
        state.cardFrame = 0;
        renderCards();
      });
    }

    function cardsForCity() {
      const city = state.selectedCity;
      if (!city) return [];
      let dishes = state.catalog?.dishes?.filter((dish) => dish.cityId === city.id) || [];
      if (state.activeId) {
        dishes = dishes.filter((dish) =>
          state.mode === 'taste' ? (dish.tastes || []).includes(state.activeId) : dish.cuisine === state.activeId
        );
      }
      return dishes;
    }

    function cardRect(card) {
      const rect = card.getBoundingClientRect();
      return { left: rect.left, top: rect.top, right: rect.right, bottom: rect.bottom };
    }

    function overlaps(a, b) {
      return !(a.right + 6 < b.left || a.left > b.right + 6 || a.bottom + 6 < b.top || a.top > b.bottom + 6);
    }

    function renderCards() {
      cardLayer.replaceChildren();
      const city = state.selectedCity;
      if (!city || state.view.level === 'national') return;
      const dishes = cardsForCity();
      if (!dishes.length) return;
      const anchor = map?.screenOf(city.coord[0], city.coord[1]);
      if (!anchor) return;
      const stageRect = stage.getBoundingClientRect();
      const cityPoint = { x: anchor.x, y: anchor.y };
      const cardW = 132;
      const cardH = 102;
      const offsets = [
        [0, -124],
        [150, -76],
        [-150, -76],
        [150, 58],
        [-150, 58],
        [0, 92]
      ];
      const placed = [];
      const lines = [];
      const cardNodes = [];
      for (let index = 0; index < Math.min(dishes.length, 4); index += 1) {
        const dish = dishes[index];
        let chosen = null;
        for (const [dx, dy] of offsets) {
          const left = clamp(cityPoint.x + dx - cardW / 2, 8, stageRect.width - cardW - 8);
          const top = clamp(cityPoint.y + dy - cardH / 2, 54, stageRect.height - cardH - 12);
          const rect = { left, top, right: left + cardW, bottom: top + cardH };
          if (!placed.some((p) => overlaps(p, rect))) {
            chosen = rect;
            break;
          }
        }
        if (!chosen) continue;
        placed.push(chosen);
        const card = document.createElement('button');
        card.type = 'button';
        card.className = 'map-dish-card';
        card.style.left = `${chosen.left}px`;
        card.style.top = `${chosen.top}px`;
        card.dataset.dishId = dish.id;
        card.innerHTML = `
          <span class="map-dish-card__img">${image(dish.image, dish.name, { name: dish.name, className: 'map-dish-card__image' })}</span>
          <span class="map-dish-card__body">
            <strong>${dish.name}</strong>
            <small>${dish.cuisineName || ''}${dish.cityName ? ` · ${dish.cityName}` : ''}</small>
          </span>
        `;
        card.addEventListener('click', (event) => {
          event.stopPropagation();
          ctx.navigate(`/dishes/${encodeURIComponent(dish.id)}`);
        });
        cardLayer.append(card);
        cardNodes.push(card);
        const line = document.createElementNS('http://www.w3.org/2000/svg', 'line');
        line.setAttribute('x1', cityPoint.x);
        line.setAttribute('y1', cityPoint.y);
        line.setAttribute('x2', chosen.left + cardW / 2);
        line.setAttribute('y2', chosen.top + cardH / 2);
        line.setAttribute('class', 'map-card-line');
        lines.push(line);
      }
      if (lines.length) {
        const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
        svg.classList.add('map-card-lines');
        svg.setAttribute('width', '100%');
        svg.setAttribute('height', '100%');
        lines.forEach((line) => svg.append(line));
        cardLayer.prepend(svg);
      }
      if (dishes.length > cardNodes.length) {
        const more = document.createElement('span');
        more.className = 'map-card-more';
        more.textContent = `还有 ${dishes.length - cardNodes.length} 道`;
        more.style.left = `${Math.min(stageRect.width - 76, cityPoint.x + 18)}px`;
        more.style.top = `${Math.max(54, cityPoint.y - 138)}px`;
        cardLayer.append(more);
      }
    }

    function renderCheckinPins() {
      checkinLayer.replaceChildren();
      const user = state.user;
      const pins = [...state.checkins, ...state.myCheckins];
      const seen = new Set();
      for (const item of pins) {
        if (!item?.id || seen.has(item.id)) continue;
        seen.add(item.id);
        if (!Number.isFinite(item.mapLat) || !Number.isFinite(item.mapLng)) continue;
        if (state.view.zoom < 1.9 && item.author?.id !== user?.id) continue;
        const p = map?.screenOf(item.mapLng, item.mapLat);
        if (!p || p.x < 10 || p.y < 10 || p.x > stage.clientWidth - 10 || p.y > stage.clientHeight - 10) continue;
        const pin = document.createElement('button');
        pin.type = 'button';
        pin.className = `map-checkin-pin ${item.author?.id === user?.id ? 'is-mine' : ''}`;
        pin.style.left = `${p.x}px`;
        pin.style.top = `${p.y}px`;
        pin.title = `${item.dish?.name || item.cityName || '美食打卡'} · ${clampText(item.content, 36)}`;
        pin.setAttribute('aria-label', pin.title);
        pin.innerHTML = '<span></span>';
        pin.addEventListener('click', (event) => {
          event.stopPropagation();
          ctx.navigate(`/checkins/${encodeURIComponent(item.id)}`);
        });
        checkinLayer.append(pin);
      }
    }

    function closeCityPanel() {
      panel.hidden = true;
      panel.innerHTML = '';
    }

    async function selectCity(cityId, { focus = true, open = true } = {}) {
      const city = state.catalog?.cities?.find((x) => x.id === cityId);
      if (!city) return;
      state.selectedCity = city;
      state.cityDetail = null;
      // 先把视图推到城市级，避免 setSelectedCity 在旧 zoom 下触发“全国视角”
      // 把刚选中的城市清空。
      if (focus) map?.focusCity(city.id, Math.max(3.75, map.view.zoom));
      else map?.setSelectedCity(city.id);
      if (open) {
        panel.hidden = false;
        renderCityPanel();
        try {
          const detail = await api.map.city(city.id);
          if (disposed || state.selectedCity?.id !== city.id) return;
          state.cityDetail = detail;
          renderCityPanel();
        } catch {
          /* 城市面板先用目录数据，详情失败不阻断地图 */
        }
      }
      scheduleCards();
    }

    function renderCityPanel() {
      const city = state.selectedCity;
      if (!city) return;
      const detail = state.cityDetail;
      const dishes = detail?.dishes || cardsForCity();
      const checkins = detail?.checkins || [];
      panel.innerHTML = html`
        <div class="map-city-panel__head">
          <div>
            <span class="map-city-panel__eyebrow">${city.provinceName || ''} · 美食地图</span>
            <h2>${city.name}</h2>
            <p>${dishes.length} 道可定位菜品 · ${city.checkinCount || 0} 条公开打卡</p>
          </div>
          <button class="icon-button" type="button" data-map-city-close aria-label="关闭城市面板">${icon('close')}</button>
        </div>
        <div class="map-city-panel__stats">
          <span><strong>${dishes.length}</strong><small>站内菜品</small></span>
          <span><strong>${new Set(dishes.map((d) => d.cuisine)).size}</strong><small>菜系</small></span>
          <span><strong>${new Set(dishes.flatMap((d) => d.tastes || [])).size}</strong><small>味型</small></span>
        </div>
        <div class="map-city-panel__actions">
          <a class="btn btn--primary btn--sm" href="/checkins/new?city=${encodeURIComponent(city.id)}" data-nav>${icon('camera')} 在这里打卡</a>
          <button class="btn btn--ghost btn--sm" type="button" data-map-city-focus>${icon('mapPin')} 定位到城市</button>
        </div>
        <div class="map-city-panel__dishes">
          ${dishes.slice(0, 6).map(
            (dish) => html`
              <a class="map-city-dish" href="/dishes/${encodeURIComponent(dish.id)}" data-nav>
                ${image(dish.image, dish.name, { name: dish.name, className: 'map-city-dish__img' })}
                <span><strong>${dish.name}</strong><small>${dish.cuisineName}${shortDishTastes(dish) ? ` · ${shortDishTastes(dish)}` : ''}</small></span>
                ${icon('chevronRight')}
              </a>
            `
          )}
          ${dishes.length > 6 ? html`<p class="map-city-panel__more">还有 ${dishes.length - 6} 道菜，地图上可继续缩放查看。</p>` : ''}
        </div>
        ${checkins.length
          ? html`
              <div class="map-city-panel__checkins">
                <h3>最近公开打卡</h3>
                ${checkins.slice(0, 3).map(
                  (item) => html`
                    <a class="map-mini-checkin" href="/checkins/${encodeURIComponent(item.id)}" data-nav>
                      <span>${item.author?.avatar ? image(item.author.avatar, item.author.name, { className: 'map-mini-checkin__avatar' }) : avatarFallback(item.author?.name || '食客')}</span>
                      <span><strong>${item.author?.name || '食客'}</strong><small>${clampText(item.content, 44)}</small></span>
                      <small>${formatTime(item.createdAt)}</small>
                    </a>
                  `
                )}
              </div>
            `
          : html`<p class="map-city-panel__empty">还没有公开打卡。你可以成为第一个在这里留下味觉记忆的人。</p>`}
        <p class="map-city-panel__source">${dishes[0]?.placeNote || '城市归属按传统发源地/公认代表城市整理；不是官方认定。'}</p>
      `;
      qs('[data-map-city-close]', panel)?.addEventListener('click', closeCityPanel);
      qs('[data-map-city-focus]', panel)?.addEventListener('click', () => map?.focusCity(city.id, 4.5));
      scheduleCards();
    }

    function avatarFallback(name) {
      return raw(`<span class="map-mini-checkin__avatar map-mini-checkin__avatar--text">${String(name || '食').slice(0, 1)}</span>`);
    }

    function renderDataNote() {
      const meta = state.catalog?.meta;
      if (!meta) return;
      dataNote.innerHTML = html`
        <span>${meta.mappedDishTotal} / ${meta.dishTotal} 道菜有可靠城市归属</span>
        <span>${meta.unmappedDishTotal} 道通用菜未强行上图</span>
        <button type="button" data-map-about>数据说明</button>
      `;
      qs('[data-map-about]', dataNote)?.addEventListener('click', () => {
        openSheet({
          title: '地图数据说明',
          content: html`
            <div class="map-about">
              <p>${meta.mappingRule}</p>
              <p>城市坐标是城市中心附近，用于地图锚点，不是餐厅位置，也不是你的精确位置。</p>
              <p>${meta.geoLicenseNote}</p>
              <p class="map-about__muted">未进入地图的 ${meta.unmappedDishTotal} 道菜：${meta.unmappedDishes.map((d) => d.name).join('、') || '无'}。</p>
            </div>
          `
        });
      });
    }

    function updateLevel(view) {
      state.view = view;
      levelBadge.textContent = LEVEL_TEXT[view.level] || '全国视角';
      levelBadge.dataset.level = view.level;
      if (view.level === 'national') {
        closeCityPanel();
        state.selectedCity = null;
        if (map?.selectedCityId) map.setSelectedCity('');
      }
      scheduleCards();
      renderCheckinPins();
    }

    function renderMapError(error) {
      stage.innerHTML = html`
        <div class="map-error">
          <div class="brand-mark">食</div>
          <h2>地图没有展开</h2>
          <p>${error?.message || '地图边界或菜品数据加载失败'}</p>
          <button class="btn btn--primary" type="button" data-map-retry>${icon('refresh')} 重新加载</button>
        </div>
      `;
      qs('[data-map-retry]', stage)?.addEventListener('click', () => window.location.reload());
    }

    async function loadAll() {
      try {
        map = new ChinaMap(stage, {
          onProvince: (code, feature) => {
            const name = feature?.properties?.shortName || feature?.properties?.name || '';
            map?.focusProvince(code);
            toast(`${name} · 正在展开`, 'info', 1200);
          },
          onCity: (cityId) => selectCity(cityId),
          onView: updateLevel,
          colorForCategory
        });
        map.mount();
        const [catalog] = await Promise.all([api.map.catalog(), map.load()]);
        if (disposed) return;
        state.catalog = catalog;
        map.resize();
        map.setCatalog(catalog);
        qs('[data-map-loading]', stage)?.remove();
        renderChips();
        renderLegend();
        renderDataNote();
        map.reset();
        updateLevel({ zoom: map.view.zoom, level: 'national', selectedCityId: '' });

        const query = state.query || {};
        if (query.city) {
          const city = catalog.cities.find((x) => x.id === String(query.city));
          if (city) selectCity(city.id, { focus: true, open: true });
        }
        if (query.checkin) {
          try {
            const { checkin } = await api.map.checkin(query.checkin);
            if (checkin?.cityId) {
              await selectCity(checkin.cityId, { focus: true, open: true });
              map.focusCity(checkin.cityId, 5);
            }
          } catch {
            /* 打卡不存在时保留地图 */
          }
        }
        await refreshCheckins();
      } catch (error) {
        if (disposed) return;
        console.error('[map] load failed', error);
        renderMapError(error);
      }
    }

    async function refreshCheckins() {
      try {
        const publicData = await api.map.checkins({ limit: 200 });
        state.checkins = publicData.items || [];
        if (state.user) {
          try {
            const own = await api.map.footprints({ pageSize: 100 });
            state.myCheckins = own.items || [];
          } catch {
            state.myCheckins = [];
          }
        }
        renderCheckinPins();
      } catch {
        /* 打卡图层失败不影响地图浏览；用户仍可搜索与查看菜品 */
      }
    }

    function openSearch() {
      state.searchOpen = true;
      searchPanel.hidden = false;
      renderSearch('');
      qs('[data-map-search-input]', searchPanel)?.focus();
      document.body.classList.add('map-search-open');
    }

    function closeSearch() {
      state.searchOpen = false;
      searchPanel.hidden = true;
      searchPanel.innerHTML = '';
      document.body.classList.remove('map-search-open');
    }

    function searchItems(query) {
      const q = String(query || '').trim().toLowerCase();
      const catalog = state.catalog;
      if (!catalog) return [];
      const groups = [];
      const provinceItems = catalog.provinces
        .filter((p) => !q || `${p.name}${p.shortName}`.toLowerCase().includes(q))
        .slice(0, 8)
        .map((p) => ({ type: 'province', id: p.id, title: p.shortName, sub: '省份', action: '定位省份' }));
      const cityItems = catalog.cities
        .filter((c) => !q || `${c.name}${c.provinceName}`.toLowerCase().includes(q))
        .slice(0, 12)
        .map((c) => ({
          type: 'city',
          id: c.id,
          title: c.name,
          sub: `${c.provinceName} · ${c.dishCount} 道菜`,
          action: '查看城市'
        }));
      const cuisineItems = CUISINES.filter((c) => !q || c.name.toLowerCase().includes(q))
        .slice(0, 8)
        .map((c) => ({ type: 'cuisine', id: c.id, title: c.name, sub: '菜系分布', action: '看分布' }));
      const tasteItems = TASTES.filter((t) => !q || t.name.toLowerCase().includes(q))
        .slice(0, 8)
        .map((t) => ({ type: 'taste', id: t.id, title: t.name, sub: '味型分布', action: '看分布' }));
      const dishItems = catalog.dishes
        .filter(
          (d) =>
            !q ||
            `${d.name}${d.nameEn || ''}${d.cityName}${d.cuisineName}${(d.tasteNames || []).join('')}`
              .toLowerCase()
              .includes(q)
        )
        .slice(0, 16)
        .map((d) => ({
          type: 'dish',
          id: d.id,
          title: d.name,
          sub: `${d.cityName || '未收录城市'} · ${d.cuisineName || ''}`,
          image: d.image,
          action: '菜品详情'
        }));
      const checkinItems = state.myCheckins
        .filter((c) => !q || `${c.content}${c.dish?.name || ''}${c.cityName}`.toLowerCase().includes(q))
        .slice(0, 8)
        .map((c) => ({
          type: 'checkin',
          id: c.id,
          title: c.dish?.name || `在${c.cityName}的打卡`,
          sub: `${c.cityName} · ${formatTime(c.createdAt)}`,
          action: '我的打卡'
        }));
      if (provinceItems.length) groups.push({ label: '省份', items: provinceItems });
      if (cityItems.length) groups.push({ label: '城市', items: cityItems });
      if (cuisineItems.length) groups.push({ label: '菜系', items: cuisineItems });
      if (tasteItems.length) groups.push({ label: '味型', items: tasteItems });
      if (dishItems.length) groups.push({ label: '菜品', items: dishItems });
      if (checkinItems.length) groups.push({ label: '我的打卡', items: checkinItems });
      return groups;
    }

    function renderSearch(query) {
      const groups = searchItems(query);
      searchPanel.innerHTML = html`
        <div class="map-search-panel__top">
          <button class="icon-button" type="button" data-map-search-close aria-label="关闭搜索">${icon('arrowLeft')}</button>
          <label class="map-search-box">
            ${icon('search')}
            <input type="search" data-map-search-input placeholder="搜省份、城市、菜系、味型、菜品或我的打卡" value="${query}" autocomplete="off" enterkeyhint="search" />
          </label>
        </div>
        <div class="map-search-quick">
          <button type="button" data-map-nearby>${icon('mapPin')} 附近美食</button>
          <button type="button" data-map-pick-city>${icon('globe')} 手动选城市</button>
        </div>
        <div class="map-search-results" data-map-search-results>
          ${groups.length
            ? groups.map(
                (group) => html`
                  <section class="map-search-group">
                    <h3>${group.label}</h3>
                    ${group.items.map(
                      (item) => html`
                        <button class="map-search-result" type="button" data-search-type="${item.type}" data-search-id="${item.id}">
                          ${item.image ? image(item.image, item.title, { className: 'map-search-result__img' }) : html`<span class="map-search-result__icon">${icon(item.type === 'city' ? 'mapPin' : item.type === 'dish' ? 'flame' : 'compass')}</span>`}
                          <span class="map-search-result__body"><strong>${item.title}</strong><small>${item.sub}</small></span>
                          <span class="map-search-result__action">${item.action}</span>
                        </button>
                      `
                    )}
                  </section>
                `
              )
            : emptyState({ iconName: 'search', title: '没有找到', text: '换个关键词，或直接在地图上点省份和城市。' })}
        </div>
      `;
      qs('[data-map-search-close]', searchPanel)?.addEventListener('click', closeSearch);
      qs('[data-map-nearby]', searchPanel)?.addEventListener('click', requestNearby);
      qs('[data-map-pick-city]', searchPanel)?.addEventListener('click', openCityPicker);
      bindSearchResults();
    }

    function renderSearchResultsOnly(query) {
      const groups = searchItems(query);
      return groups.length
        ? groups
            .map(
              (group) => html`
                <section class="map-search-group">
                  <h3>${group.label}</h3>
                  ${group.items.map(
                    (item) => html`
                      <button class="map-search-result" type="button" data-search-type="${item.type}" data-search-id="${item.id}">
                        ${item.image ? image(item.image, item.title, { className: 'map-search-result__img' }) : html`<span class="map-search-result__icon">${icon(item.type === 'city' ? 'mapPin' : item.type === 'dish' ? 'flame' : 'compass')}</span>`}
                        <span class="map-search-result__body"><strong>${item.title}</strong><small>${item.sub}</small></span>
                        <span class="map-search-result__action">${item.action}</span>
                      </button>
                    `
                  )}
                </section>
              `
            )
            .join('')
        : emptyState({ iconName: 'search', title: '没有找到', text: '换个关键词，或直接在地图上点省份和城市。' }).toString();
    }

    function bindSearchResults() {
      qsa('[data-search-type]', searchPanel).forEach((button) => {
        button.addEventListener('click', () => {
          const type = button.dataset.searchType;
          const id = button.dataset.searchId;
          closeSearch();
          if (type === 'province') {
            map?.focusProvince(id);
            toast('已定位到省份', 'info', 1600);
          } else if (type === 'city') {
            selectCity(id);
          } else if (type === 'cuisine' || type === 'taste') {
            setMode(type);
            state.activeId = id;
            map?.setMode(state.mode, state.activeId);
            renderChips();
            renderLegend();
            toast(`正在看${categoryName(state.mode, id)}分布`, 'info', 1800);
          } else if (type === 'dish') {
            ctx.navigate(`/dishes/${encodeURIComponent(id)}`);
          } else if (type === 'checkin') {
            ctx.navigate(`/checkins/${encodeURIComponent(id)}`);
          }
        });
      });
    }

    async function requestNearby() {
      if (state.nearbyBusy) return;
      const approved = await openConfirm({
        title: '只使用这一次位置？',
        message: '定位只用于找最近城市和附近菜品，不会后台追踪，也不会自动公开你的精确位置。拒绝后仍可手动选城市。',
        confirmText: '允许本次定位'
      });
      if (!approved) return;
      state.nearbyBusy = true;
      const button = qs('[data-map-nearby]', searchPanel);
      if (button) button.disabled = true;
      try {
        const pos = await getCurrentPosition();
        const nearest = nearestCity(state.catalog?.cities || [], pos.latitude, pos.longitude);
        if (!nearest) throw new Error('附近没有可用城市');
        map?.setUserLocation(pos.latitude, pos.longitude);
        closeSearch();
        await selectCity(nearest.city.id, { focus: true, open: true });
        toast(`定位到${nearest.city.name}附近 · ${formatDistance(nearest.distance)}`, 'success', 3000);
      } catch (error) {
        const raw = String(error?.message || '');
        const text =
          error?.code === 1 || /denied|permission/i.test(raw)
            ? '定位权限被拒绝，请手动选择城市'
            : error?.code === 3 || /timeout|超时/i.test(raw)
              ? '定位超时，请重试或手动选择城市'
              : '定位失败，请手动选择城市';
        toast(text, 'error', 3600);
        openCityPicker();
      } finally {
        state.nearbyBusy = false;
      }
    }

    function openCityPicker() {
      const cities = state.catalog?.cities || [];
      const sheet = openSheet({
        title: '选择城市',
        sub: '不需要定位，也可以手动记录你在哪里吃',
        content: html`
          <label class="field">
            <span>搜索城市</span>
            <input type="search" data-city-search placeholder="例如：成都、潮州、乌鲁木齐" />
          </label>
          <div class="map-city-picker" data-city-list>
            ${cities.map(
              (city) => html`
                <button type="button" data-pick-city="${city.id}">
                  <span><strong>${city.name}</strong><small>${city.provinceName} · ${city.dishCount} 道菜</small></span>
                  ${icon('chevronRight')}
                </button>
              `
            )}
          </div>
        `,
        onMount: (sheetRoot) => {
          const list = qs('[data-city-list]', sheetRoot);
          qs('[data-city-search]', sheetRoot)?.addEventListener('input', (event) => {
            const q = event.target.value.trim();
            qsa('[data-pick-city]', list).forEach((node) => {
              const city = cities.find((x) => x.id === node.dataset.pickCity);
              node.hidden = Boolean(q) && !`${city?.name}${city?.provinceName}`.includes(q);
            });
          });
          qsa('[data-pick-city]', list).forEach((node) => {
            node.addEventListener('click', () => {
              closeSheet();
              selectCity(node.dataset.pickCity, { focus: true, open: true });
            });
          });
        }
      });
      void sheet;
    }

    qs('[data-map-search]', root)?.addEventListener('click', openSearch);
    qsa('[data-map-mode]', root).forEach((button) => {
      button.addEventListener('click', () => setMode(button.dataset.mapMode));
    });
    qs('[data-map-zoom="in"]', root)?.addEventListener('click', () => map?.zoomBy(1.35));
    qs('[data-map-zoom="out"]', root)?.addEventListener('click', () => map?.zoomBy(0.74));
    qs('[data-map-reset]', root)?.addEventListener('click', () => {
      closeCityPanel();
      map?.reset();
    });
    qs('[data-map-locate]', root)?.addEventListener('click', requestNearby);
    qs('[data-map-checkin]', root)?.addEventListener('click', () => {
      const city = state.selectedCity;
      ctx.navigate(`/checkins/new${city ? `?city=${encodeURIComponent(city.id)}` : ''}`);
    });

    renderChips();
    renderLegend();
    await loadAll();

    return {
      onShow() {
        map?.resize();
        state.user = currentUser();
        void refreshCheckins();
      },
      onLeave() {
        closeSheet();
      }
    };
  }
};