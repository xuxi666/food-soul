/**
 * APP 独立中国地图引擎。
 *
 * - 只用内置矢量行政区划边界，不加载网页端组件，也不使用静态地图图片。
 * - 负责投影、平移、双指/滚轮缩放、省份路径与城市点；
 * - 菜品卡由页面层根据 screenOf() 定位，因此卡片尺寸不会被地图缩放拉伸。
 */
import { MAP_NEUTRAL } from '../data/map-taxonomy.js';

const SVG_NS = 'http://www.w3.org/2000/svg';
const MERCATOR_MAX = 85.05112878;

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
  const r = Math.round(a.r + (b.r - a.r) * ratio);
  const g = Math.round(a.g + (b.g - a.g) * ratio);
  const bl = Math.round(a.b + (b.b - a.b) * ratio);
  return `rgb(${r}, ${g}, ${bl})`;
}

function countColor(color, count, maxCount) {
  if (!count) return MAP_NEUTRAL;
  const ratio = clamp(0.42 + (count / Math.max(1, maxCount)) * 0.53, 0.36, 0.95);
  return mixHex('#F1EADF', color, ratio);
}

function mercator(lat) {
  const safe = clamp(lat, -MERCATOR_MAX, MERCATOR_MAX);
  return Math.log(Math.tan(Math.PI / 4 + (safe * Math.PI) / 360));
}

function inspectGeometry(geometry, visit) {
  if (!geometry) return;
  if (geometry.type === 'Polygon') {
    geometry.coordinates.forEach((ring) => ring.forEach((point) => visit(point)));
  } else if (geometry.type === 'MultiPolygon') {
    geometry.coordinates.forEach((polygon) => polygon.forEach((ring) => ring.forEach((point) => visit(point))));
  }
}

function featureBounds(feature) {
  const box = { minLng: Infinity, maxLng: -Infinity, minLat: Infinity, maxLat: -Infinity };
  inspectGeometry(feature.geometry, ([lng, lat]) => {
    box.minLng = Math.min(box.minLng, lng);
    box.maxLng = Math.max(box.maxLng, lng);
    box.minLat = Math.min(box.minLat, lat);
    box.maxLat = Math.max(box.maxLat, lat);
  });
  return box;
}

function isClosed(ring) {
  return ring.length > 3 && ring[0][0] === ring[ring.length - 1][0] && ring[0][1] === ring[ring.length - 1][1];
}

export class ChinaMap {
  constructor(container, options = {}) {
    this.container = container;
    this.options = options;
    this.onProvince = options.onProvince || (() => {});
    this.onCity = options.onCity || (() => {});
    this.onView = options.onView || (() => {});
    this.catalog = null;
    this.featureByCode = new Map();
    this.featureByShort = new Map();
    this.provinceEls = new Map();
    this.cityEls = [];
    this.view = { lon: 104.2, lat: 35.4, zoom: 1 };
    this.mode = 'cuisine';
    this.activeId = '';
    this.selectedCityId = '';
    this.user = null;
    this.moved = false;
    this.pointers = new Map();
    this.drag = null;
    this.resizeObserver = null;
    this.geoLoaded = false;
    this.width = 0;
    this.height = 0;
    this.projection = null;
  }

  async load(url = '/map/china-provinces.json') {
    const res = await fetch(url, { cache: 'force-cache' });
    if (!res.ok) throw new Error(`地图边界加载失败（HTTP ${res.status}）`);
    const geo = await res.json();
    if (!geo || !Array.isArray(geo.features)) throw new Error('地图边界数据格式不正确');
    this.geo = geo;
    this.features = geo.features.filter((f) => f?.geometry && f?.properties?.name);
    for (const feature of this.features) {
      this.featureByCode.set(String(feature.properties.adcode || ''), feature);
      this.featureByShort.set(String(feature.properties.shortName || feature.properties.name || ''), feature);
    }
    this.geoLoaded = true;
    return this;
  }

  setCatalog(catalog) {
    this.catalog = catalog;
    this.buildCityIndex();
    this.renderProvinceData();
    this.apply();
    return this;
  }

