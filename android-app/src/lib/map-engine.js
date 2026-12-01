/**
 * APP 独立中国美食地图引擎。
 *
 * 底图使用高德 GCJ-02 栅格瓦片，行政区划使用 DataV 边界，菜品标记直接按菜品
 * 经纬度锚定；同坐标自然重叠，不聚合、不避让、不改写坐标。GPS 只在显示层从
 * WGS84 转 GCJ-02。没有用静态截图冒充地图，也没有把城市中心坐标伪装成餐馆地址。
 */
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import { api } from './api.js';
import { IS_NATIVE, mediaUrl } from '../config.js';
import { sameAdminName, wgs84ToGcj02 } from './geo.js';
import { MAP_NEUTRAL, colorForCategory } from '../data/map-taxonomy.js';

const TILE_URL =
  'https://webrd0{s}.is.autonavi.com/appmaptile?lang=zh_cn&size=1&scale=1&style=8&x={x}&y={y}&z={z}';
const TILE_SUBDOMAINS = ['1', '2', '3', '4'];
const TILE_ATTRIBUTION = '底图 © 高德地图 · 行政区划 © 阿里云 DataV.GeoAtlas';

// 菜品图卡直接锚定菜品经纬度；同坐标菜品自然重叠，不做避让或聚合。
const IMAGE_STUB = 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7';
// 地图图片标记使用同一套 64px 图片容器；CSS 中的 --map-marker-size 与此保持一致。
// 9px 是图片下方的悬浮尖角，锚点落在尖角尖端，保证坐标指向图片底部而不是图片中心。
const MAP_MARKER_SIZE = 64;
const MAP_MARKER_TAIL = 9;
const MAP_MARKER_HEIGHT = MAP_MARKER_SIZE + MAP_MARKER_TAIL;
const MAP_MARKER_ANCHOR_X = MAP_MARKER_SIZE / 2;
const MAP_MARKER_ANCHOR_Y = MAP_MARKER_HEIGHT;
const MAP_MARKER_ICON_SIZE = [MAP_MARKER_SIZE, MAP_MARKER_HEIGHT];
const MAP_MARKER_ICON_ANCHOR = [MAP_MARKER_ANCHOR_X, MAP_MARKER_ANCHOR_Y];

// 视觉堆叠的屏幕距离阈值随 zoom 连续缩小；原始 LatLng 从不改写。
// 全国约 50px、省级约 38px、城市约 28px、街道约 10px，街道不再做视觉偏移。
const VISUAL_STACK_MIN_RADIUS = 10;
const VISUAL_STACK_MAX_RADIUS = 50;
const VISUAL_STACK_ZOOM_MAX = 14;

function markerFallback(symbol, className = '') {
  return `<span class="map-marker-fallback ${className}" aria-hidden="true">${symbol}</span>`;
}

function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

function hexToRgb(hex) {
  const value = String(hex || '').replace('#', '');
  if (value.length !== 6) return { r: 238, g: 231, b: 218 };
  return {
    r: parseInt(value.slice(0, 2), 16),
    g: parseInt(value.slice(2, 4), 16),
    b: parseInt(value.slice(4, 6), 16)
  };
}

function mixHex(from, to, t) {
  const a = hexToRgb(from);
  const b = hexToRgb(to);
  const ratio = clamp(Number(t) || 0, 0, 1);
  return `rgb(${Math.round(a.r + (b.r - a.r) * ratio)}, ${Math.round(a.g + (b.g - a.g) * ratio)}, ${Math.round(
    a.b + (b.b - a.b) * ratio
  )})`;
}

function countColor(color, count, maxCount) {
  if (!count) return MAP_NEUTRAL;
  const ratio = clamp(0.42 + (count / Math.max(1, maxCount)) * 0.53, 0.36, 0.95);
  return mixHex('#F1EADF', color, ratio);
}

function geometryBounds(feature) {
  const box = { minLng: Infinity, maxLng: -Infinity, minLat: Infinity, maxLat: -Infinity };
  const visit = (node) => {
    if (!Array.isArray(node)) return;
    if (typeof node[0] === 'number' && typeof node[1] === 'number') {
      box.minLng = Math.min(box.minLng, node[0]);
      box.maxLng = Math.max(box.maxLng, node[0]);
      box.minLat = Math.min(box.minLat, node[1]);
      box.maxLat = Math.max(box.maxLat, node[1]);
      return;
    }
    node.forEach(visit);
  };
  visit(feature?.geometry?.coordinates);
  return box;
}

function centerOf(feature) {
  const props = feature?.properties || {};
  if (Array.isArray(props.center) && props.center.length >= 2) return props.center;
  if (Array.isArray(props.centroid) && props.centroid.length >= 2) return props.centroid;
  const box = geometryBounds(feature);
  if (!Number.isFinite(box.minLng)) return null;
  return [(box.minLng + box.maxLng) / 2, (box.minLat + box.maxLat) / 2];
}

function levelForZoom(zoom) {
  if (zoom >= 14) return 'street';
  if (zoom >= 8.4) return 'city';
  if (zoom >= 5.4) return 'regional';
  return 'national';
}

function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}



export class ChinaMap {
  constructor(container, options = {}) {
    this.container = container;
    this.options = options;
    this.onProvince = options.onProvince || (() => {});
    this.onCity = options.onCity || (() => {});
    this.onDish = options.onDish || (() => {});
    this.onCheckin = options.onCheckin || (() => {});
    this.onView = options.onView || (() => {});
    this.catalog = null;
    this.map = null;
    this.engineEl = null;
    this.baseLayer = null;
    this.provinceLayer = null;
    this.provinceLayers = new Map();
    this.provinceLabels = null;
    this.cityGeo = null;
    this.cityLayer = null;
    this.cityLabels = null;
    this.districtLayer = null;
    this.districtAdcode = '';
    this.districtGeo = null;
    this.userLayer = null;
    this.user = null;
    this.selectedCityId = '';
    this.mode = 'cuisine';
    this.activeId = '';
    this.cityById = new Map();
    this.adminByName = new Map();
    this.adminByAdcode = new Map();
    this.adminList = [];
    this.cityMarkers = new Map();
    this.dishMarkerById = new Map();
    this.dishStackByKey = new Map();
    this.dishGroup = null;
    this.selectedDishId = '';
    // 仅用于屏幕视觉层叠：id -> { dishes, checkins, items, z }；不写回坐标。
    this.visualStackByDishId = new Map();
    this.visualStackByCheckinKey = new Map();
    this.visualZByItemKey = new Map();
    // 打卡照片是独立图层：与城市代表菜共用底图，但数据、标记和筛选完全分开。
    this.checkinGroup = null;
    this.checkinMarkerByKey = new Map();
    this.checkinStackByKey = new Map();
    this.selectedCheckinKey = '';
    this.sourceFilter = 'all';
    this.view = { lon: 104.2, lat: 35.4, zoom: 4, level: 'national', selectedCityId: '' };
    this.width = 0;
    this.height = 0;
    this.geoLoaded = false;
    this.viewFrame = 0;
    this.visualFrame = 0;
    this.tileWarning = null;
    this.attribution = null;
    this.resizeObserver = null;
    this.loadedCities = false;
    // 渐进式展示的索引：全国/省级只显示代表图，城市/街道再逐渐放开全部真实坐标。
    this.dishPositionById = new Map();
    this.dishProvinceById = new Map();
    this.catalogDishesById = new Map();
    this.provinceRepDishId = new Map();
    this.cityRepDishId = new Map();
    this.visibleDishIds = new Set();
    this.visibleCheckinKeys = new Set();
  }

