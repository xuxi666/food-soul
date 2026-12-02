/**
 * APP 独立中国美食地图引擎。
 *
 * 底图使用高德 GCJ-02 栅格瓦片，行政区划使用 DataV 边界，菜品/打卡照片直接按
 * 真实经纬度锚定，只在显示层按屏幕像素距离聚合与缩放。数据库经纬度从不改写；
 * GPS 只在显示层从 WGS84 转 GCJ-02。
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

const IMAGE_STUB = 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7';
// 省级视角（zoom >= 5.4）使用 64px 标准照片；全国视角下限约 36px；城市/街道不继续放大。
const MAP_MARKER_SIZE = 64;
const MAP_MARKER_ANCHOR = MAP_MARKER_SIZE / 2;
const PHOTO_STANDARD_ZOOM = 5.4;
const PHOTO_MIN_ZOOM = 3.2;
const PHOTO_MIN_SCALE = 0.56;
const PHOTO_CLUSTER_RATIO = 0.72;
const PHOTO_CLUSTER_MIN_RADIUS = 24;
const PHOTO_CLUSTER_MAX_RADIUS = 52;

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
    this.onCluster = options.onCluster || (() => {});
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
    this.tileWarning = null;
    this.attribution = null;
    this.resizeObserver = null;
    this.loadedCities = false;
    // 照片展示只复用现有 marker：缩放只改 CSS 尺寸，聚合只切换 display，
    // 不在 zoom/move 过程中反复销毁和创建覆盖物。
    this.photoScale = 1;
    this.photoLayoutTimer = 0;
    this.photoFrame = 0;
    this.photoLayoutState = '';
    this.photoFrontMarkers = new Set();
    this.photoLayoutInitialized = false;
    this.clusterFrontKeys = new Set();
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
    // 缩放过程中只更新 CSS 尺寸，聚合关系等 zoomend 后再算，避免每帧重排 marker。
    this.map.on('zoom', () => this.applyPhotoScale());
    this.map.on('zoomend moveend', () => {
      this.updateZoomLayers();
      this.schedulePhotoLayout();
    });

    this.resizeObserver = new ResizeObserver(() => this.resize());
    this.resizeObserver.observe(this.container);
    this.resize();
    this.applyPhotoScale();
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

  /**
   * 聚合封面的点击入口。一个聚合组只暴露一个真实 marker，点开后由页面
   * 用选择面板列出组内全部菜品/打卡照片；不改写任何坐标。
   */
  openPhotoCluster(marker) {
    const items = Array.isArray(marker?.__clusterItems) ? marker.__clusterItems : [];
    if (items.length < 2) return false;
    this.onCluster(items);
    return true;
  }

  dishMarkerHtml(dish) {
    const img = this.dishImageTag(dish);
    return `<span class="map-dish-marker ${this.selectedDishId === dish.id ? 'is-selected' : ''}" data-dish-id="${escapeHtml(dish.id)}" data-city-id="${escapeHtml(dish.cityId || '')}" role="button" aria-label="${escapeHtml(`${dish.name} · ${dish.cityName || ''}，打开菜品信息`)}" title="${escapeHtml(`${dish.name} · ${dish.cityName || ''}`)}">
      ${img}<span class="map-dish-marker__caption">${escapeHtml(dish.name)}</span>
    </span>`;
  }

  buildDishMarkers() {
    if (!this.map) return;
    if (this.dishGroup) this.map.removeLayer(this.dishGroup);
    this.dishMarkerById.clear();
    this.dishStackByKey.clear();
    this.dishGroup = L.layerGroup();
    for (const dish of this.filteredDishes()) {
      const position = this.dishPosition(dish);
      if (!position) continue;
      const marker = L.marker([position.lat, position.lng], {
        icon: L.divIcon({
          className: 'map-dish-marker-wrap',
          html: this.dishMarkerHtml(dish),
          iconSize: [MAP_MARKER_SIZE, MAP_MARKER_SIZE],
          iconAnchor: [MAP_MARKER_ANCHOR, MAP_MARKER_ANCHOR]
        }),
        riseOnHover: true,
        keyboard: true
      });
      this.bindMarkerImageFallback(marker);
      marker.options.dish = dish;
      marker.options.positionKey = position.key;
      marker.__photoItem = { type: 'dish', key: `dish:${dish.id}`, dish };
      const stack = this.dishStackByKey.get(position.key) || [];
      stack.push(dish);
      this.dishStackByKey.set(position.key, stack);
      marker.on('click', () => {
        if (this.openPhotoCluster(marker)) return;
        const samePosition = this.dishStackByKey.get(position.key) || [dish];
        this.selectDish(dish.id);
        this.onDish(dish.id, dish, samePosition);
      });
      this.dishMarkerById.set(dish.id, marker);
      this.dishGroup.addLayer(marker);
    }
    // 图层常驻；缩放/拖动时只复用 marker，聚合由 refreshPhotoLayout 统一计算。
    if (this.sourceFilter !== 'checkin' && !this.map.hasLayer(this.dishGroup)) {
      this.dishGroup.addTo(this.map);
    }
    this.applySourceFilter();
    this.schedulePhotoLayout(0, true);
  }

  /**
   * 用户打卡照片图层。
   *
   * 每条照片都是独立 marker，锚点就是打卡保存的坐标；多图打卡共用同一坐标。
   * 标记常驻内存，显示层按屏幕像素距离聚合，原始经纬度不变。
   */
  setCheckins(items = []) {
    if (!this.map) return;
    if (this.checkinGroup) this.map.removeLayer(this.checkinGroup);
    this.checkinMarkerByKey.clear();
    this.checkinStackByKey.clear();
    this.checkinGroup = L.layerGroup();
    const list = Array.isArray(items) ? items : [];

    for (const checkin of list) {
      const position = this.checkinPosition(checkin);
      if (!position) continue;
      const photos = Array.isArray(checkin.photos) ? checkin.photos.filter(Boolean) : [];
      photos.forEach((photo, photoIndex) => {
        const key = `${checkin.id}:${photoIndex}`;
        const entry = { checkin, photo, photoIndex, key, positionKey: position.key };
        const marker = L.marker([position.lat, position.lng], {
          icon: L.divIcon({
            className: 'map-checkin-marker-wrap',
            html: this.checkinMarkerHtml(entry),
            iconSize: [MAP_MARKER_SIZE, MAP_MARKER_SIZE],
            iconAnchor: [MAP_MARKER_ANCHOR, MAP_MARKER_ANCHOR]
          }),
          riseOnHover: true,
          keyboard: true
        });
        this.bindMarkerImageFallback(marker);
        marker.options.checkin = checkin;
        marker.options.checkinEntry = entry;
        marker.options.positionKey = position.key;
        marker.__photoItem = { type: 'checkin', key: `checkin:${key}`, entry };
        const stack = this.checkinStackByKey.get(position.key) || [];
        stack.push(entry);
        this.checkinStackByKey.set(position.key, stack);
        marker.on('click', () => {
          if (this.openPhotoCluster(marker)) return;
          const samePosition = this.checkinStackByKey.get(position.key) || [entry];
          this.selectCheckin(key);
          this.onCheckin(entry, samePosition);
        });
        this.checkinMarkerByKey.set(key, marker);
        this.checkinGroup.addLayer(marker);
      });
    }
    if (this.sourceFilter !== 'dish') this.checkinGroup.addTo(this.map);
    this.applySourceFilter();
    this.schedulePhotoLayout(0, true);
  }

  /** 省级标准 1.0；往全国缩小线性递减，城市/街道永远封顶 1.0。 */
  photoScaleForZoom(zoom = this.map?.getZoom()) {
    const value = Number(zoom);
    if (!Number.isFinite(value)) return 1;
    if (value >= PHOTO_STANDARD_ZOOM) return 1;
    if (value <= PHOTO_MIN_ZOOM) return PHOTO_MIN_SCALE;
    const ratio = (value - PHOTO_MIN_ZOOM) / (PHOTO_STANDARD_ZOOM - PHOTO_MIN_ZOOM);
    return PHOTO_MIN_SCALE + ratio * (1 - PHOTO_MIN_SCALE);
  }

  applyPhotoScale(zoom = this.map?.getZoom()) {
    const scale = this.photoScaleForZoom(zoom);
    this.photoScale = scale;
    if (this.container) {
      this.container.style.setProperty('--map-photo-scale', scale.toFixed(3));
      this.container.classList.toggle('map-photo-small', scale < 0.8);
    }
  }

  markerPhotoNode(marker) {
    return marker?.getElement()?.querySelector?.('.map-dish-marker, .map-checkin-marker') || null;
  }

  setMarkerPhotoVisible(marker, visible) {
    const el = marker?.getElement?.();
    if (!el) return;
    // 聚合组成员和视口外 marker 直接 display:none，避免缩放动画时对上百个
    // 不可见图卡反复做样式/合成；需要时仍复用同一个 Leaflet marker 对象。
    el.style.display = visible ? '' : 'none';
    el.style.visibility = visible ? '' : 'hidden';
    el.style.pointerEvents = visible ? '' : 'none';
    el.setAttribute('aria-hidden', visible ? 'false' : 'true');
  }

  clearMarkerClusterVisual(marker) {
    const node = this.markerPhotoNode(marker);
    node?.classList.remove('is-photo-cluster');
    node?.querySelector?.('.map-photo-cluster__count')?.remove();
    if (marker) {
      marker.__clusterItems = [];
      marker.setZIndexOffset(0);
    }
  }

  setMarkerClusterVisual(marker, items, isFront) {
    if (marker) marker.__clusterItems = Array.isArray(items) ? items : [];
    const node = this.markerPhotoNode(marker);
    if (!node) return;
    const count = Array.isArray(items) ? items.length : 0;
    node.classList.toggle('is-photo-cluster', isFront && count > 1);
    let badge = node.querySelector?.(':scope > .map-photo-cluster__count');
    if (isFront && count > 1) {
      if (!badge) {
        badge = document.createElement('span');
        badge.className = 'map-photo-cluster__count';
        node.append(badge);
      }
      badge.textContent = String(count);
      badge.setAttribute('aria-label', `共 ${count} 张照片`);
    } else {
      badge?.remove();
    }
    marker.setZIndexOffset(isFront && count > 1 ? 1000 + Math.min(count, 300) : 0);
  }

  /**
   * 屏幕像素距离聚合。只按真实投影点做视觉分组，组内保留完整记录；
   * 同坐标照片天然落在同一组，点击封面后由页面列出所有记录。
   */
  groupPhotoPoints(points, radius) {
    const cell = Math.max(1, radius);
    const buckets = new Map();
    const clusters = [];
    const bucketKey = (x, y) => `${Math.floor(x / cell)}:${Math.floor(y / cell)}`;

    for (const point of points) {
      const gx = Math.floor(point.x / cell);
      const gy = Math.floor(point.y / cell);
      let best = null;
      let bestDistance = Infinity;
      for (let dx = -1; dx <= 1; dx += 1) {
        for (let dy = -1; dy <= 1; dy += 1) {
          const bucket = buckets.get(`${gx + dx}:${gy + dy}`);
          if (!bucket) continue;
          for (const cluster of bucket) {
            const distance = Math.hypot(point.x - cluster.cx, point.y - cluster.cy);
            if (distance <= radius && distance < bestDistance) {
              best = cluster;
              bestDistance = distance;
            }
          }
        }
      }
      if (best) {
        best.points.push(point);
        best.cx += (point.x - best.cx) / best.points.length;
        best.cy += (point.y - best.cy) / best.points.length;
      } else {
        const cluster = { cx: point.x, cy: point.y, points: [point] };
        clusters.push(cluster);
        const key = bucketKey(point.x, point.y);
        const bucket = buckets.get(key) || [];
        bucket.push(cluster);
        buckets.set(key, bucket);
      }
    }
    return clusters;
  }

  schedulePhotoLayout(delay = 90, force = false) {
    if (!this.map) return;
    if (force) this.photoLayoutState = '';
    if (this.photoLayoutTimer) return;
    this.photoLayoutTimer = setTimeout(() => {
      this.photoLayoutTimer = 0;
      if (!this.map || this.photoFrame) return;
      this.photoFrame = requestAnimationFrame(() => {
        this.photoFrame = 0;
        this.refreshPhotoLayout(force);
      });
    }, delay);
  }

  /**
   * 只更新可见 marker 的显示状态与聚合封面，不重建任何 Leaflet 图层。
   * 触发点只有 zoomend/moveend、筛选变化和数据变化，并带相同视图短路。
   */
  refreshPhotoLayout(force = false) {
    if (!this.map) return;
    this.applyPhotoScale();
    const zoom = this.map.getZoom();
    const center = this.map.getCenter();
    const size = this.map.getSize();
    const stateKey = [
      zoom.toFixed(2),
      center.lat.toFixed(5),
      center.lng.toFixed(5),
      size.x,
      size.y,
      this.sourceFilter,
      this.selectedDishId,
      this.selectedCheckinKey,
      this.dishMarkerById.size,
      this.checkinMarkerByKey.size
    ].join('|');
    if (!force && stateKey === this.photoLayoutState) return;
    this.photoLayoutState = stateKey;

    const scale = this.photoScale;
    const visualSize = MAP_MARKER_SIZE * scale;
    const radius = clamp(
      visualSize * PHOTO_CLUSTER_RATIO,
      PHOTO_CLUSTER_MIN_RADIUS,
      PHOTO_CLUSTER_MAX_RADIUS
    );
    const margin = radius * 1.6;
    const points = [];

    // 只重置上一帧真正显示过的封面；其余聚合成员本来就没有可见装饰与图片，
    // 不必在每次缩放结束后对 100+ 个 DOM 节点做无效清理。
    for (const marker of this.photoFrontMarkers) {
      this.clearMarkerClusterVisual(marker);
      this.setMarkerPhotoVisible(marker, false);
    }
    this.photoFrontMarkers = new Set();

    if (!this.photoLayoutInitialized) {
      for (const marker of this.dishMarkerById.values()) this.setMarkerPhotoVisible(marker, false);
      for (const marker of this.checkinMarkerByKey.values()) this.setMarkerPhotoVisible(marker, false);
      this.photoLayoutInitialized = true;
    }

    const collect = (markerMap, enabled) => {
      for (const marker of markerMap.values()) {
        const item = marker.__photoItem;
        const el = marker.getElement?.();
        if (!el || !item) continue;
        if (!enabled) {
          this.setMarkerPhotoVisible(marker, false);
          continue;
        }
        const latlng = marker.getLatLng();
        const screen = this.map.latLngToContainerPoint(latlng);
        const visible =
          screen.x >= -margin &&
          screen.x <= size.x + margin &&
          screen.y >= -margin &&
          screen.y <= size.y + margin;
        if (!visible) {
          this.setMarkerPhotoVisible(marker, false);
          continue;
        }
        const selected =
          item.type === 'dish'
            ? this.selectedDishId === item.dish.id
            : this.selectedCheckinKey === item.entry.key;
        const wasFront = this.clusterFrontKeys.has(item.key);
        points.push({
          x: screen.x,
          y: screen.y,
          marker,
          item,
          selected,
          priority: selected ? 0 : wasFront ? 1 : 2
        });
      }
    };

    collect(
      this.dishMarkerById,
      this.sourceFilter !== 'checkin' && Boolean(this.dishGroup) && this.map.hasLayer(this.dishGroup)
    );
    collect(
      this.checkinMarkerByKey,
      this.sourceFilter !== 'dish' && Boolean(this.checkinGroup) && this.map.hasLayer(this.checkinGroup)
    );

    points.sort((a, b) => {
      if (a.priority !== b.priority) return a.priority - b.priority;
      return a.item.key.localeCompare(b.item.key);
    });
    const clusters = this.groupPhotoPoints(points, radius);
    const nextFronts = new Set();
    for (const cluster of clusters) {
      const ordered = cluster.points.slice().sort((a, b) => {
        if (a.selected !== b.selected) return a.selected ? -1 : 1;
        return a.item.key.localeCompare(b.item.key);
      });
      const front = ordered[0];
      const items = ordered.map((point) => point.item);
      nextFronts.add(front.item.key);
      this.setMarkerClusterVisual(front.marker, items, true);
      this.setMarkerPhotoVisible(front.marker, true);
      this.photoFrontMarkers.add(front.marker);
      // 非封面成员只保留数据，不生成角标/选中环，也不参与可见区域的样式计算。
      for (const point of ordered.slice(1)) {
        point.marker.__clusterItems = items;
        this.setMarkerPhotoVisible(point.marker, false);
      }
    }
    this.clusterFrontKeys = nextFronts;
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

  checkinMarkerHtml(entry) {
    const checkin = entry.checkin;
    const approx = checkin.locationPrecision !== 'exact';
    const title = checkin.dish?.name || checkin.cityName || '美食打卡';
    const author = checkin.author?.name || '食客';
    const label = `${author} 在${checkin.cityName || '这里'}打卡${checkin.dish?.name ? ` · ${checkin.dish.name}` : ''}${approx ? '（大致位置）' : ''}`;
    const selected = this.selectedCheckinKey === entry.key ? ' is-selected' : '';
    const img = this.checkinImageTag(entry.photo, `${title} 打卡照片`);
    return `<span class="map-checkin-marker${selected}" data-checkin-id="${escapeHtml(checkin.id)}" data-photo-index="${entry.photoIndex}" role="button" aria-label="${escapeHtml(label)}" title="${escapeHtml(label)}">
      ${img}<span class="map-checkin-marker__badge">${approx ? '大致位置' : '用户打卡'}</span><span class="map-checkin-marker__caption">${escapeHtml(title)}</span>
    </span>`;
  }

  /**
   * 只切换图层可见性，绝不修改任何 marker 的坐标或堆叠关系。
   * all = 城市代表菜 + 用户打卡；dish / checkin 为单一来源。
   */
  setSourceFilter(source = 'all') {
    this.sourceFilter = ['all', 'dish', 'checkin'].includes(source) ? source : 'all';
    this.applySourceFilter();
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
    this.schedulePhotoLayout(0, true);
  }

  selectCheckin(key) {
    this.selectedCheckinKey = key || '';
    for (const [id, marker] of this.checkinMarkerByKey) {
      const node = marker.getElement()?.querySelector?.('.map-checkin-marker');
      if (node) node.classList.toggle('is-selected', id === this.selectedCheckinKey);
      marker.setZIndexOffset(id === this.selectedCheckinKey ? 920 : 0);
    }
    if (this.selectedCheckinKey && this.selectedDishId) this.selectDish('');
    this.schedulePhotoLayout(0, true);
  }

  selectDish(dishId) {
    this.selectedDishId = dishId || '';
    for (const [id, marker] of this.dishMarkerById) {
      const node = marker.getElement()?.querySelector?.('.map-dish-marker');
      if (node) node.classList.toggle('is-selected', id === this.selectedDishId);
      marker.setZIndexOffset(id === this.selectedDishId ? 900 : 0);
    }
    // 菜品与打卡是两个来源；选中其一时清掉另一来源的高亮，避免两个图卡同时发红。
    if (this.selectedDishId && this.selectedCheckinKey) {
      this.selectedCheckinKey = '';
      for (const [, marker] of this.checkinMarkerByKey) {
        marker.getElement()?.querySelector?.('.map-checkin-marker')?.classList.remove('is-selected');
        marker.setZIndexOffset(0);
      }
    }
    this.schedulePhotoLayout(0, true);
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
    this.applyPhotoScale(zoom);
    this.schedulePhotoLayout();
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
    // 路由切换或视图隐藏时容器会短暂变成 0×0；此时让 Leaflet 重排会把
    // 正确的中心点写成异常值。等容器重新有尺寸后由页面的 onShow 再 resize。
    const box = this.container.getBoundingClientRect();
    if (!box.width || !box.height) return;
    this.map.invalidateSize({ pan: false });
    this.width = box.width;
    this.height = box.height;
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
    if (this.photoLayoutTimer) clearTimeout(this.photoLayoutTimer);
    if (this.photoFrame) cancelAnimationFrame(this.photoFrame);
    this.resizeObserver?.disconnect();
    this.map?.remove();
    this.engineEl?.remove();
    this.attribution?.remove();
    this.tileWarning?.remove();
  }
}