  buildCityIndex() {
    this.cities = (this.catalog?.cities || []).filter((city) => Array.isArray(city.coord) && city.coord.length === 2);
    this.cityById = new Map(this.cities.map((city) => [city.id, city]));
    this.dishesByCity = new Map();
    for (const dish of this.catalog?.dishes || []) {
      if (!dish.cityId) continue;
      if (!this.dishesByCity.has(dish.cityId)) this.dishesByCity.set(dish.cityId, []);
      this.dishesByCity.get(dish.cityId).push(dish);
    }
    this.recomputeCityMatches();
  }

  recomputeCityMatches() {
    const mode = this.mode;
    const active = this.activeId;
    const countKey = mode === 'taste' ? 'tastes' : 'cuisine';
    const counts = new Map();
    for (const dish of this.catalog?.dishes || []) {
      if (!dish.cityId) continue;
      const values = countKey === 'tastes' ? dish.tastes || [] : [dish.cuisine];
      const hit = !active || values.includes(active);
      if (!hit) continue;
      counts.set(dish.cityId, (counts.get(dish.cityId) || 0) + 1);
    }
    this.cityMatchCounts = counts;
  }

  mount() {
    this.container.classList.add('map-engine');
    this.svg = document.createElementNS(SVG_NS, 'svg');
    this.svg.classList.add('map-svg');
    this.svg.setAttribute('role', 'img');
    this.svg.setAttribute('aria-label', '中国美食地图');
    this.world = document.createElementNS(SVG_NS, 'g');
    this.world.classList.add('map-world');
    this.svg.append(this.world);
    this.overlay = document.createElement('div');
    this.overlay.className = 'map-overlay';
    this.overlay.setAttribute('aria-hidden', 'false');
    this.container.append(this.svg, this.overlay);
    this.labelLayer = document.createElement('div');
    this.labelLayer.className = 'map-province-labels';
    this.markerLayer = document.createElement('div');
    this.markerLayer.className = 'map-markers';
    this.userLayer = document.createElement('div');
    this.userLayer.className = 'map-user-layer';
    this.overlay.append(this.labelLayer, this.markerLayer, this.userLayer);

    this.bindPointer();
    this.resizeObserver = new ResizeObserver(() => this.resize());
    this.resizeObserver.observe(this.container);
    this.resize();
    return this;
  }

  resize() {
    if (!this.geoLoaded) return;
    const width = Math.max(1, Math.round(this.container.clientWidth));
    const height = Math.max(1, Math.round(this.container.clientHeight));
    if (width === this.width && height === this.height) return;
    this.width = width;
    this.height = height;
    this.svg.setAttribute('viewBox', `0 0 ${width} ${height}`);
    this.svg.setAttribute('width', String(width));
    this.svg.setAttribute('height', String(height));
    this.buildProjection();
    this.buildProvincePaths();
    this.renderProvinceData();
    this.apply();
  }