  async mount() {
    this.engineEl = document.createElement('div');
    this.engineEl.className = 'map-engine map-leaflet';
    this.container.prepend(this.engineEl);
    this.container.__chinaMap = this;

    this.map = L.map(this.engineEl, {
      zoomControl: false,
      attributionControl: false,
      minZoom: 3.2,
      maxZoom: 18,
      zoomSnap: 0,
      zoomDelta: 0.5,
      wheelPxPerZoomLevel: 80,
      maxBounds: L.latLngBounds([14.5, 68], [56.5, 139]),
      maxBoundsViscosity: 0.65,
      inertia: true,
      inertiaDeceleration: 3200,
      easeLinearity: 0.25,
      worldCopyJump: false,
      doubleClickZoom: true,
      touchZoom: true,
      dragging: true,
      zoomAnimation: true,
      fadeAnimation: true,
      markerZoomAnimation: true,
      tap: false
    });
    this.map.setView([35.4, 104.2], 4, { animate: false });

    this.baseLayer = L.tileLayer(TILE_URL, {
      subdomains: TILE_SUBDOMAINS,
      minZoom: 3,
      maxZoom: 18,
      maxNativeZoom: 18,
      attribution: TILE_ATTRIBUTION,
      updateWhenIdle: false,
      keepBuffer: 4,
      className: 'map-base-tiles'
    }).addTo(this.map);
    this.baseLayer.on('tileerror', () => this.showTileWarning());
    this.baseLayer.on('tileload', () => this.hideTileWarning());

    this.attribution = document.createElement('div');
    this.attribution.className = 'map-attribution';
    this.attribution.textContent = TILE_ATTRIBUTION;
    this.container.append(this.attribution);

    this.userLayer = L.layerGroup().addTo(this.map);
    this.map.on('move zoom resize', () => this.scheduleView());
    // 缩放过程中只重算视觉层叠位置，不增删图层、不改 LatLng；避免整张地图重建。
    this.map.on('zoom', () => this.scheduleVisualStacks());
    this.map.on('zoomend moveend', () => this.updateZoomLayers());

    this.resizeObserver = new ResizeObserver(() => this.resize());
    this.resizeObserver.observe(this.container);
    this.resize();
  }

  async load(url = '/map/china-provinces.json') {
    const res = await fetch(url, { cache: 'force-cache' });
    if (!res.ok) throw new Error(`地图边界加载失败（HTTP ${res.status}）`);
    const geo = await res.json();
    if (!geo || !Array.isArray(geo.features)) throw new Error('地图边界数据格式不正确');
    this.geo = geo;
    this.features = geo.features.filter((feature) => feature?.geometry && feature?.properties?.name);
    this.buildProvinceLayer();
    this.fitHome(false);
    this.geoLoaded = true;
    this.updateZoomLayers();
    void this.loadAdminCities();
  }

  buildProvinceLayer() {
    if (this.provinceLayer) this.map.removeLayer(this.provinceLayer);
    this.provinceLayers.clear();
    this.provinceLayer = L.geoJSON(this.geo, {
      pane: 'overlayPane',
      style: (feature) => this.provinceStyle(feature),
      onEachFeature: (feature, layer) => {
        const code = String(feature.properties.adcode || '');
        if (code === '100000_JD') return;
        this.provinceLayers.set(code, layer);
        layer.on('add', () => layer.getElement()?.setAttribute('data-adcode', code));
        layer.on('click', () => {
          // 城市/街区层级下省级面仍然铺在底层，双击、拖拽落点不应被误判为“选省份”。
          if (this.map.getZoom() >= 7.4) return;
          this.onProvince(code, feature);
        });
      }
    }).addTo(this.map);
    this.buildProvinceLabels();
  }

  provinceStyle(feature) {
    const code = String(feature?.properties?.adcode || '');
    if (code === '100000_JD') {
      return { color: '#b89a63', weight: 1.2, dashArray: '3 3', fill: false, interactive: false };
    }
    const total = Number(feature?.properties?.adcode ? this.provinceTotal(code) : 0);
    const fill = total ? this.provinceColor(code) : MAP_NEUTRAL;
    const zoom = this.map?.getZoom() || 4;
    const opacity = zoom >= 8.4 ? 0.08 : zoom >= 6.8 ? 0.18 : 0.52;
    return {
      className: 'map-province',
      color: 'rgba(255, 254, 250, 0.95)',
      weight: zoom >= 8.4 ? 0.5 : 1,
      fillColor: fill,
      fillOpacity: opacity,
      lineJoin: 'round'
    };
  }

  provinceData(code) {
    return this.catalog?.distribution?.[this.mode]?.[code] || { total: 0, counts: {} };
  }

  provinceTotal(code) {
    return Number(this.provinceData(code).total) || 0;
  }

  provinceColor(code) {
    const data = this.provinceData(code);
    const counts = data.counts || {};
    let max = 0;
    let dominant = '';
    for (const [id, count] of Object.entries(counts)) {
      if (count > max) {
        max = count;
        dominant = id;
      }
    }
    if (this.activeId) {
      const count = Number(counts[this.activeId]) || 0;
      return countColor(
        colorForCategory(this.mode, this.activeId),
        count,
        max || count
      );
    }
    if (!dominant) return MAP_NEUTRAL;
    return countColor(colorForCategory(this.mode, dominant), max, max);
  }

  applyProvinceStyles() {
    if (!this.provinceLayer) return;
    this.provinceLayer.eachLayer((layer) => {
      if (!layer.feature) return;
      layer.setStyle(this.provinceStyle(layer.feature));
    });
    this.buildProvinceLabels();
  }

  buildProvinceLabels() {
    if (this.provinceLabels) this.map.removeLayer(this.provinceLabels);
    this.provinceLabels = L.layerGroup();
    for (const feature of this.features) {
      if (String(feature.properties.adcode || '') === '100000_JD') continue;
      const point = centerOf(feature);
      if (!point) continue;
      const label = String(feature.properties.shortName || feature.properties.name || '').replace(
        /(省|市|自治区|特别行政区)$/g,
        ''
      );
      const marker = L.marker([point[1], point[0]], {
        icon: L.divIcon({
          className: 'map-geo-label-wrap',
          html: `<span class="map-geo-label">${escapeHtml(label)}</span>`,
          iconSize: [42, 16],
          iconAnchor: [21, 8]
        }),
        interactive: false,
        keyboard: false,
        zIndexOffset: -100
      });
      this.provinceLabels.addLayer(marker);
    }
    if (this.map.getZoom() < 6.4) this.provinceLabels.addTo(this.map);
  }

