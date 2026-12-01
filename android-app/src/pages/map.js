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
import {
  findCatalogCity,
  formatAccuracy,
  getCurrentPosition,
  reverseGeocode
} from '../lib/location.js';

const LEVEL_TEXT = {
  national: '全国视角',
  regional: '省级 · 城市视角',
  city: '城市 · 街区视角',
  street: '街区视角'
};
const MAP_VIEW_KEY = 'foodsoul.map.view.v2';

function readSavedView() {
  try {
    const raw = sessionStorage.getItem(MAP_VIEW_KEY);
    if (!raw) return null;
    const value = JSON.parse(raw);
    if (!Number.isFinite(value?.zoom) || !Number.isFinite(value?.lon) || !Number.isFinite(value?.lat)) return null;
    return value;
  } catch {
    return null;
  }
}

function writeSavedView(value) {
  try {
    sessionStorage.setItem(MAP_VIEW_KEY, JSON.stringify(value));
  } catch {
    /* 隐私模式禁用 sessionStorage 时不影响地图 */
  }
}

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

        <div class="map-source-filter" data-map-source-filter role="group" aria-label="地图内容来源">
          <span class="map-source-filter__label">显示</span>
          <button type="button" class="is-active" data-map-source="all">全部</button>
          <button type="button" data-map-source="dish">城市代表菜</button>
          <button type="button" data-map-source="checkin">用户打卡</button>
        </div>

        <div class="map-stage" data-map-stage>
          <div class="map-loading" data-map-loading>
            <span class="map-loading__ring"></span>
            <strong>正在展开中国味觉地图…</strong>
            <small>加载省级边界与菜品分布</small>
          </div>
          <div class="map-level-badge" data-map-level>全国视角</div>
          <div class="map-location-card" data-map-location-card hidden></div>
          <div class="map-controls" data-map-controls>
            <button type="button" data-map-zoom="in" aria-label="放大地图">${icon('plus')}</button>
            <button type="button" data-map-zoom="out" aria-label="缩小地图">${icon('minus')}</button>
            <button type="button" data-map-reset aria-label="回到全国">${icon('globe')}</button>
            <button type="button" data-map-locate aria-label="定位附近美食">${icon('mapPin')}</button>
          </div>
          <div class="map-legend" data-map-legend></div>
          <div class="map-card-layer" data-map-card-layer></div>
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
    const panel = qs('[data-map-city-panel]', root);
    const searchPanel = qs('[data-map-search-panel]', root);
    const chips = qs('[data-map-chips]', root);
    const legend = qs('[data-map-legend]', root);
    const levelBadge = qs('[data-map-level]', root);
    const locationCard = qs('[data-map-location-card]', root);
    const dataNote = qs('[data-map-data-note]', root);

    const state = {
      catalog: null,
      mode: 'cuisine',
      activeId: '',
      selectedCity: null,
      cityDetail: null,
      view: { zoom: 1, level: 'national' },
      checkins: [],
      sourceFilter: 'all',
      searchOpen: false,
      nearbyBusy: false,
      cardFrame: 0,
      mapReady: false,
      location: null,
      adminCities: null,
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
          persistView();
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
      persistView();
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
      // 菜品图片标记已由地图引擎按缩放层级渐进渲染；这里不再重复画四张悬浮卡，
      // 避免旧卡片遮住真实瓦片、道路和城市标记。
      cardLayer.replaceChildren();
    }

    function renderCheckinPins() {
      // 打卡照片由地图引擎作为独立图层渲染：每张照片一个 marker，按真实坐标锚定；
      // 不再用屏幕坐标画 DOM pin，因此拖拽/缩放时不会漂移，也不会在低缩放级别消失。
      map?.setCheckins(state.checkins);
    }

    function setSourceFilter(source) {
      state.sourceFilter = ['all', 'dish', 'checkin'].includes(source) ? source : 'all';
      qsa('[data-map-source]', root).forEach((button) => {
        button.classList.toggle('is-active', button.dataset.mapSource === state.sourceFilter);
      });
      map?.setSourceFilter(state.sourceFilter);
      const text = state.sourceFilter === 'dish'
        ? '只看城市代表菜'
        : state.sourceFilter === 'checkin'
          ? '只看用户打卡照片'
          : '同时显示城市代表菜与用户打卡';
      toast(text, 'info', 1600);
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
      if (focus) map?.focusCity(city.id, Math.max(10.5, map?.view?.zoom || 10.5));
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
        <p class="map-city-panel__source">${city.note || dishes[0]?.placeNote || '城市归属按传统发源地/公认代表城市整理；不是官方认定。'}</p>
      `;
      qs('[data-map-city-close]', panel)?.addEventListener('click', closeCityPanel);
      qs('[data-map-city-focus]', panel)?.addEventListener('click', () => map?.focusCity(city.id, 11));
      scheduleCards();
    }

    function avatarFallback(name) {
      return raw(`<span class="map-mini-checkin__avatar map-mini-checkin__avatar--text">${String(name || '食').slice(0, 1)}</span>`);
    }

    function renderDataNote() {
      const meta = state.catalog?.meta;
      if (!meta) return;
      dataNote.innerHTML = html`
        ${meta.coverage
          ? html`<span>${meta.coverage.filled || meta.coverage.coveredCitySpecific || 0}/${meta.coverage.total} 城有唯一城市代表菜</span>
              <span>${meta.coverage.blank || meta.coverage.pending || 0} 城留白 · ${meta.coverage.uniqueDishTotal || 0} 道唯一代表</span>`
          : html`<span>${meta.mappedDishTotal}/${meta.dishTotal} 道菜有城市归属</span>`}
        <span>未上图 ${meta.unmappedDishTotal} 道</span>
        <button type="button" data-map-about>数据说明</button>
      `;
      qs('[data-map-about]', dataNote)?.addEventListener('click', () => {
        openSheet({
          title: '地图数据说明',
          content: html`
            <div class="map-about">
              <p>${meta.mappingRule}</p>
              ${meta.coverage
                ? html`<p>严格口径：${meta.coverage.total} 个直辖市/地级行政区/县级市/特别行政区中，${meta.coverage.filled || meta.coverage.coveredCitySpecific} 城有可核实的本城专属代表菜；${meta.coverage.blank || meta.coverage.pending || 0} 城没有可靠本城来源，保持空白，不使用所属地级市/省份代表菜填充。普通菜品图鉴仍完整保留。</p>`
                : ''}
              ${meta.coverageMeta?.disclaimer ? html`<p class="map-about__muted">${meta.coverageMeta.disclaimer}</p>` : ''}
              <p>${meta.cityCoordNote || '城市坐标是城市中心附近，用于地图锚点，不是餐厅位置。'}</p>
              <p>${meta.reverseGeoNote || ''}</p>
              <p>${meta.geoLicenseNote}</p>
              <p class="map-about__muted">未进入地图的 ${meta.unmappedDishTotal} 道菜：${meta.unmappedDishes.map((d) => d.name).join('、') || '无'}。</p>
            </div>
          `
        });
      });
    }

    function persistView() {
      // 初始化时 Leaflet 会先 setView 到全国；若这时写 sessionStorage，会覆盖用户
      // 上次保存的城市视野，导致 page reload 后永远回到全国。
      if (!state.mapReady) return;
      const view = map?.view;
      if (!view || !Number.isFinite(view.lon) || !Number.isFinite(view.lat) || !Number.isFinite(view.zoom)) return;
      writeSavedView({
        lon: view.lon,
        lat: view.lat,
        zoom: view.zoom,
        selectedCityId: view.selectedCityId || state.selectedCity?.id || '',
        mode: state.mode,
        activeId: state.activeId
      });
    }

    function updateLevel(view) {
      state.view = view;
      levelBadge.textContent = LEVEL_TEXT[view.level] || '全国视角';
      levelBadge.dataset.level = view.level;
      persistView();
      if (view.level === 'national') {
        closeCityPanel();
        state.selectedCity = null;
        if (map?.selectedCityId) map.setSelectedCity('');
      }
      scheduleCards();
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
          onDish: (dishId, dish, samePosition, stackCheckins) =>
            openDishPreview(dishId, dish, samePosition, stackCheckins),
          onCheckin: (entry, samePosition, stackDishes) =>
            openCheckinPreview(entry, samePosition, stackDishes),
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
        const saved = readSavedView();
        if (saved) {
          state.mode = saved.mode === 'taste' ? 'taste' : 'cuisine';
          state.activeId = saved.activeId || '';
          state.selectedCity = catalog.cities.find((city) => city.id === saved.selectedCityId) || null;
          qsa('[data-map-mode]', root).forEach((button) => {
            button.classList.toggle('is-active', button.dataset.mapMode === state.mode);
          });
          map.setMode(state.mode, state.activeId);
          map.restoreView(saved.lon, saved.lat, saved.zoom);
          if (state.selectedCity) {
            map.setSelectedCity(state.selectedCity.id);
            void selectCity(state.selectedCity.id, { focus: false, open: true });
          }
        } else {
          map.reset();
        }
        state.mapReady = true;
        renderChips();
        renderLegend();
        renderDataNote();
        updateLevel(map.view);

        const query = state.query || {};
        if (query.city) {
          const city = catalog.cities.find((x) => x.id === String(query.city));
          if (city) selectCity(city.id, { focus: true, open: true });
        }
        let focusCheckin = null;
        if (query.checkin) {
          try {
            const { checkin } = await api.map.checkin(query.checkin);
            // 私密打卡属于个人足迹，不在地图上定位或弹出精确位置；作者从详情页
            // 误点地图链接时只回到城市面板。
            if (checkin && checkin.visibility === 'public' && !checkin.postDeleted) {
              focusCheckin = checkin;
              if (checkin.cityId) await selectCity(checkin.cityId, { focus: false, open: true });
            } else if (checkin?.cityId) {
              await selectCity(checkin.cityId, { focus: false, open: true });
            }
          } catch {
            /* 打卡不存在时保留地图 */
          }
        }
        await refreshCheckins();
        map.setSourceFilter(state.sourceFilter);
        if (focusCheckin) {
          // 社区帖子 → 地图：优先定位到打卡保存的坐标；城市级打卡则定位到城市中心，
          // 并在详情里明确标注“大致位置”，不把城市中心伪装成门店地址。
          map.focusPoint(focusCheckin.mapLng, focusCheckin.mapLat, focusCheckin.locationPrecision === 'exact' ? 13 : 10.5);
          openCheckinPreview(
            {
              checkin: focusCheckin,
              photo: focusCheckin.photos?.[0] || '',
              photoIndex: 0,
              key: `${focusCheckin.id}:0`
            },
            []
          );
        }
      } catch (error) {
        if (disposed) return;
        console.error('[map] load failed', error);
        renderMapError(error);
      }
    }

    async function refreshCheckins() {
      try {
        // 地图只读取公开打卡。私密打卡留在个人足迹里，绝不因为本人登录就泄漏到公开地图。
        const publicData = await api.map.checkins({ limit: 300 });
        state.checkins = publicData.items || [];
        renderCheckinPins();
      } catch {
        /* 打卡图层失败不影响地图浏览；用户仍可搜索与查看菜品 */
      }
    }

    function sameMapPoint(aLng, aLat, bLng, bLat) {
      const lng = Number(aLng);
      const lat = Number(aLat);
      const bLngN = Number(bLng);
      const bLatN = Number(bLat);
      return (
        Number.isFinite(lng) &&
        Number.isFinite(lat) &&
        Number.isFinite(bLngN) &&
        Number.isFinite(bLatN) &&
        Math.abs(lng - bLngN) <= 0.00005 &&
        Math.abs(lat - bLatN) <= 0.00005
      );
    }

    function checkinEntriesAt(lng, lat, cityId = '') {
      return state.checkins
        .filter(
          (checkin) =>
            sameMapPoint(lng, lat, checkin.mapLng, checkin.mapLat) ||
            // 城市级打卡只公开到城市中心，和服务端菜品城市锚点可能差几百米；
            // 二者都明确标为“大致位置”时才按同城合并，精确打卡仍必须同坐标。
            (cityId &&
              checkin.locationPrecision !== 'exact' &&
              String(checkin.cityId || '') === String(cityId))
        )
        .flatMap((checkin) => {
          const photos = Array.isArray(checkin.photos) ? checkin.photos.filter(Boolean) : [];
          return (photos.length ? photos : ['']).map((photo, photoIndex) => ({
            checkin,
            photo,
            photoIndex,
            key: `${checkin.id}:${photoIndex}`
          }));
        });
    }

    function dishesAt(lng, lat, cityId = '', approx = false) {
      return (state.catalog?.dishes || []).filter((entry) => {
        if (!Array.isArray(entry.coord)) return false;
        if (sameMapPoint(lng, lat, entry.coord[0], entry.coord[1])) return true;
        return Boolean(approx && cityId && String(entry.cityId || '') === String(cityId));
      });
    }

    function openDishPreview(dishId, dish = null, samePosition = [], stackCheckins = []) {
      const item = dish || state.catalog?.dishes?.find((entry) => entry.id === dishId);
      if (!item) return;
      const stack = Array.isArray(samePosition) ? samePosition : [];
      const overlaps = stack.filter((entry) => entry.id !== item.id);
      const coord = Array.isArray(item.coord) ? item.coord : [];
      const mergedCheckins = new Map();
      for (const entry of [
        ...(Array.isArray(stackCheckins) ? stackCheckins : []),
        ...(coord.length >= 2 ? checkinEntriesAt(coord[0], coord[1], item.cityId) : [])
      ]) {
        if (entry?.key) mergedCheckins.set(entry.key, entry);
      }
      const mixedCheckins = [...mergedCheckins.values()];
      const tastes = (item.tasteNames || []).slice(0, 3).join(' · ');
      const coverageLabel =
        item.coverageKind === 'city'
          ? '城市代表菜 · 不是餐厅坐标'
          : item.coverageKind === 'prefecture'
            ? '所属地级市代表菜 · 区域参考'
            : item.coverageKind === 'province'
              ? '所属省份代表菜 · 区域参考'
              : item.coverageScope === 'region'
                ? '区域代表菜 · 同省共享'
                : '城市代表菜 · 不是餐厅坐标';
      const sheet = openSheet({
        title: item.name,
        sub: `${item.cityName || '地域代表'} · ${
          item.coverageKind && item.coverageKind !== 'city'
            ? '区域参考'
            : item.cuisineName || '中国菜'
        }`,
        content: html`
          <div class="map-dish-preview">
            ${image(item.image, item.name, { name: item.name, className: 'map-dish-preview__img' })}
            <div class="map-dish-preview__body">
              <p class="map-dish-preview__badge">${coverageLabel}</p>
              <p>${item.placeNote || '地图位置取城市/地区中心，仅代表这道菜的传统归属，不代表某一家餐厅。'}</p>
              ${tastes ? html`<p class="map-dish-preview__tastes">${tastes}</p>` : ''}
              ${overlaps.length
                ? html`<div class="map-dish-preview__stack">
                    <p class="map-about__muted">这个视觉堆叠位置还有 ${overlaps.length} 道菜；原始经纬度未改，左右滑动切换，不会永久移动标记。</p>
                    <div class="map-dish-list map-dish-list--swipe">
                      ${overlaps.map(
                        (entry) => html`
                          <button type="button" class="map-dish-list__item" data-stack-dish="${entry.id}">
                            ${image(entry.image, entry.name, { name: entry.name, className: 'map-dish-list__img' })}
                            <span><strong>${entry.name}</strong><small>${entry.cityName || ''} · ${entry.cuisineName || '中国菜'}</small></span>
                            ${icon('chevronRight')}
                          </button>
                        `
                      )}
                    </div>
                  </div>`
                : ''}
              ${mixedCheckins.length
                ? html`<div class="map-dish-preview__stack">
                    <p class="map-about__muted">这个视觉堆叠位置还有 ${mixedCheckins.length} 条公开打卡；标记保持原始坐标，左右滑动或点击切换：</p>
                    <div class="map-checkin-list map-checkin-list--swipe">
                      ${mixedCheckins.map(
                        (entry) => html`
                          <button type="button" class="map-checkin-list__item" data-mixed-checkin="${entry.key}">
                            ${entry.photo
                              ? image(entry.photo, '打卡照片', { name: '打卡照片', className: 'map-checkin-list__img' })
                              : html`<span class="map-checkin-list__img map-checkin-list__img--empty">${icon('camera')}</span>`}
                            <span><strong>${entry.checkin.author?.name || '食客'}${entry.checkin.dish?.name ? ` · ${entry.checkin.dish.name}` : ''}</strong><small>${formatTime(entry.checkin.createdAt)} · ${entry.checkin.locationPrecision === 'exact' ? '精确位置' : '大致位置'}</small></span>
                            ${icon('chevronRight')}
                          </button>
                        `
                      )}
                    </div>
                  </div>`
                : ''}
              <div class="sheet-actions">
                <button class="btn btn--primary" type="button" data-dish-detail="${item.dishId || item.id}">查看菜品详情</button>
                <button class="btn btn--ghost" type="button" data-sheet-close>继续看地图</button>
              </div>
            </div>
          </div>
        `,
        onMount: (sheetRoot, close) => {
          qs('[data-dish-detail]', sheetRoot)?.addEventListener('click', () => {
            close();
            ctx.navigate(`/dishes/${encodeURIComponent(item.dishId || item.id)}`);
          });
          qsa('[data-stack-dish]', sheetRoot).forEach((button) => {
            button.addEventListener('click', () => {
              const next = stack.find((entry) => entry.id === button.dataset.stackDish);
              if (!next) return;
              map?.selectDish(next.markerId || next.id);
              close();
              openDishPreview(next.id, next, stack);
            });
          });
          qsa('[data-mixed-checkin]', sheetRoot).forEach((button) => {
            button.addEventListener('click', () => {
              const next = mixedCheckins.find((entry) => entry.key === button.dataset.mixedCheckin);
              if (!next) return;
              map?.selectCheckin(next.key);
              close();
              openCheckinPreview(next, mixedCheckins);
            });
          });
        }
      });
      void sheet;
    }

    function openCheckinPreview(entry, samePosition = [], stackDishes = []) {
      const checkin = entry?.checkin || entry;
      if (!checkin?.id) return;
      const currentPhoto = entry?.photo || checkin.photos?.[0] || '';
      const rawStack = Array.isArray(samePosition) ? samePosition : [];
      const stack = rawStack
        .filter((item) => item?.checkin || item?.id)
        .map((item, index) => {
          const c = item.checkin || item;
          return {
            checkin: c,
            photo: item.photo || c.photos?.[index] || c.photos?.[0] || '',
            photoIndex: Number.isFinite(item.photoIndex) ? item.photoIndex : index,
            key: item.key || `${c.id}:${item.photoIndex ?? index}`
          };
        });
      if (!stack.some((item) => item.checkin.id === checkin.id && item.photo === currentPhoto)) {
        stack.unshift({
          checkin,
          photo: currentPhoto,
          photoIndex: 0,
          key: entry?.key || `${checkin.id}:0`
        });
      }
      const overlaps = stack.filter(
        (item) => !(item.checkin.id === checkin.id && item.photo === currentPhoto)
      );
      const mixedDishMap = new Map();
      for (const item of [
        ...(Array.isArray(stackDishes) ? stackDishes : []),
        ...dishesAt(
          checkin.mapLng,
          checkin.mapLat,
          checkin.cityId,
          checkin.locationPrecision !== 'exact'
        )
      ]) {
        if (item?.id) mixedDishMap.set(item.id, item);
      }
      const mixedDishes = [...mixedDishMap.values()];
      const approx = checkin.locationPrecision !== 'exact';
      const postActive = Boolean(checkin.postId && !checkin.postDeleted);
      const dishName = checkin.dish?.name || '';
      const title = dishName || checkin.cityName || '美食打卡';
      const sheet = openSheet({
        title: '用户打卡',
        sub: `${checkin.author?.name || '食客'} · ${formatTime(checkin.createdAt)}`,
        content: html`
          <div class="map-checkin-preview">
            ${currentPhoto
              ? image(currentPhoto, `${title} 打卡照片`, { name: '用户打卡照片', className: 'map-checkin-preview__img' })
              : html`<div class="map-checkin-preview__placeholder">${icon('camera')} 这条打卡没有照片</div>`}
            <div class="map-checkin-preview__body">
              <div class="map-checkin-preview__author">
                ${checkin.author?.avatar
                  ? image(checkin.author.avatar, `${checkin.author?.name || '食客'}头像`, {
                      name: checkin.author?.name || '食客',
                      className: 'map-checkin-preview__avatar'
                    })
                  : html`<span class="map-checkin-preview__avatar map-checkin-preview__avatar--empty">${(checkin.author?.name || '食').slice(0, 1)}</span>`}
                <span><strong>${checkin.author?.name || '食客'}</strong><small>${formatTime(checkin.createdAt)}</small></span>
              </div>
              <p class="map-checkin-preview__badge ${approx ? 'is-approx' : 'is-exact'}">
                ${approx ? '大致位置 · 城市级（不是门店坐标）' : '用户确认的精确位置'}
              </p>
              <h3>${title}</h3>
              <p class="map-checkin-preview__meta">${checkin.cityName || '城市未记录'}${checkin.locationLabel ? ` · ${checkin.locationLabel}` : ''}</p>
              <p class="map-checkin-preview__copy">${clampText(checkin.content, 140)}</p>
              ${checkin.tasteNames?.length ? html`<p class="map-checkin-preview__tastes">${checkin.tasteNames.slice(0, 3).join(' · ')}</p>` : ''}
              <p class="map-checkin-preview__note">${approx ? '这条打卡没有公开精确坐标，地图只显示到城市中心。' : '位置来自打卡保存的坐标；不会根据照片内容推断地点。'}</p>
              ${overlaps.length
                ? html`<div class="map-checkin-preview__stack">
                    <p class="map-about__muted">这个视觉堆叠位置还有 ${overlaps.length} 张打卡照片；标记保持原始坐标，左右滑动或点击切换：</p>
                    <div class="map-checkin-list map-checkin-list--swipe">
                      ${overlaps.map(
                        (item) => html`
                          <button type="button" class="map-checkin-list__item" data-stack-checkin="${item.key}">
                            ${item.photo
                              ? image(item.photo, '打卡照片', { name: '打卡照片', className: 'map-checkin-list__img' })
                              : html`<span class="map-checkin-list__img map-checkin-list__img--empty">${icon('camera')}</span>`}
                            <span><strong>${item.checkin.author?.name || '食客'}${item.checkin.dish?.name ? ` · ${item.checkin.dish.name}` : ''}</strong><small>${formatTime(item.checkin.createdAt)} · ${item.checkin.locationPrecision === 'exact' ? '精确位置' : '大致位置'}</small></span>
                            ${icon('chevronRight')}
                          </button>
                        `
                      )}
                    </div>
                  </div>`
                : ''}
              ${mixedDishes.length
                ? html`<div class="map-checkin-preview__stack">
                    <p class="map-about__muted">这个视觉堆叠位置还有 ${mixedDishes.length} 道城市代表菜；图片标记保持原始坐标，点选查看：</p>
                    <div class="map-dish-list map-dish-list--swipe">
                      ${mixedDishes.map(
                        (entry) => html`
                          <button type="button" class="map-dish-list__item" data-mixed-dish="${entry.markerId || entry.id}">
                            ${image(entry.image, entry.name, { name: entry.name, className: 'map-dish-list__img' })}
                            <span><strong>${entry.name}</strong><small>${entry.cityName || ''} · ${entry.coverageKind && entry.coverageKind !== 'city' ? '区域参考' : entry.cuisineName || '中国菜'}</small></span>
                            ${icon('chevronRight')}
                          </button>
                        `
                      )}
                    </div>
                  </div>`
                : ''}
              <div class="sheet-actions">
                <button class="btn btn--primary" type="button" data-checkin-detail="${checkin.id}">查看打卡详情</button>
                ${postActive
                  ? html`<button class="btn btn--ghost" type="button" data-checkin-post="${checkin.postId}">看社区帖子</button>`
                  : ''}
                <button class="btn btn--ghost" type="button" data-sheet-close>继续看地图</button>
              </div>
            </div>
          </div>
        `,
        onMount: (sheetRoot, close) => {
          qs('[data-checkin-detail]', sheetRoot)?.addEventListener('click', () => {
            close();
            ctx.navigate(`/checkins/${encodeURIComponent(checkin.id)}`);
          });
          qs('[data-checkin-post]', sheetRoot)?.addEventListener('click', () => {
            close();
            ctx.navigate(`/community/${encodeURIComponent(checkin.postId)}`);
          });
          qsa('[data-stack-checkin]', sheetRoot).forEach((button) => {
            button.addEventListener('click', () => {
              const next = stack.find((item) => item.key === button.dataset.stackCheckin);
              if (!next) return;
              map?.selectCheckin(next.key);
              close();
              openCheckinPreview(next, stack);
            });
          });
          qsa('[data-mixed-dish]', sheetRoot).forEach((button) => {
            button.addEventListener('click', () => {
              const next = mixedDishes.find(
                (entry) => (entry.markerId || entry.id) === button.dataset.mixedDish
              );
              if (!next) return;
              map?.selectDish(next.markerId || next.id);
              close();
              openDishPreview(next.id, next, dishesAt(next.coord?.[0], next.coord?.[1]));
            });
          });
        }
      });
      void sheet;
    }

    function locationTitle(location) {
      if (!location) return '位置未确认';
      return [location.city, location.district].filter(Boolean).join(' · ') || '当前位置';
    }

    function renderLocationCard() {
      const location = state.location;
      if (!locationCard) return;
      if (!location) {
        locationCard.hidden = true;
        locationCard.innerHTML = '';
        return;
      }
      locationCard.hidden = false;
      locationCard.classList.toggle('is-error', Boolean(location.error));
      locationCard.innerHTML = html`
        <div class="map-location-card__top">
          <span>${location.error ? '位置没有确认' : location.manual ? '手动选择的位置' : '当前位置'}</span>
          <button type="button" class="map-location-card__close" data-location-close aria-label="收起位置卡片">${icon('close')}</button>
        </div>
        <strong>${locationTitle(location)}</strong>
        <p>${location.error || location.displayName || location.street || [location.province, location.city, location.district].filter(Boolean).join(' · ')}</p>
        <small>${location.accuracy
          ? `定位精度 ${formatAccuracy(location.accuracy)} · ${
              location.error
                ? location.city
                  ? '地址不完整，请手动补区县'
                  : '位置已取到，但地址服务未返回省市区，请手动选择'
                : location.degraded
                  ? '地址服务只返回了城市，请手动补区县'
                  : '由设备 GPS 逆地理得到'
            }`
          : location.manual
            ? '未使用 GPS，不会显示当前位置圆点'
            : ''}</small>
        <div class="map-location-card__actions">
          ${location.latitude != null ? html`<button type="button" data-location-focus>${icon('mapPin')} 回到我的位置</button>` : ''}
          <button type="button" data-location-pick>${icon('search')} 换城市/区县</button>
        </div>
      `;
      qs('[data-location-close]', locationCard)?.addEventListener('click', () => {
        state.location = null;
        renderLocationCard();
      });
      qs('[data-location-focus]', locationCard)?.addEventListener('click', () => {
        if (state.location?.latitude != null) {
          map?.focusUser(state.location.latitude, state.location.longitude, 13);
        }
      });
      qs('[data-location-pick]', locationCard)?.addEventListener('click', () => openRegionPicker());
    }

    async function ensureAdminCities() {
      if (state.adminCities) return state.adminCities;
      const res = await fetch('/map/china-cities.json', { cache: 'force-cache' });
      if (!res.ok) throw new Error('城市行政区数据加载失败');
      const geo = await res.json();
      state.adminCities = (geo.features || [])
        .map((feature) => {
          const props = feature.properties || {};
          return {
            adcode: String(props.adcode || ''),
            name: String(props.name || ''),
            provinceName: String(props.provinceName || ''),
            center: Array.isArray(props.center) ? props.center : null
          };
        })
        .filter((city) => city.adcode && city.name && city.center)
        .sort((a, b) => a.name.localeCompare(b.name, 'zh-Hans-CN'));
      return state.adminCities;
    }

    async function openRegionPicker() {
      closeSheet();
      const sheet = openSheet({
        title: '手动选择位置',
        sub: '定位被拒绝、失败或地址不准确时，可以按省 → 市 → 区县手动选择',
        content: html`
          <div class="map-region-picker">
            <p class="map-region-picker__loading" data-region-loading>正在加载全国城市…</p>
            <label class="field"><span>省份</span><select data-region-province disabled><option value="">先选省份</option></select></label>
            <label class="field"><span>城市</span><select data-region-city disabled><option value="">先选省份</option></select></label>
            <label class="field"><span>区县（可选）</span><select data-region-district disabled><option value="">先选城市</option></select></label>
            <div class="sheet-actions">
              <button class="btn btn--primary" type="button" data-region-confirm disabled>定位到这座城市</button>
              <button class="btn btn--ghost" type="button" data-sheet-close>取消</button>
            </div>
          </div>
        `,
        onMount: async (sheetRoot, close) => {
          const loading = qs('[data-region-loading]', sheetRoot);
          const provinceSelect = qs('[data-region-province]', sheetRoot);
          const citySelect = qs('[data-region-city]', sheetRoot);
          const districtSelect = qs('[data-region-district]', sheetRoot);
          const confirm = qs('[data-region-confirm]', sheetRoot);
          try {
            const cities = await ensureAdminCities();
            const provinces = [...new Set(cities.map((city) => city.provinceName).filter(Boolean))].sort((a, b) =>
              a.localeCompare(b, 'zh-Hans-CN')
            );
            provinceSelect.innerHTML = ['<option value="">选择省份</option>']
              .concat(provinces.map((name) => `<option value="${name}">${name}</option>`))
              .join('');
            provinceSelect.disabled = false;
            loading.hidden = true;
            const fillCities = () => {
              const province = provinceSelect.value;
              const list = cities.filter((city) => city.provinceName === province);
              citySelect.innerHTML = ['<option value="">选择城市</option>']
                .concat(list.map((city) => `<option value="${city.adcode}">${city.name}${city.adcode.slice(-2) === '00' ? '' : ''}</option>`))
                .join('');
              citySelect.disabled = !province;
              districtSelect.innerHTML = '<option value="">先选城市</option>';
              districtSelect.disabled = true;
              confirm.disabled = true;
            };
            const fillDistricts = async () => {
              const city = cities.find((entry) => entry.adcode === citySelect.value);
              if (!city) return;
              districtSelect.innerHTML = '<option value="">区县加载中…</option>';
              districtSelect.disabled = true;
              confirm.disabled = true;
              try {
                const geo = await api.map.districts(city.adcode);
                const list = (geo.features || [])
                  .map((feature) => ({
                    adcode: String(feature.properties?.adcode || ''),
                    name: String(feature.properties?.name || '')
                  }))
                  .filter((entry) => entry.adcode && entry.name);
                districtSelect.innerHTML = ['<option value="">不指定区县</option>']
                  .concat(list.map((entry) => `<option value="${entry.adcode}">${entry.name}</option>`))
                  .join('');
                districtSelect.disabled = false;
              } catch {
                districtSelect.innerHTML = '<option value="">区县数据暂不可用</option>';
                districtSelect.disabled = true;
              }
              confirm.disabled = false;
            };
            provinceSelect.addEventListener('change', fillCities);
            citySelect.addEventListener('change', () => void fillDistricts());
            confirm.addEventListener('click', async () => {
              const city = cities.find((entry) => entry.adcode === citySelect.value);
              if (!city) return;
              const districtAdcode = districtSelect.value || '';
              const districtName = districtAdcode
                ? String(districtSelect.selectedOptions?.[0]?.textContent || '').trim()
                : '';
              close();
              const catalogCity = findCatalogCity(state.catalog?.cities || [], {
                city: city.name,
                cityAdcode: city.adcode
              });
              if (catalogCity) selectCity(catalogCity.id, { focus: true, open: !districtAdcode });
              else map?.focusAdminCity(city.adcode, city.center, 11);
              state.location = {
                manual: true,
                province: city.provinceName,
                city: city.name,
                district: districtName,
                districtAdcode,
                displayName: [city.provinceName, city.name, districtName].filter(Boolean).join(' · '),
                error: ''
              };
              renderLocationCard();
              if (districtAdcode) {
                const startedAt = Date.now();
                while (map && Date.now() - startedAt < 3000) {
                  if (map.districtAdcode === city.adcode && map.districtGeo) {
                    map.focusDistrict(districtAdcode);
                    break;
                  }
                  await new Promise((resolve) => setTimeout(resolve, 80));
                }
              }
              toast(
                `已手动定位到${[city.name, districtName].filter(Boolean).join(' · ')}`,
                'success',
                2400
              );
            });
          } catch (error) {
            loading.textContent = error?.message || '城市数据加载失败，请稍后重试';
          }
        }
      });
      void sheet;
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
      const checkinItems = state.checkins
        .filter((c) => !q || `${c.content}${c.dish?.name || ''}${c.cityName}`.toLowerCase().includes(q))
        .slice(0, 8)
        .map((c) => ({
          type: 'checkin',
          id: c.id,
          title: c.dish?.name || `在${c.cityName}的打卡`,
          sub: `${c.cityName} · ${formatTime(c.createdAt)}`,
          action: '在地图查看'
        }));
      if (provinceItems.length) groups.push({ label: '省份', items: provinceItems });
      if (cityItems.length) groups.push({ label: '城市', items: cityItems });
      if (cuisineItems.length) groups.push({ label: '菜系', items: cuisineItems });
      if (tasteItems.length) groups.push({ label: '味型', items: tasteItems });
      if (dishItems.length) groups.push({ label: '菜品', items: dishItems });
      if (checkinItems.length) groups.push({ label: '用户打卡', items: checkinItems });
      return groups;
    }

    function renderSearch(query) {
      const groups = searchItems(query);
      searchPanel.innerHTML = html`
        <div class="map-search-panel__top">
          <button class="icon-button" type="button" data-map-search-close aria-label="关闭搜索">${icon('arrowLeft')}</button>
          <label class="map-search-box">
            ${icon('search')}
            <input type="search" data-map-search-input placeholder="搜省份、城市、菜系、味型、菜品或用户打卡" value="${query}" autocomplete="off" enterkeyhint="search" />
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
      qs('[data-map-pick-city]', searchPanel)?.addEventListener('click', openRegionPicker);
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
            const checkin = state.checkins.find((item) => item.id === id);
            if (!checkin) return;
            setSourceFilter('checkin');
            map?.focusPoint(checkin.mapLng, checkin.mapLat, checkin.locationPrecision === 'exact' ? 13 : 10.5);
            openCheckinPreview({ checkin, photo: checkin.photos?.[0] || '', photoIndex: 0, key: `${checkin.id}:0` }, []);
          }
        });
      });
    }

    async function requestNearby() {
      if (state.nearbyBusy) return;
      const approved = await openConfirm({
        title: '只使用这一次位置？',
        message:
          '定位只用于这一次把地图移到你的真实位置，并解析省、市、区县、街道。不会后台追踪，也不会自动公开精确位置。拒绝后仍可手动选择省、市、区县。',
        confirmText: '允许本次定位'
      });
      if (!approved) return;
      state.nearbyBusy = true;
      const button = qs('[data-map-nearby]', searchPanel);
      if (button) button.disabled = true;
      let pos = null;
      try {
        pos = await getCurrentPosition();
        let address;
        try {
          address = await reverseGeocode(pos.latitude, pos.longitude);
        } catch (reverseError) {
          state.location = {
            error: reverseError?.message || '逆地理服务暂时不可用',
            latitude: pos.latitude,
            longitude: pos.longitude,
            accuracy: pos.accuracy,
            degraded: true
          };
          map?.setUserLocation(pos.latitude, pos.longitude, pos.accuracy, '当前位置（地址待确认）');
          map?.focusUser(pos.latitude, pos.longitude, 13);
          renderLocationCard();
          throw reverseError;
        }
        state.location = {
          ...address,
          latitude: pos.latitude,
          longitude: pos.longitude,
          accuracy: pos.accuracy
        };
        map?.setUserLocation(
          pos.latitude,
          pos.longitude,
          pos.accuracy,
          address.city ? `${address.city}${address.district ? ` · ${address.district}` : ''}` : '当前位置'
        );
        map?.focusUser(pos.latitude, pos.longitude, 13);
        closeSearch();
        const city = findCatalogCity(state.catalog?.cities || [], address);
        if (city && city.dishCount > 0) {
          await selectCity(city.id, { focus: false, open: true });
          // 城市面板打开后再回到设备真实坐标，而不是城市中心锚点。
          map?.focusUser(pos.latitude, pos.longitude, 13);
        } else {
          closeCityPanel();
          state.selectedCity = null;
          map?.setSelectedCity('');
        }
        renderLocationCard();
        toast(`已定位到 ${locationTitle(state.location)}`, 'success', 3200);
      } catch (error) {
        const raw = String(error?.message || '');
        const text =
          error?.code === 1 || /denied|permission/i.test(raw)
            ? '定位权限被拒绝，请手动选择省、市、区县'
            : error?.code === 3 || /timeout|超时/i.test(raw)
              ? '定位超时，请重试或手动选择位置'
              : /逆地理|解析|地址/.test(raw)
                ? `位置已取到，但${raw}；可以手动选择区县`
                : '定位失败，请手动选择省、市、区县';
        if (!pos) {
          map?.clearUserLocation();
          state.location = { error: text, degraded: true };
        } else if (!state.location?.error) {
          state.location = { ...state.location, error: text };
        }
        renderLocationCard();
        toast(text, 'error', 4200);
        void openRegionPicker();
      } finally {
        state.nearbyBusy = false;
        if (button) button.disabled = false;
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
    qsa('[data-map-source]', root).forEach((button) => {
      button.addEventListener('click', () => setSourceFilter(button.dataset.mapSource));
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
        persistView();
        closeSheet();
      }
    };
  }
};