  buildProjection() {
    const features = this.features.filter((f) => f.properties.adcode !== '100000_JD');
    let minLng = Infinity;
    let maxLng = -Infinity;
    let minLat = Infinity;
    let maxLat = -Infinity;
    for (const feature of features) {
      inspectGeometry(feature.geometry, ([lng, lat]) => {
        if (!Number.isFinite(lng) || !Number.isFinite(lat)) return;
        minLng = Math.min(minLng, lng);
        maxLng = Math.max(maxLng, lng);
        minLat = Math.min(minLat, lat);
        maxLat = Math.max(maxLat, lat);
      });
    }
    if (!Number.isFinite(minLng)) return;
    // 不含南海附属线，避免主线被压到地图顶部。
    minLat = Math.max(minLat, 16);
    maxLat = Math.min(maxLat, 54.5);
    // 经度单位是度，而 mercator() 返回的是弧度制对数；统一乘 180/π
    // 变成“等价的度”，否则纵向会被压成几像素的一条线。
    const minM = mercator(minLat) * (180 / Math.PI);
    const maxM = mercator(maxLat) * (180 / Math.PI);
    const spanLng = maxLng - minLng;
    const spanM = maxM - minM;
    const pad = Math.max(8, Math.min(24, this.width * 0.035));
    const scale = Math.min((this.width - pad * 2) / spanLng, (this.height - pad * 2) / spanM);
    const drawW = spanLng * scale;
    const drawH = spanM * scale;
    const offsetX = (this.width - drawW) / 2;
    const offsetY = (this.height - drawH) / 2;
    this.bounds = { minLng, maxLng, minLat, maxLat };
    this.projection = {
      project: (lng, lat) => ({
        x: offsetX + (Number(lng) - minLng) * scale,
        y: offsetY + (maxM - mercator(Number(lat)) * (180 / Math.PI)) * scale
      }),
      unproject: (x, y) => ({
        lng: minLng + (x - offsetX) / scale,
        lat:
          (2 * Math.atan(Math.exp((maxM - (y - offsetY) / scale) * (Math.PI / 180))) - Math.PI / 2) *
          (180 / Math.PI)
      })
    };
    this.view.lon = clamp(this.view.lon, minLng, maxLng);
    this.view.lat = clamp(this.view.lat, minLat, maxLat);
  }

  buildProvincePaths() {
    this.world.replaceChildren();
    this.provinceEls.clear();
    for (const feature of this.features) {
      const code = String(feature.properties.adcode || '');
      const path = document.createElementNS(SVG_NS, 'path');
      path.classList.add('map-province');
      if (code === '100000_JD') path.classList.add('map-province--line');
      const d = this.pathData(feature);
      if (!d) continue;
      path.setAttribute('d', d);
      path.setAttribute('data-province', code);
      const name = feature.properties.shortName || feature.properties.name || '';
      path.setAttribute('data-name', name);
      path.setAttribute('aria-label', name);
      this.world.append(path);
      if (code !== '100000_JD') this.provinceEls.set(code, path);
      path.addEventListener('click', (event) => {
        if (this.moved) return;
        event.stopPropagation();
        this.onProvince(code, feature);
      });
    }
  }

  pathData(feature) {
    const parts = [];
    const addRing = (ring) => {
      if (!Array.isArray(ring) || ring.length < 3) return;
      const list = isClosed(ring) ? ring : ring.concat([ring[0]]);
      let started = false;
      for (const point of list) {
        if (!Array.isArray(point) || point.length < 2) continue;
        const p = this.projection.project(point[0], point[1]);
        parts.push(`${started ? 'L' : 'M'}${p.x.toFixed(2)} ${p.y.toFixed(2)}`);
        started = true;
      }
      if (started) parts.push('Z');
    };
    if (feature.geometry.type === 'Polygon') {
      feature.geometry.coordinates.forEach(addRing);
    } else if (feature.geometry.type === 'MultiPolygon') {
      feature.geometry.coordinates.forEach((polygon) => polygon.forEach(addRing));
    }
    return parts.join(' ');
  }

  renderProvinceData() {
    if (!this.catalog?.distribution) return;
    const table = this.catalog.distribution[this.mode] || {};
    for (const [code, el] of this.provinceEls) {
      const data = table[code] || { total: 0, counts: {} };
      const counts = data.counts || {};
      let max = 0;
      let dominant = '';
      for (const [id, count] of Object.entries(counts)) {
        if (count > max) {
          max = count;
          dominant = id;
        }
      }
      const color = this.colorForProvince(code, counts, max, dominant);
      el.style.fill = color;
      el.dataset.total = String(data.total || 0);
      const name = el.getAttribute('data-name') || '';
      const activeName = this.categoryName(this.activeId);
      const text = this.activeId
        ? `${name} · ${activeName} ${counts[this.activeId] || 0} 道`
        : `${name} · ${data.total || 0} 道可定位菜品`;
      el.setAttribute('aria-label', text);
      el.querySelector?.('title')?.remove();
      const title = document.createElementNS(SVG_NS, 'title');
      title.textContent = text;
      el.append(title);
    }
    this.renderProvinceLabels(table);
  }