  async loadAdminCities() {
    if (this.loadedCities) return;
    this.loadedCities = true;
    try {
      const res = await fetch('/map/china-cities.json', { cache: 'force-cache' });
      if (!res.ok) return;
      this.cityGeo = await res.json();
      for (const feature of this.cityGeo.features || []) {
        const props = feature.properties || {};
        if (props.adcode) this.adminByAdcode.set(String(props.adcode), feature);
        if (props.name) {
          const key = `${props.provinceName || ''}|${props.name}`;
          this.adminByName.set(key, feature);
          this.adminList.push(feature);
        }
      }
      this.cityLayer = L.geoJSON(this.cityGeo, {
        pane: 'overlayPane',
        style: (feature) => ({
          className: 'map-city-boundary',
          color: this.selectedCityId && this.cityOfFeature(feature)?.id === this.selectedCityId
            ? 'rgba(185, 65, 50, 0.48)'
            : 'rgba(117, 92, 62, 0.34)',
          weight: 0.55,
          fill: false,
          interactive: true
        }),
        interactive: true,
        onEachFeature: (feature, layer) => {
          layer.on('click', () => {
            if (this.map.getZoom() < 5.2) return;
            const city = this.cityOfFeature(feature);
            if (city) this.onCity(city.id);
          });
        }
      });
      this.updateZoomLayers();
    } catch {
      /* 市级边界加载失败时仍保留省级地图和菜品图层 */
    }
  }

  cityOfFeature(feature) {
    const props = feature?.properties || {};
    return (
      this.catalog?.cities?.find(
        (city) =>
          (props.adcode && city.adcode && String(city.adcode) === String(props.adcode)) ||
          (sameAdminName(city.name, props.name) &&
            (!city.provinceName || !props.provinceName || sameAdminName(city.provinceName, props.provinceName)))
      ) || null
    );
  }

  async ensureDistricts(city) {
    if (!city || !this.map) return;
    const adcode = this.adcodeForCity(city);
    if (!adcode || adcode === this.districtAdcode) return;
    this.districtAdcode = adcode;
    let geo = null;
    try {
      geo = await api.map.districts(adcode);
    } catch {
      try {
        const res = await fetch(`/map/districts/${adcode}.json`, { cache: 'force-cache' });
        if (res.ok) geo = await res.json();
      } catch {
        geo = null;
      }
    }
    if (!geo || !Array.isArray(geo.features) || this.districtAdcode !== adcode) return;
    if (this.districtLayer) this.map.removeLayer(this.districtLayer);
    this.districtLayer = L.geoJSON(geo, {
      pane: 'overlayPane',
      style: () => ({
        className: 'map-district-boundary',
        color: 'rgba(185, 65, 50, 0.36)',
        weight: 0.7,
        dashArray: '3 3',
        fill: false,
        interactive: false
      }),
      onEachFeature: (feature, layer) => {
        const point = centerOf(feature);
        if (point) {
          layer.bindTooltip(String(feature.properties?.name || '').replace(/区$|县$|市$/g, ''), {
            permanent: true,
            direction: 'center',
            className: 'map-district-label',
            opacity: 0.8
          });
        }
      },
      interactive: false
    });
    this.districtGeo = geo;
    if (this.map.getZoom() >= 8.4) this.districtLayer.addTo(this.map);
  }

  adcodeForCity(city) {
    if (city?.adcode) return String(city.adcode);
    const province = city?.provinceName || '';
    const name = city?.name || '';
    const exact = this.adminByName.get(`${province}|${name}`) || this.adminByName.get(`${province}市|${name}市`);
    if (exact?.properties?.adcode) return String(exact.properties.adcode);
    const match = this.adminList.find((feature) => {
      const props = feature.properties || {};
      return (
        sameAdminName(props.name, name) &&
        (!province || !props.provinceName || sameAdminName(props.provinceName, province))
      );
    });
    return String(match?.properties?.adcode || '');
  }

  fitHome(animate = true) {
    if (!this.map) return;
    const bounds = L.latLngBounds([17.2, 73.2], [53.8, 135.2]);
    this.map.fitBounds(bounds, { padding: [8, 8], animate, maxZoom: 4.8 });
  }

  setCatalog(catalog) {
    this.catalog = catalog;
    this.cityById = new Map((catalog?.cities || []).map((city) => [city.id, city]));
    this.applyProvinceStyles();
    this.buildDishMarkers();
    this.updateZoomLayers();
  }

  filteredDishes(cityId = '') {
    const dishes = this.catalog?.dishes || [];
    return dishes.filter((dish) => {
      if (cityId && dish.cityId !== cityId) return false;
      if (!this.activeId) return true;
      return this.mode === 'taste'
        ? (dish.tastes || []).includes(this.activeId)
        : dish.cuisine === this.activeId;
    });
  }

  dishImageTag(dish, alt = '') {
    const fallback = markerFallback('食', 'map-dish-marker__empty');
    const resolved = mediaUrl(dish?.image);
    if (!resolved) return fallback;
    // 原生包从 https://localhost 读不到 /dishes，必须走 API 域名 + CapacitorHttp 桥接。
    const bridgeNative = IS_NATIVE && /^http:\/\//i.test(resolved);
    const initial = bridgeNative ? IMAGE_STUB : resolved;
    return `${fallback}<img src="${escapeHtml(initial)}" alt="${escapeHtml(alt || dish?.name || '')}" loading="lazy" decoding="async" data-fs-name="${escapeHtml(dish?.name || '中国菜')}"${bridgeNative ? ' data-fs-native="1"' : ''} data-fs-src="${escapeHtml(resolved)}" />`;
  }

  dishPosition(dish) {
    const city = this.cityById.get(dish?.cityId);
    const coord = Array.isArray(dish?.coord) ? dish.coord : city?.coord;
    if (!Array.isArray(coord) || coord.length < 2) return null;
    const lng = Number(coord[0]);
    const lat = Number(coord[1]);
    if (!Number.isFinite(lng) || !Number.isFinite(lat)) return null;
    return { lng, lat, key: `${lat.toFixed(6)},${lng.toFixed(6)}` };
  }

  dishMarkerId(dish) {
    // 图片实例由“菜品 + 城市”共同决定：同一道省代表菜可以服务多个城市，
    // 但每个城市是一张独立图卡，不能共用一个 dishId 键。
    return String(dish?.markerId || `${dish?.id || 'dish'}@${dish?.cityId || 'unplaced'}`);
  }

  dishProvinceKey(dish) {
    const city = this.cityById.get(dish?.cityId);
    const provinceId = String(dish?.provinceId || city?.provinceId || '').trim();
    if (provinceId) return `id:${provinceId}`;
    const provinceName = String(dish?.provinceName || city?.provinceName || '').trim();
    return provinceName ? `name:${provinceName}` : 'id:unknown';
  }

  /**
   * 代表图优先级只在内存里参与筛选，不会写回菜品记录，也不会改坐标。
   * 有图、城市专属、城市菜量更大、公开打卡更多的菜品优先，平票保持目录顺序。
   */
  dishPriorityScore(dish) {
    const city = this.cityById.get(dish?.cityId);
    let score = 0;
    if (dish?.image) score += 12;
    if (dish?.coverageScope === 'city' || dish?.coverageKind === 'city') score += 4;
    // 全国视角优先保留直辖市/省级门户，不能被邻近省份的“菜多”完全挤掉。
    if (['beijing', 'tianjin', 'shanghai', 'chongqing'].includes(String(dish?.cityId))) score += 10;
    score += Math.min(Number(city?.dishCount) || 0, 16);
    score += Math.min(Number(city?.checkinCount) || 0, 6);
    if (dish?.coordSource === 'city-center') score += 1;
    return score;
  }

  /**
   * 建立三层索引：全国=每省一张代表图，省级=每城一张代表图，城市/街道=显示
   * 当前视野内全部真实坐标记录。索引只保存 id，不复制、不删除菜品数据。
   */
  buildVisibilityIndex() {
    const positions = new Map();
    const provinces = new Map();
    const dishes = new Map();
    const bestProvince = new Map();
    const bestCity = new Map();
    for (const dish of this.filteredDishes()) {
      const position = this.dishPosition(dish);
      if (!position) continue;
      const dishId = this.dishMarkerId(dish);
      const provinceKey = this.dishProvinceKey(dish);
      const cityKey = String(dish.cityId || dish.cityName || '');
      const score = this.dishPriorityScore(dish);
      positions.set(dishId, position);
      provinces.set(dishId, provinceKey);
      dishes.set(dishId, dish);
      const provinceBest = bestProvince.get(provinceKey);
      if (!provinceBest || score > provinceBest.score) {
        bestProvince.set(provinceKey, { id: dishId, score });
      }
      if (cityKey) {
        const cityBest = bestCity.get(cityKey);
        if (!cityBest || score > cityBest.score) bestCity.set(cityKey, { id: dishId, score });
      }
    }
    this.dishPositionById = positions;
    this.dishProvinceById = provinces;
    this.catalogDishesById = dishes;
    this.provinceRepDishId = new Map([...bestProvince].map(([key, entry]) => [key, entry.id]));
    this.cityRepDishId = new Map([...bestCity].map(([key, entry]) => [key, entry.id]));
  }

  /**
   * 所有层级都把当前视野内的严格代表菜交给视觉堆叠层。
   *
   * 不再是“全国每省一张、省级每城一张”的硬筛选：全国也保留所有唯一代表，
   * 由屏幕距离决定哪些图片叠成一叠；放大后同一批 marker 按原始 LatLng 散开。
   * 坐标不改、记录不合并，隐藏记录仍保留在 catalog / marker map 中。
   */
  selectNationalDishes(bounds) {
    const selectedIds = new Set();
    for (const [dishId, position] of this.dishPositionById) {
      if (bounds.contains([position.lat, position.lng])) selectedIds.add(dishId);
    }
    return selectedIds;
  }

  visibleDishIdsForLevel(level, bounds) {
    // 全国/省级/城市/街道的差异由视觉堆叠半径和打卡图层控制；
    // 代表菜本身不因 zoom 被删掉，避免缩小时数据消失。
    const ids = new Set();
    for (const [dishId, position] of this.dishPositionById) {
      if (bounds.contains([position.lat, position.lng])) ids.add(dishId);
    }
    return ids;
  }

  visibleCheckinKeysForLevel(level, bounds) {
    const keys = new Set();
    // 明确切到“用户打卡”来源时，任何层级都让用户看到当前视野内的打卡。
    // 混合展示时，全国/省级先保持画面简洁，城市/街道再逐步加入打卡照片。
    if (this.sourceFilter !== 'checkin' && level !== 'city' && level !== 'street') return keys;
    for (const [key, marker] of this.checkinMarkerByKey) {
      const point = marker.getLatLng?.();
      if (point && bounds.contains(point)) keys.add(key);
    }
    return keys;
  }

  syncMarkerVisibility(group, markerMap, visibleIds) {
    if (!group) return;
    for (const [id, marker] of markerMap) {
      const shouldShow = visibleIds.has(id);
      const isShown = group.hasLayer(marker);
      if (shouldShow && !isShown) group.addLayer(marker);
      else if (!shouldShow && isShown) group.removeLayer(marker);
    }
  }

  /** 视觉堆叠半径：随 zoom 连续缩小，14 级后只保留真实同位重叠。 */
  visualStackRadius() {
    const zoom = Number(this.map?.getZoom?.() ?? 4);
    const scale = clamp((VISUAL_STACK_ZOOM_MAX - zoom) / (VISUAL_STACK_ZOOM_MAX - 4), 0, 1);
    return VISUAL_STACK_MIN_RADIUS + (VISUAL_STACK_MAX_RADIUS - VISUAL_STACK_MIN_RADIUS) * scale;
  }

  visualStackOffset(rank, count) {
    if (count < 2) return { x: 0, y: 0 };
    const zoom = Number(this.map?.getZoom?.() ?? 4);
    const scale = clamp((VISUAL_STACK_ZOOM_MAX - zoom) / (VISUAL_STACK_ZOOM_MAX - 4), 0, 1);
    const step = Math.round(scale * 5);
    if (!step) return { x: 0, y: 0 };
    const index = Math.min(rank, 7);
    return { x: index * step, y: -index * Math.max(1, Math.round(step * 0.6)) };
  }

  setStackBadge(node, count, kind) {
    if (!node) return;
    const selector = kind === 'checkin' ? '.map-checkin-marker__count' : '.map-dish-marker__count';
    let badge = node.querySelector(selector);
    if (Number(count) <= 1) {
      if (badge) badge.remove();
      return;
    }
    if (!badge) {
      badge = document.createElement('span');
      badge.className = kind === 'checkin' ? 'map-checkin-marker__count' : 'map-dish-marker__count';
      node.appendChild(badge);
    }
    badge.textContent = String(Number(count));
    badge.title = kind === 'checkin' ? `视觉堆叠 ${Number(count)} 张打卡照片` : `视觉堆叠 ${Number(count)} 道菜`;
    badge.setAttribute('aria-label', badge.title);
  }

  resetVisualStackItem(item) {
    const node = item?.node;
    if (!node) return;
    node.style.transform = '';
    node.style.willChange = '';
    node.classList.remove('is-visually-stacked');
    node.removeAttribute('data-visual-stack');
    this.setStackBadge(node, item.relatedCount, item.kind);
  }