  colorForProvince(code, counts, max, dominant) {
    if (this.activeId) {
      const count = Number(counts[this.activeId]) || 0;
      return countColor(this.options.colorForCategory?.(this.mode, this.activeId) || '#B89A63', count, max || count);
    }
    if (!dominant) return MAP_NEUTRAL;
    return countColor(this.options.colorForCategory?.(this.mode, dominant) || '#B89A63', max, max);
  }

  categoryName(id) {
    if (!id || !this.catalog?.categories) return '';
    const list = this.mode === 'taste' ? this.catalog.categories.tastes : this.catalog.categories.cuisines;
    return list?.find((x) => x.id === id)?.name || '';
  }

  renderProvinceLabels(table) {
    this.labelLayer.replaceChildren();
    if (!this.projection) return;
    if (this.view.zoom > 2.6) return;
    // 省名是 HTML 叠层，必须自己做避让：全国视角下东部省份的质心
    // 只差几个像素，直接全部铺开会叠成一团。这里按“有菜品数据优先”
    // 做一次贪心布局，放不下的省名隐藏，省份轮廓仍可点击。
    const candidates = [];
    for (const feature of this.features) {
      const code = String(feature.properties.adcode || '');
      if (code === '100000_JD') continue;
      const center = feature.properties.centroid || feature.properties.center;
      if (!Array.isArray(center) || center.length < 2) continue;
      const p = this.screenOf(center[0], center[1]);
      if (!p) continue;
      const name = feature.properties.shortName || feature.properties.name || '';
      if (!name) continue;
      const data = table?.[code];
      // 8.5px 字号 + 左右 4px padding；高度与 map.css 的 8.5/1.1 行高一致。
      const width = Math.max(18, name.length * 8.5 + 9);
      const height = 14;
      if (p.x + width / 2 < 2 || p.x - width / 2 > this.width - 2) continue;
      if (p.y + height / 2 < 2 || p.y - height / 2 > this.height - 2) continue;
      candidates.push({ feature, code, name, data, x: p.x, y: p.y, width, height, count: Number(data?.total) || 0 });
    }
    candidates.sort((a, b) => b.count - a.count || a.name.localeCompare(b.name, 'zh-Hans-CN'));

    const placed = [];
    const offsets = [
      [0, 0],
      [0, -14],
      [0, 14],
      [-12, 0],
      [12, 0]
    ];
    for (const candidate of candidates) {
      const { name, data, feature, code } = candidate;
      let spot = null;
      for (const [dx, dy] of offsets) {
        const centerX = candidate.x + dx;
        const centerY = candidate.y + dy;
        const x1 = centerX - candidate.width / 2 - 2;
        const y1 = centerY - candidate.height / 2 - 2;
        const x2 = centerX + candidate.width / 2 + 2;
        const y2 = centerY + candidate.height / 2 + 2;
        if (x1 < 0 || y1 < 0 || x2 > this.width || y2 > this.height) continue;
        if (placed.some((r) => x1 < r.x2 && x2 > r.x1 && y1 < r.y2 && y2 > r.y1)) continue;
        spot = { centerX, centerY, x1, y1, x2, y2 };
        break;
      }
      if (!spot) continue;
      const el = document.createElement('button');
      el.type = 'button';
      el.className = 'map-province-label';
      el.textContent = name;
      el.style.left = `${spot.centerX}px`;
      el.style.top = `${spot.centerY}px`;
      el.title = data ? `${name} · ${data.total || 0} 道可定位菜品` : `${name} · 暂无站内可定位菜品`;
      el.addEventListener('click', (event) => {
        event.stopPropagation();
        this.onProvince(code, feature);
      });
      this.labelLayer.append(el);
      placed.push(spot);
    }
  }