  /**
   * 只计算“屏幕上靠得多近”，不修改 marker.getLatLng()。
   * 同一组图仍保留各自原始坐标、各自 DOM、各自点击目标和各自详情。
   */
  applyVisualStacks(level = 'national') {
    if (!this.map) return;
    this.visualStackByDishId.clear();
    this.visualStackByCheckinKey.clear();
    this.visualZByItemKey.clear();

    const items = [];
    for (const dishId of this.visibleDishIds || []) {
      const marker = this.dishMarkerById.get(dishId);
      const point = marker?.getLatLng?.();
      if (!marker || !point) continue;
      items.push({
        kind: 'dish',
        id: dishId,
        itemKey: `dish:${dishId}`,
        marker,
        point: this.map.latLngToContainerPoint(point),
        coordKey: `${point.lat.toFixed(6)},${point.lng.toFixed(6)}`,
        dish: this.catalogDishesById.get(dishId) || marker.options?.dish,
        relatedCount: Number(marker.options?.relatedCount) || 1,
        node: marker.getElement()?.querySelector?.('.map-dish-marker') || null
      });
    }
    for (const key of this.visibleCheckinKeys || []) {
      const marker = this.checkinMarkerByKey.get(key);
      const point = marker?.getLatLng?.();
      if (!marker || !point) continue;
      items.push({
        kind: 'checkin',
        id: key,
        itemKey: `checkin:${key}`,
        marker,
        point: this.map.latLngToContainerPoint(point),
        coordKey: `${point.lat.toFixed(6)},${point.lng.toFixed(6)}`,
        checkinEntry: marker.options?.checkinEntry,
        relatedCount: Number(marker.options?.relatedCount) || 1,
        node: marker.getElement()?.querySelector?.('.map-checkin-marker') || null
      });
    }

    for (const item of items) this.resetVisualStackItem(item);

    const radius = this.visualStackRadius();
    // 先按真实坐标做“同位组”，保证同一城市中心的全部记录永远在同一组；
    // 再只在组锚点 radius 内合并邻近组，且限制合并后的视觉数量。
    // 不用并查集链式扩张，避免全国视图把 70 多张图吸成一个巨堆。
    const exactGroups = new Map();
    for (const item of items) {
      const group = exactGroups.get(item.coordKey) || [];
      group.push(item);
      exactGroups.set(item.coordKey, group);
    }
    const exactGroupList = [...exactGroups.values()].sort((a, b) => {
      const aSelected = a.some((item) => (item.kind === 'dish' && item.id === this.selectedDishId) || (item.kind === 'checkin' && item.id === this.selectedCheckinKey));
      const bSelected = b.some((item) => (item.kind === 'dish' && item.id === this.selectedDishId) || (item.kind === 'checkin' && item.id === this.selectedCheckinKey));
      if (aSelected !== bSelected) return aSelected ? -1 : 1;
      return a[0].itemKey.localeCompare(b[0].itemKey);
    });
    const maxVisualGroupSize = 12;
    const groups = [];
    for (const exactGroup of exactGroupList) {
      const anchor = exactGroup[0].point;
      let best = null;
      let bestDistance = Infinity;
      for (const group of groups) {
        if (group.items.length + exactGroup.length > maxVisualGroupSize) continue;
        const dx = anchor.x - group.anchor.x;
        const dy = anchor.y - group.anchor.y;
        const distance = dx * dx + dy * dy;
        if (distance <= radius * radius && distance < bestDistance) {
          best = group;
          bestDistance = distance;
        }
      }
      if (best) {
        best.items.push(...exactGroup);
      } else {
        groups.push({ anchor, items: exactGroup.slice() });
      }
    }

    for (const visualGroup of groups) {
      const group = visualGroup.items;
      if (group.length < 2) continue;
      const ordered = group.slice().sort((a, b) => {
        const aSelected = (a.kind === 'dish' && a.id === this.selectedDishId) || (a.kind === 'checkin' && a.id === this.selectedCheckinKey);
        const bSelected = (b.kind === 'dish' && b.id === this.selectedDishId) || (b.kind === 'checkin' && b.id === this.selectedCheckinKey);
        if (aSelected !== bSelected) return aSelected ? -1 : 1;
        return a.itemKey.localeCompare(b.itemKey);
      });
      const dishes = ordered.filter((item) => item.kind === 'dish').map((item) => item.dish).filter(Boolean);
      const checkins = ordered.filter((item) => item.kind === 'checkin').map((item) => item.checkinEntry).filter(Boolean);
      ordered.forEach((item, rank) => {
        const offset = this.visualStackOffset(rank, ordered.length);
        if (item.node) {
          item.node.style.transform = offset.x || offset.y ? `translate3d(${offset.x}px, ${offset.y}px, 0)` : '';
          item.node.style.willChange = offset.x || offset.y ? 'transform' : '';
          item.node.classList.toggle('is-visually-stacked', ordered.length > 1);
          item.node.dataset.visualStack = String(ordered.length);
          this.setStackBadge(item.node, ordered.length, item.kind);
        }
        const z = 300 + (ordered.length - rank) * 5;
        item.marker.setZIndexOffset(z);
        this.visualZByItemKey.set(item.itemKey, z);
        const stack = { dishes, checkins, items: ordered, count: ordered.length };
        if (item.kind === 'dish') this.visualStackByDishId.set(item.id, stack);
        else this.visualStackByCheckinKey.set(item.id, stack);
      });
    }

    // 单张图也记录自己的 stack，方便点击路径统一读取；不产生视觉偏移。
    for (const item of items) {
      if (this.visualZByItemKey.has(item.itemKey)) continue;
      const stack = {
        dishes: item.kind === 'dish' ? [item.dish].filter(Boolean) : [],
        checkins: item.kind === 'checkin' ? [item.checkinEntry].filter(Boolean) : [],
        items: [item],
        count: 1
      };
      if (item.kind === 'dish') this.visualStackByDishId.set(item.id, stack);
      else this.visualStackByCheckinKey.set(item.id, stack);
    }
  }

  scheduleVisualStacks() {
    if (this.visualFrame) return;
    this.visualFrame = requestAnimationFrame(() => {
      this.visualFrame = 0;
      if (!this.map) return;
      this.applyVisualStacks(levelForZoom(this.map.getZoom()));
      this.refreshMarkerSelection();
    });
  }

  /**
   * marker 被移出再放回时，DOM 会重新按 icon 模板渲染；这里补回当前选中态，
   * 避免放大/缩小后已选图卡失去描边。视觉堆叠的 z-index 也在这里保留。
   */
  refreshMarkerSelection() {
    for (const [id, marker] of this.dishMarkerById) {
      const node = marker.getElement()?.querySelector?.('.map-dish-marker');
      if (node) node.classList.toggle('is-selected', id === this.selectedDishId);
      marker.setZIndexOffset(id === this.selectedDishId ? 900 : this.visualZByItemKey.get(`dish:${id}`) || 0);
    }
    for (const [id, marker] of this.checkinMarkerByKey) {
      const node = marker.getElement()?.querySelector?.('.map-checkin-marker');
      if (node) node.classList.toggle('is-selected', id === this.selectedCheckinKey);
      marker.setZIndexOffset(id === this.selectedCheckinKey ? 920 : this.visualZByItemKey.get(`checkin:${id}`) || 0);
    }
  }

  /**
   * 在缩放/拖动结束后更新可见集合。只做图层增删，不销毁 marker、不改坐标、
   * 不聚合、不避让；隐藏的记录仍完整保留在 dishMarkerById / catalog 中。
   */
  updateVisibleMarkers() {
    if (!this.map) return;
    const level = levelForZoom(this.map.getZoom());
    if (this.engineEl) this.engineEl.dataset.mapLevel = level;
    const bounds = this.map.getBounds().pad(0.035);
    const dishIds = this.visibleDishIdsForLevel(level, bounds);
    const checkinKeys = this.visibleCheckinKeysForLevel(level, bounds);
    this.syncMarkerVisibility(this.dishGroup, this.dishMarkerById, dishIds);
    this.syncMarkerVisibility(this.checkinGroup, this.checkinMarkerByKey, checkinKeys);
    this.visibleDishIds = dishIds;
    this.visibleCheckinKeys = checkinKeys;
    this.applyVisualStacks(level);
    this.refreshMarkerSelection();
  }

  /**
   * 图片失败时隐藏破图图标，露出背后同尺寸的“食/足迹”占位；
   * 只改变可见性，不改变容器尺寸或 marker 锚点。
   */
  bindMarkerImageFallback(marker) {
    marker.on('add', () => {
      const img = marker.getElement()?.querySelector?.('img');
      if (!img || img.dataset.mapFallbackBound === '1') return;
      img.dataset.mapFallbackBound = '1';
      const fail = () => img.classList.add('is-image-failed');
      if (img.complete && img.naturalWidth === 0) fail();
      img.addEventListener('error', fail, { once: true });
    });
  }

  dishMarkerHtml(dish, relatedCount = 1) {
    const img = this.dishImageTag(dish);
    const count = Number(relatedCount) > 1
      ? `<span class="map-dish-marker__count" title="同坐标共 ${Number(relatedCount)} 道菜">${Number(relatedCount)}</span>`
      : '';
    const countLabel = Number(relatedCount) > 1 ? `，同坐标共 ${Number(relatedCount)} 道菜` : '';
    const markerId = this.dishMarkerId(dish);
    return `<span class="map-dish-marker ${this.selectedDishId === markerId ? 'is-selected' : ''}" data-dish-id="${escapeHtml(dish.id)}" data-marker-id="${escapeHtml(markerId)}" data-city-id="${escapeHtml(dish.cityId || '')}" data-source="dish" data-coordinate-source="${escapeHtml(dish.coordSource || '')}" data-related-count="${Number(relatedCount)}" role="button" aria-label="${escapeHtml(`${dish.name} · ${dish.cityName || ''}${countLabel}，打开菜品信息`)}" title="${escapeHtml(`${dish.name} · ${dish.cityName || ''}`)}">
      ${img}${count}<span class="map-dish-marker__caption">${escapeHtml(dish.name)}</span>
    </span>`;
  }

  buildDishMarkers() {
    if (!this.map) return;
    if (this.dishGroup) this.map.removeLayer(this.dishGroup);
    this.dishMarkerById.clear();
    this.dishStackByKey.clear();
    this.dishGroup = L.layerGroup();

    // 先建立坐标与同坐标堆叠关系，再把数量写进图卡；不移动任何一条记录。
    const entries = [];
    for (const dish of this.filteredDishes()) {
      const position = this.dishPosition(dish);
      if (!position) continue;
      entries.push({ dish, position });
      const stack = this.dishStackByKey.get(position.key) || [];
      stack.push(dish);
      this.dishStackByKey.set(position.key, stack);
    }
    this.buildVisibilityIndex();

    for (const { dish, position } of entries) {
      const relatedCount = this.dishStackByKey.get(position.key)?.length || 1;
      const marker = L.marker([position.lat, position.lng], {
        icon: L.divIcon({
          className: 'map-dish-marker-wrap',
          html: this.dishMarkerHtml(dish, relatedCount),
          iconSize: MAP_MARKER_ICON_SIZE,
          iconAnchor: MAP_MARKER_ICON_ANCHOR
        }),
        riseOnHover: true,
        keyboard: true
      });
      this.bindMarkerImageFallback(marker);
      const markerId = this.dishMarkerId(dish);
      marker.options.dish = dish;
      marker.options.markerId = markerId;
      marker.options.positionKey = position.key;
      marker.options.relatedCount = relatedCount;
      marker.on('click', () => {
        const visual = this.visualStackByDishId.get(markerId);
        const samePosition = visual?.dishes?.length
          ? visual.dishes
          : this.dishStackByKey.get(position.key) || [dish];
        const stackCheckins = visual?.checkins || [];
        this.selectDish(markerId);
        this.onDish(dish.id, dish, samePosition, stackCheckins);
      });
      this.dishMarkerById.set(markerId, marker);
      // 先不挂载，交给 updateVisibleMarkers 只把当前层级需要的图卡放进 DOM。
    }
    // 全部 marker 保留在内存；按缩放级别只把当前层级需要的那部分挂到图层上。
    if (this.sourceFilter !== 'checkin' && !this.map.hasLayer(this.dishGroup)) {
      this.dishGroup.addTo(this.map);
    }
    this.applySourceFilter();
    this.updateVisibleMarkers();
  }

  /**
   * 用户打卡照片图层。
   *
   * 每条照片都是独立 marker，锚点就是打卡保存的坐标；多图打卡共用同一坐标，
   * 因此自然重叠，不聚合、不避让。全国/省级先隐藏，城市/街道层级按真实坐标
   * 进入视野后显示；城市级打卡由服务端给出城市中心坐标，并明确标记为近似位置。
   */
  setCheckins(items = []) {
    if (!this.map) return;
    if (this.checkinGroup) this.map.removeLayer(this.checkinGroup);
    this.checkinMarkerByKey.clear();
    this.checkinStackByKey.clear();
    this.checkinGroup = L.layerGroup();
    const list = Array.isArray(items) ? items : [];
    const entries = [];

    for (const checkin of list) {
      const position = this.checkinPosition(checkin);
      if (!position) continue;
      const photos = Array.isArray(checkin.photos) ? checkin.photos.filter(Boolean) : [];
      photos.forEach((photo, photoIndex) => {
        const key = `${checkin.id}:${photoIndex}`;
        const entry = { checkin, photo, photoIndex, key, positionKey: position.key };
        entries.push(entry);
        const stack = this.checkinStackByKey.get(position.key) || [];
        stack.push(entry);
        this.checkinStackByKey.set(position.key, stack);
      });
    }

    for (const entry of entries) {
      const relatedCount = this.checkinStackByKey.get(entry.positionKey)?.length || 1;
      const position = this.checkinPosition(entry.checkin);
      if (!position) continue;
      const marker = L.marker([position.lat, position.lng], {
        icon: L.divIcon({
          className: 'map-checkin-marker-wrap',
          html: this.checkinMarkerHtml(entry, relatedCount),
          iconSize: MAP_MARKER_ICON_SIZE,
          iconAnchor: MAP_MARKER_ICON_ANCHOR
        }),
        riseOnHover: true,
        keyboard: true
      });
      this.bindMarkerImageFallback(marker);
      marker.options.checkin = entry.checkin;
      marker.options.checkinEntry = entry;
      marker.options.positionKey = entry.positionKey;
      marker.options.relatedCount = relatedCount;
      marker.on('click', () => {
        const visual = this.visualStackByCheckinKey.get(entry.key);
        const samePosition = visual?.checkins?.length
          ? visual.checkins
          : this.checkinStackByKey.get(entry.positionKey) || [entry];
        const stackDishes = visual?.dishes || [];
        this.selectCheckin(entry.key);
        this.onCheckin(entry, samePosition, stackDishes);
      });
      this.checkinMarkerByKey.set(entry.key, marker);
      // 与菜品图卡一样，只在当前缩放/视野需要时挂载，避免一次性加载所有照片。
    }
    if (this.sourceFilter !== 'dish') this.checkinGroup.addTo(this.map);
    this.applySourceFilter();
    this.updateVisibleMarkers();
  }

  checkinPosition(checkin) {
    const lng = Number(checkin?.mapLng);
    const lat = Number(checkin?.mapLat);
    if (!Number.isFinite(lng) || !Number.isFinite(lat)) return null;
    return { lng, lat, key: `${lat.toFixed(6)},${lng.toFixed(6)}` };
  }