  apply() {
    if (!this.projection) return;
    const c = this.projection.project(this.view.lon, this.view.lat);
    const zoom = clamp(this.view.zoom, 1, 9);
    this.view.zoom = zoom;
    const tx = this.width / 2 - c.x * zoom;
    const ty = this.height / 2 - c.y * zoom;
    this.world.setAttribute('transform', `translate(${tx.toFixed(2)} ${ty.toFixed(2)}) scale(${zoom.toFixed(4)})`);
    this.renderProvinceLabels(this.catalog?.distribution?.[this.mode]);
    this.renderMarkers();
    this.renderUser();
    const level = zoom < 1.85 ? 'national' : zoom < 3.15 ? 'regional' : 'city';
    this.options.onView?.({
      zoom,
      level,
      center: { lon: this.view.lon, lat: this.view.lat },
      selectedCityId: this.selectedCityId
    });
  }

  screenOf(lng, lat) {
    if (!this.projection) return null;
    const p = this.projection.project(lng, lat);
    const c = this.projection.project(this.view.lon, this.view.lat);
    return {
      x: (p.x - c.x) * this.view.zoom + this.width / 2,
      y: (p.y - c.y) * this.view.zoom + this.height / 2
    };
  }

  screenToGeo(x, y) {
    if (!this.projection) return null;
    const c = this.projection.project(this.view.lon, this.view.lat);
    const baseX = c.x + (x - this.width / 2) / this.view.zoom;
    const baseY = c.y + (y - this.height / 2) / this.view.zoom;
    return this.projection.unproject(baseX, baseY);
  }

  renderMarkers() {
    if (!this.markerLayer) return;
    this.markerLayer.replaceChildren();
    this.cityEls = [];
    const candidates = (this.cities || [])
      .map((city) => ({
        city,
        count: this.cityMatchCounts.get(city.id) || 0,
        checkins: Number(city.checkinCount) || 0,
        point: this.screenOf(city.coord[0], city.coord[1])
      }))
      .filter((item) => item.point && item.count + item.checkins > 0);

    if (this.view.zoom < 1.85) {
      const clusters = [];
      for (const item of candidates.sort((a, b) => b.count - a.count)) {
        let cluster = clusters.find(
          (c) => Math.hypot(c.x - item.point.x, c.y - item.point.y) < 46
        );
        if (!cluster) {
          cluster = { x: item.point.x, y: item.point.y, items: [], count: 0, checkins: 0 };
          clusters.push(cluster);
        }
        cluster.items.push(item);
        cluster.count += item.count;
        cluster.checkins += item.checkins;
        cluster.x = cluster.items.reduce((sum, i) => sum + i.point.x, 0) / cluster.items.length;
        cluster.y = cluster.items.reduce((sum, i) => sum + i.point.y, 0) / cluster.items.length;
      }
      for (const cluster of clusters) {
        const el = document.createElement('button');
        el.type = 'button';
        el.className = `map-cluster ${cluster.items.length > 1 ? 'is-cluster' : ''}`;
        el.style.left = `${cluster.x}px`;
        el.style.top = `${cluster.y}px`;
        el.innerHTML = `<span class="map-cluster__count">${cluster.items.length > 1 ? cluster.items.length : cluster.count || cluster.checkins}</span><span class="map-cluster__dot"></span>`;
        const names = cluster.items.map((i) => i.city.name).join('、');
        el.title = `${names}${cluster.count ? ` · ${cluster.count} 道` : ''}${cluster.checkins ? ` · ${cluster.checkins} 条打卡` : ''}`;
        el.setAttribute('aria-label', el.title);
        el.addEventListener('click', (event) => {
          event.stopPropagation();
          if (cluster.items.length === 1) this.onCity(cluster.items[0].city.id);
          else this.focusCluster(cluster.items);
        });
        this.markerLayer.append(el);
      }
      return;
    }

    for (const item of candidates) {
      const { city, point } = item;
      const el = document.createElement('button');
      el.type = 'button';
      el.className = `map-city-marker ${city.id === this.selectedCityId ? 'is-selected' : ''}`;
      el.style.left = `${point.x}px`;
      el.style.top = `${point.y}px`;
      el.dataset.cityId = city.id;
      el.innerHTML = `<span class="map-city-marker__dot"></span><span class="map-city-marker__label">${city.name}<small>${item.count || item.checkins}</small></span>`;
      el.title = `${city.name} · ${item.count} 道可定位菜品${item.checkins ? ` · ${item.checkins} 条公开打卡` : ''}`;
      el.addEventListener('click', (event) => {
        event.stopPropagation();
        this.onCity(city.id);
      });
      this.markerLayer.append(el);
      this.cityEls.push(el);
    }
  }