  checkinImageTag(photo, alt = '') {
    const fallback = markerFallback('足迹', 'map-checkin-marker__empty');
    const resolved = mediaUrl(photo);
    if (!resolved) return fallback;
    const bridgeNative = IS_NATIVE && /^http:\/\//i.test(resolved);
    const initial = bridgeNative ? IMAGE_STUB : resolved;
    return `${fallback}<img src="${escapeHtml(initial)}" alt="${escapeHtml(alt || '打卡照片')}" loading="lazy" decoding="async" data-fs-name="${escapeHtml(alt || '打卡照片')}"${bridgeNative ? ' data-fs-native="1"' : ''} data-fs-src="${escapeHtml(resolved)}" />`;
  }

  checkinMarkerHtml(entry, relatedCount = 1) {
    const checkin = entry.checkin;
    const approx = checkin.locationPrecision !== 'exact';
    const title = checkin.dish?.name || checkin.cityName || '美食打卡';
    const author = checkin.author?.name || '食客';
    const label = `${author} 在${checkin.cityName || '这里'}打卡${checkin.dish?.name ? ` · ${checkin.dish.name}` : ''}${approx ? '（大致位置）' : ''}`;
    const selected = this.selectedCheckinKey === entry.key ? ' is-selected' : '';
    const img = this.checkinImageTag(entry.photo, `${title} 打卡照片`);
    const count = Number(relatedCount) > 1
      ? `<span class="map-checkin-marker__count" title="同坐标共 ${Number(relatedCount)} 张打卡照片">${Number(relatedCount)}</span>`
      : '';
    return `<span class="map-checkin-marker${selected}" data-checkin-id="${escapeHtml(checkin.id)}" data-photo-index="${entry.photoIndex}" data-source="checkin" data-related-count="${Number(relatedCount)}" role="button" aria-label="${escapeHtml(label)}" title="${escapeHtml(label)}">
      ${img}${count}<span class="map-checkin-marker__badge">${approx ? '大致位置' : '用户打卡'}</span><span class="map-checkin-marker__caption">${escapeHtml(title)}</span>
    </span>`;
  }

  /**
   * 只切换图层可见性，绝不修改任何 marker 的坐标或堆叠关系。
   * all = 城市代表菜 + 用户打卡；dish / checkin 为单一来源。
   */
  setSourceFilter(source = 'all') {
    this.sourceFilter = ['all', 'dish', 'checkin'].includes(source) ? source : 'all';
    this.applySourceFilter();
    this.updateVisibleMarkers();
  }

  applySourceFilter() {
    if (!this.map) return;
    const showDish = this.sourceFilter !== 'checkin';
    const showCheckin = this.sourceFilter !== 'dish';
    if (this.dishGroup) {
      if (showDish && !this.map.hasLayer(this.dishGroup)) this.dishGroup.addTo(this.map);
      if (!showDish && this.map.hasLayer(this.dishGroup)) this.map.removeLayer(this.dishGroup);
    }
    if (this.checkinGroup) {
      if (showCheckin && !this.map.hasLayer(this.checkinGroup)) this.checkinGroup.addTo(this.map);
      if (!showCheckin && this.map.hasLayer(this.checkinGroup)) this.map.removeLayer(this.checkinGroup);
    }
  }

  selectCheckin(key) {
    this.selectedCheckinKey = key || '';
    for (const [id, marker] of this.checkinMarkerByKey) {
      const node = marker.getElement()?.querySelector?.('.map-checkin-marker');
      if (node) node.classList.toggle('is-selected', id === this.selectedCheckinKey);
      marker.setZIndexOffset(id === this.selectedCheckinKey ? 920 : this.visualZByItemKey.get(`checkin:${id}`) || 0);
    }
    if (this.selectedCheckinKey && this.selectedDishId) this.selectDish('');
  }

  selectDish(markerId) {
    let key = String(markerId || '');
    // 兼容旧调用（传纯 dishId）：优先按 markerId 精确匹配，找不到再回退到
    // 该菜品的第一个城市图卡；新代码应始终传 markerId。
    if (key && !this.dishMarkerById.has(key)) {
      const match = [...this.dishMarkerById.keys()].find((candidate) => candidate.startsWith(`${key}@`));
      if (match) key = match;
    }
    this.selectedDishId = key;
    for (const [id, marker] of this.dishMarkerById) {
      const node = marker.getElement()?.querySelector?.('.map-dish-marker');
      if (node) node.classList.toggle('is-selected', id === this.selectedDishId);
      marker.setZIndexOffset(id === this.selectedDishId ? 900 : this.visualZByItemKey.get(`dish:${id}`) || 0);
    }
    // 菜品与打卡是两个来源；选中其一时清掉另一来源的高亮，避免两个图卡同时发红。
    if (this.selectedDishId && this.selectedCheckinKey) {
      this.selectedCheckinKey = '';
      for (const [id, marker] of this.checkinMarkerByKey) {
        marker.getElement()?.querySelector?.('.map-checkin-marker')?.classList.remove('is-selected');
        marker.setZIndexOffset(this.visualZByItemKey.get(`checkin:${id}`) || 0);
      }
    }
  }

  setMode(mode, activeId = '') {
    this.mode = mode === 'taste' ? 'taste' : 'cuisine';
    this.activeId = activeId || '';
    this.applyProvinceStyles();
    this.buildDishMarkers();
    this.updateZoomLayers();
  }

  setSelectedCity(cityId) {
    this.selectedCityId = cityId || '';
    if (this.cityLayer) {
      this.cityLayer.setStyle((feature) => ({
        className: 'map-city-boundary',
        color:
          this.selectedCityId && this.cityOfFeature(feature)?.id === this.selectedCityId
            ? 'rgba(185, 65, 50, 0.48)'
            : 'rgba(117, 92, 62, 0.34)',
        weight: 0.55,
        fill: false,
        interactive: true
      }));
    }
    const city = this.cityById.get(this.selectedCityId);
    if (city) void this.ensureDistricts(city);
    this.updateZoomLayers();
  }

  updateZoomLayers() {
    if (!this.map) return;
    const zoom = this.map.getZoom();
    if (this.cityLayer) {
      if (zoom >= 5.2 && !this.map.hasLayer(this.cityLayer)) this.cityLayer.addTo(this.map);
      if (zoom < 5.2 && this.map.hasLayer(this.cityLayer)) this.map.removeLayer(this.cityLayer);
    }
    if (this.provinceLabels) {
      if (zoom < 6.4 && !this.map.hasLayer(this.provinceLabels)) this.provinceLabels.addTo(this.map);
      if (zoom >= 6.4 && this.map.hasLayer(this.provinceLabels)) this.map.removeLayer(this.provinceLabels);
    }
    if (this.dishGroup && this.sourceFilter !== 'checkin' && !this.map.hasLayer(this.dishGroup)) {
      this.dishGroup.addTo(this.map);
    }
    if (this.checkinGroup && this.sourceFilter !== 'dish' && !this.map.hasLayer(this.checkinGroup)) {
      this.checkinGroup.addTo(this.map);
    }
    if (this.districtLayer) {
      if (zoom >= 8.4 && !this.map.hasLayer(this.districtLayer)) this.districtLayer.addTo(this.map);
      if (zoom < 8.4 && this.map.hasLayer(this.districtLayer)) this.map.removeLayer(this.districtLayer);
    }
    if (this.provinceLayer) {
      this.provinceLayer.eachLayer((layer) => {
        if (layer.feature) layer.setStyle(this.provinceStyle(layer.feature));
      });
    }
    this.updateVisibleMarkers();
  }