  renderUser() {
    if (!this.userLayer) return;
    this.userLayer.replaceChildren();
    if (!this.user) return;
    const p = this.screenOf(this.user.lng, this.user.lat);
    if (!p) return;
    const dot = document.createElement('div');
    dot.className = 'map-user-dot';
    dot.style.left = `${p.x}px`;
    dot.style.top = `${p.y}px`;
    dot.title = '本次定位位置，仅用于附近美食';
    dot.innerHTML = '<span></span>';
    this.userLayer.append(dot);
  }

  setMode(mode, activeId = '') {
    this.mode = mode === 'taste' ? 'taste' : 'cuisine';
    this.activeId = activeId || '';
    this.recomputeCityMatches();
    this.renderProvinceData();
    this.apply();
  }

  setSelectedCity(cityId) {
    this.selectedCityId = cityId || '';
    this.apply();
  }

  setUserLocation(lat, lng) {
    this.user = { lat: Number(lat), lng: Number(lng) };
    this.renderUser();
  }

  clearUserLocation() {
    this.user = null;
    this.renderUser();
  }

  focusCity(cityId, zoom = 4.2) {
    const city = this.cityById?.get(cityId);
    if (!city) return;
    this.selectedCityId = cityId;
    this.view.lon = city.coord[0];
    this.view.lat = city.coord[1];
    this.view.zoom = zoom;
    this.apply();
  }

  focusCluster(items) {
    if (!items.length) return;
    const lng = items.reduce((sum, i) => sum + i.city.coord[0], 0) / items.length;
    const lat = items.reduce((sum, i) => sum + i.city.coord[1], 0) / items.length;
    this.view.lon = lng;
    this.view.lat = lat;
    this.view.zoom = Math.min(3.6, this.view.zoom + 1.25);
    this.apply();
  }

  focusProvince(adcode) {
    const feature = this.featureByCode.get(String(adcode || ''));
    if (!feature) return;
    const box = featureBounds(feature);
    if (!Number.isFinite(box.minLng)) return;
    const a = this.projection.project(box.minLng, box.maxLat);
    const b = this.projection.project(box.maxLng, box.minLat);
    const dx = Math.max(1, b.x - a.x);
    const dy = Math.max(1, b.y - a.y);
    const target = Math.min((this.width - 54) / dx, (this.height - 90) / dy);
    this.view.lon = (box.minLng + box.maxLng) / 2;
    this.view.lat = (box.minLat + box.maxLat) / 2;
    this.view.zoom = clamp(target, 1.1, 2.95);
    this.apply();
  }

  reset() {
    this.selectedCityId = '';
    this.view.zoom = 1;
    if (this.bounds) {
      this.view.lon = (this.bounds.minLng + this.bounds.maxLng) / 2;
      this.view.lat = (this.bounds.minLat + this.bounds.maxLat) / 2;
    }
    this.apply();
  }

  zoomBy(factor, anchor = null) {
    const screen = anchor || { x: this.width / 2, y: this.height / 2 };
    const geo = this.screenToGeo(screen.x, screen.y);
    this.view.zoom = clamp(this.view.zoom * factor, 1, 8);
    if (geo) {
      const p = this.projection.project(geo.lng, geo.lat);
      const base = this.projection.project(this.view.lon, this.view.lat);
      // 把缩放前的锚点地理坐标重新放回锚点屏幕位置。
      const targetBaseX = p.x - (screen.x - this.width / 2) / this.view.zoom;
      const targetBaseY = p.y - (screen.y - this.height / 2) / this.view.zoom;
      const center = this.projection.unproject(targetBaseX, targetBaseY);
      this.view.lon = center.lng;
      this.view.lat = center.lat;
      void base;
    }
    this.apply();
  }

  bindPointer() {
    const stage = this.container;
    stage.addEventListener('pointerdown', (event) => {
      if (event.button != null && event.button !== 0) return;
      // 城市点/省份文字是按钮，点击时不要让地图拖拽吞掉 click。
      if (event.target?.closest?.('button')) return;
      stage.setPointerCapture?.(event.pointerId);
      this.pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
      this.moved = false;
      if (this.pointers.size === 1) {
        this.drag = { x: event.clientX, y: event.clientY, lng: this.view.lon, lat: this.view.lat };
      } else if (this.pointers.size === 2) {
        this.pinch = this.pinchState();
      }
    });
    stage.addEventListener('pointermove', (event) => {
      if (!this.pointers.has(event.pointerId)) return;
      this.pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
      if (this.pointers.size === 1 && this.drag) {
        const dx = event.clientX - this.drag.x;
        const dy = event.clientY - this.drag.y;
        if (Math.hypot(dx, dy) > 5) this.moved = true;
        const start = this.projection.project(this.drag.lng, this.drag.lat);
        const center = this.projection.unproject(start.x - dx / this.view.zoom, start.y - dy / this.view.zoom);
        this.view.lon = clamp(center.lng, this.bounds.minLng, this.bounds.maxLng);
        this.view.lat = clamp(center.lat, this.bounds.minLat, this.bounds.maxLat);
        this.apply();
      } else if (this.pointers.size === 2 && this.pinch) {
        const next = this.pinchState();
        if (!next) return;
        this.moved = true;
        const factor = next.distance / Math.max(1, this.pinch.distance);
        const anchor = { x: next.x, y: next.y };
        this.view.zoom = clamp(this.pinch.zoom * factor, 1, 8);
        const geo = this.screenToGeo(anchor.x, anchor.y);
        if (geo) {
          const p = this.projection.project(geo.lng, geo.lat);
          const center = this.projection.unproject(
            p.x - (anchor.x - this.width / 2) / this.view.zoom,
            p.y - (anchor.y - this.height / 2) / this.view.zoom
          );
          this.view.lon = clamp(center.lng, this.bounds.minLng, this.bounds.maxLng);
          this.view.lat = clamp(center.lat, this.bounds.minLat, this.bounds.maxLat);
        }
        this.apply();
      }
    });
    const finish = (event) => {
      this.pointers.delete(event.pointerId);
      if (this.pointers.size === 0) {
        this.drag = null;
        this.pinch = null;
        setTimeout(() => {
          this.moved = false;
        }, 30);
      } else if (this.pointers.size === 1) {
        const first = this.pointers.values().next().value;
        this.drag = { x: first.x, y: first.y, lng: this.view.lon, lat: this.view.lat };
        this.pinch = null;
      }
    };
    stage.addEventListener('pointerup', finish);
    stage.addEventListener('pointercancel', finish);
    stage.addEventListener(
      'wheel',
      (event) => {
        event.preventDefault();
        const rect = stage.getBoundingClientRect();
        this.zoomBy(event.deltaY < 0 ? 1.14 : 0.88, {
          x: event.clientX - rect.left,
          y: event.clientY - rect.top
        });
      },
      { passive: false }
    );
    stage.addEventListener('dblclick', (event) => {
      const rect = stage.getBoundingClientRect();
      this.zoomBy(1.45, { x: event.clientX - rect.left, y: event.clientY - rect.top });
    });
  }

  pinchState() {
    const values = [...this.pointers.values()];
    if (values.length < 2) return null;
    const [a, b] = values;
    return {
      distance: Math.hypot(a.x - b.x, a.y - b.y),
      x: (a.x + b.x) / 2 - this.container.getBoundingClientRect().left,
      y: (a.y + b.y) / 2 - this.container.getBoundingClientRect().top,
      zoom: this.view.zoom
    };
  }

  destroy() {
    this.resizeObserver?.disconnect();
    this.container.replaceChildren();
  }
}