  scheduleView() {
    if (this.viewFrame) return;
    this.viewFrame = requestAnimationFrame(() => {
      this.viewFrame = 0;
      const center = this.map.getCenter();
      const zoom = this.map.getZoom();
      this.view = {
        lon: center.lng,
        lat: center.lat,
        zoom,
        level: levelForZoom(zoom),
        selectedCityId: this.selectedCityId
      };
      this.onView(this.view);
    });
  }

  resize() {
    if (!this.map) return;
    this.map.invalidateSize({ pan: false });
    const box = this.container.getBoundingClientRect();
    this.width = box.width;
    this.height = box.height;
    // 横竖屏切换或页面尺寸变化后，按新视野重新筛选当前层级的图卡。
    this.updateVisibleMarkers();
  }

  screenOf(lng, lat) {
    if (!this.map) return null;
    const point = this.map.latLngToContainerPoint([Number(lat), Number(lng)]);
    return { x: point.x, y: point.y };
  }

  restoreView(lon, lat, zoom) {
    if (!this.map || !Number.isFinite(Number(lon)) || !Number.isFinite(Number(lat))) return;
    this.map.setView([Number(lat), Number(lon)], clamp(Number(zoom) || 4, 3.2, 18), { animate: false });
  }

  focusCity(cityId, zoom = 10.5) {
    const city = this.cityById.get(cityId);
    if (!city || !Array.isArray(city.coord)) return;
    this.selectedCityId = cityId;
    this.map.setView([city.coord[1], city.coord[0]], zoom, { animate: true });
    void this.ensureDistricts(city);
    this.updateZoomLayers();
  }

  focusPoint(lng, lat, zoom = 13) {
    if (!this.map) return false;
    const x = Number(lng);
    const y = Number(lat);
    if (!Number.isFinite(x) || !Number.isFinite(y)) return false;
    // mapLng/mapLat 已经是 GCJ-02，底图同样使用 GCJ-02，直接定位即可。
    this.map.setView([y, x], clamp(Number(zoom) || 13, 3.2, 18), { animate: true });
    return true;
  }

  focusAdminCity(adcode, coord, zoom = 10.5) {
    if (!Array.isArray(coord) || coord.length < 2) return;
    this.map.setView([coord[1], coord[0]], zoom, { animate: true });
    const feature = this.adminByAdcode.get(String(adcode));
    if (feature) {
      const city = this.cityOfFeature(feature);
      if (city) this.selectedCityId = city.id;
      void this.ensureDistricts({ ...(city || {}), adcode: String(adcode), name: city?.name || feature.properties?.name || '' });
    }
    this.updateZoomLayers();
  }

  focusDistrict(adcode) {
    if (!adcode || !this.districtGeo || !this.map) return false;
    const feature = (this.districtGeo.features || []).find(
      (item) => String(item.properties?.adcode) === String(adcode)
    );
    if (!feature) return false;
    const box = geometryBounds(feature);
    if (!Number.isFinite(box.minLng)) return false;
    this.map.fitBounds(
      [
        [box.minLat, box.minLng],
        [box.maxLat, box.maxLng]
      ],
      { padding: [26, 26], maxZoom: 14, animate: true }
    );
    this.updateZoomLayers();
    return true;
  }

  focusProvince(adcode) {
    const feature = this.features?.find((f) => String(f.properties.adcode) === String(adcode));
    if (!feature) return;
    const box = geometryBounds(feature);
    if (!Number.isFinite(box.minLng)) return;
    this.selectedCityId = '';
    this.map.fitBounds(
      L.latLngBounds([box.minLat, box.minLng], [box.maxLat, box.maxLng]),
      { paddingTopLeft: [24, 66], paddingBottomRight: [14, 76], animate: true, maxZoom: 7.4 }
    );
    this.updateZoomLayers();
  }

  reset() {
    this.selectedCityId = '';
    this.fitHome(true);
    this.updateZoomLayers();
    this.onView({ ...this.view, level: 'national', selectedCityId: '' });
  }

  zoomBy(factor, anchor = null) {
    if (!this.map) return;
    const point = anchor
      ? L.point(anchor.x, anchor.y)
      : this.map.getSize().divideBy(2);
    const target = this.map.containerPointToLatLng(point);
    const zoom = clamp(this.map.getZoom() + Math.log2(factor), 3.2, 18);
    this.map.setZoomAround(target, zoom, { animate: true });
  }

  setUserLocation(lat, lng, accuracy = null, label = '') {
    if (!this.map) return;
    const gcj = wgs84ToGcj02(lng, lat);
    if (!Number.isFinite(gcj.lat) || !Number.isFinite(gcj.lng)) return;
    this.user = { lat: gcj.lat, lng: gcj.lng, accuracy: Number(accuracy) || null, label };
    this.userLayer.clearLayers();
    if (Number.isFinite(this.user.accuracy) && this.user.accuracy > 0) {
      L.circle([this.user.lat, this.user.lng], {
        radius: Math.min(3000, Math.max(8, this.user.accuracy)),
        color: 'rgba(59, 123, 220, 0.45)',
        weight: 1,
        fillColor: 'rgba(59, 123, 220, 0.1)',
        fillOpacity: 0.55,
        interactive: false
      }).addTo(this.userLayer);
    }
    L.marker([this.user.lat, this.user.lng], {
      icon: L.divIcon({
        className: 'map-user-marker-wrap',
        html: `<span class="map-user-marker"><span class="map-user-marker__dot"></span><span class="map-user-marker__label">${escapeHtml(label || '当前位置')}</span></span>`,
        iconSize: [26, 26],
        iconAnchor: [13, 13]
      }),
      interactive: false,
      keyboard: false,
      zIndexOffset: 1200
    }).addTo(this.userLayer);
  }

  clearUserLocation() {
    this.user = null;
    this.userLayer?.clearLayers();
  }

  focusUser(lat, lng, zoom = 12) {
    const gcj = wgs84ToGcj02(lng, lat);
    if (!Number.isFinite(gcj.lat)) return;
    this.map.setView([gcj.lat, gcj.lng], zoom, { animate: true });
  }

  showTileWarning() {
    if (this.tileWarning || !this.container) return;
    this.tileWarning = document.createElement('div');
    this.tileWarning.className = 'map-tile-warning';
    this.tileWarning.textContent = '底图瓦片暂不可用；行政区划和菜品仍可浏览';
    this.container.append(this.tileWarning);
  }

  hideTileWarning() {
    if (!this.tileWarning) return;
    this.tileWarning.remove();
    this.tileWarning = null;
  }

  destroy() {
    if (this.viewFrame) cancelAnimationFrame(this.viewFrame);
    this.resizeObserver?.disconnect();
    this.map?.remove();
    this.engineEl?.remove();
    this.attribution?.remove();
    this.tileWarning?.remove();
  }
}