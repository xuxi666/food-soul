/**
 * APP 独立中国美食地图引擎。
 *
 * 底图使用高德 GCJ-02 栅格瓦片，行政区划使用 DataV 边界，菜品标记按城市真实中心
 * 锚定；GPS 只在显示层从 WGS84 转 GCJ-02。没有用静态截图冒充地图，也没有把
 * 城市中心坐标伪装成餐馆地址。
 */
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import 'leaflet.markercluster';
import 'leaflet.markercluster/dist/MarkerCluster.css';
import 'leaflet.markercluster/dist/MarkerCluster.Default.css';
import { api } from './api.js';
import { sameAdminName, wgs84ToGcj02 } from './geo.js';
import { MAP_NEUTRAL, colorForCategory } from '../data/map-taxonomy.js';

const TILE_URL =
  'https://webrd0{s}.is.autonavi.com/appmaptile?lang=zh_cn&size=1&scale=1&style=8&x={x}&y={y}&z={z}';
const TILE_SUBDOMAINS = ['1', '2', '3', '4'];
const TILE_ATTRIBUTION = '底图 © 高德地图 · 行政区划 © 阿里云 DataV.GeoAtlas';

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

function imageUrl(value) {
  return String(value || '').replace(/^\/+/, '/');
}

export class ChinaMap {
  constructor(container, options = {}) {
    this.container = container;
    this.options = options;
    this.onProvince = options.onProvince || (() => {});
    this.onCity = options.onCity || (() => {});
    this.onDish = options.onDish || (() => {});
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
    this.cityCluster = null;
    this.dishCluster = null;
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
    this.selectedDishId = '';
    this.view = { lon: 104.2, lat: 35.4, zoom: 4, level: 'national', selectedCityId: '' };
    this.width = 0;
    this.height = 0;
    this.geoLoaded = false;
    this.viewFrame = 0;
    this.tileWarning = null;
    this.attribution = null;
    this.resizeObserver = null;
    this.loadedCities = false;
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
          interactive: false
        }),
        interactive: false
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
    this.buildCityMarkers();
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

  cityMarkerHtml(city, dishes) {
    const lead = dishes[0];
    const thumb = lead?.image
      ? `<img src="${escapeHtml(imageUrl(lead.image))}" alt="" loading="lazy" />`
      : '<span class="map-city-pin__empty">食</span>';
    return `<span class="map-city-pin" data-city="${escapeHtml(city.id)}">
      <span class="map-city-pin__thumb">${thumb}</span>
      <span class="map-city-pin__text"><strong>${escapeHtml(city.name)}</strong><small>${dishes.length} 道</small></span>
    </span>`;
  }

  buildCityMarkers() {
    if (!this.map) return;
    if (this.cityCluster) this.map.removeLayer(this.cityCluster);
    this.cityCluster = L.markerClusterGroup({
      maxClusterRadius: 34,
      showCoverageOnHover: false,
      spiderfyOnMaxZoom: false,
      zoomToBoundsOnClick: true,
      disableClusteringAtZoom: 7,
      iconCreateFunction: (cluster) =>
        L.divIcon({
          className: 'map-city-cluster-wrap',
          html: `<span class="map-city-cluster"><b>${cluster.getChildCount()}</b><small>城</small></span>`,
          iconSize: [38, 38],
          iconAnchor: [19, 19]
        })
    });
    this.cityMarkers.clear();
    for (const city of this.catalog?.cities || []) {
      const dishes = this.filteredDishes(city.id);
      if (!dishes.length || !Array.isArray(city.coord)) continue;
      const marker = L.marker([city.coord[1], city.coord[0]], {
        icon: L.divIcon({
          className: 'map-city-pin-wrap',
          html: this.cityMarkerHtml(city, dishes),
          iconSize: [156, 38],
          iconAnchor: [20, 19]
        }),
        riseOnHover: true,
        keyboard: false
      });
      marker.options.cityId = city.id;
      marker.on('click', () => this.onCity(city.id));
      this.cityMarkers.set(city.id, marker);
      this.cityCluster.addLayer(marker);
    }
    if (this.map.getZoom() < 7.4) this.cityCluster.addTo(this.map);
  }

  dishMarkerHtml(dish) {
    const img = dish.image
      ? `<img src="${escapeHtml(imageUrl(dish.image))}" alt="${escapeHtml(dish.name)}" loading="lazy" />`
      : '<span class="map-dish-marker__empty">食</span>';
    return `<span class="map-dish-marker ${this.selectedDishId === dish.id ? 'is-selected' : ''}" title="${escapeHtml(`${dish.name} · ${dish.cityName || ''}`)}">
      ${img}<span class="map-dish-marker__caption">${escapeHtml(dish.name)}</span>
    </span>`;
  }

  buildDishMarkers() {
    if (!this.map) return;
    if (this.dishCluster) this.map.removeLayer(this.dishCluster);
    this.dishMarkerById.clear();
    this.dishCluster = L.markerClusterGroup({
      maxClusterRadius: 42,
      showCoverageOnHover: false,
      spiderfyOnMaxZoom: true,
      zoomToBoundsOnClick: false,
      removeOutsideVisibleBounds: true,
      iconCreateFunction: (cluster) => {
        const children = cluster.getAllChildMarkers();
        const dishes = children.map((m) => m.options.dish).filter(Boolean);
        const images = dishes
          .slice(0, 3)
          .map((dish) =>
            dish.image
              ? `<img src="${escapeHtml(imageUrl(dish.image))}" alt="" loading="lazy" />`
              : '<i class="map-dish-cluster__empty">食</i>'
          )
          .join('');
        return L.divIcon({
          className: 'map-dish-cluster-wrap',
          html: `<span class="map-dish-cluster"><span class="map-dish-cluster__stack">${images}</span><b>${dishes.length}</b><small>道</small></span>`,
          iconSize: [68, 52],
          iconAnchor: [34, 26]
        });
      }
    });
    for (const dish of this.filteredDishes()) {
      const city = this.cityById.get(dish.cityId);
      if (!city || !Array.isArray(city.coord)) continue;
      const marker = L.marker([city.coord[1], city.coord[0]], {
        icon: L.divIcon({
          className: 'map-dish-marker-wrap',
          html: this.dishMarkerHtml(dish),
          iconSize: [50, 50],
          iconAnchor: [25, 25]
        }),
        riseOnHover: true,
        keyboard: true
      });
      marker.options.dish = dish;
      marker.on('click', () => {
        this.selectDish(dish.id);
        this.onDish(dish.id, dish);
      });
      this.dishMarkerById.set(dish.id, marker);
      this.dishCluster.addLayer(marker);
    }
    this.dishCluster.on('clusterclick', (event) => {
      L.DomEvent.stopPropagation(event);
      const dishes = event.layer
        .getAllChildMarkers()
        .map((marker) => marker.options.dish)
        .filter(Boolean);
      if (this.options.onCluster) this.onCluster(dishes);
      else event.layer.zoomToBounds();
    });
    if (this.map.getZoom() >= 7.4) this.dishCluster.addTo(this.map);
  }

  selectDish(dishId) {
    this.selectedDishId = dishId || '';
    for (const [id, marker] of this.dishMarkerById) {
      const dish = marker.options.dish;
      marker.setIcon(
        L.divIcon({
          className: 'map-dish-marker-wrap',
          html: this.dishMarkerHtml(dish),
          iconSize: [50, 50],
          iconAnchor: [25, 25]
        })
      );
      if (id === this.selectedDishId) marker.setZIndexOffset(900);
      else marker.setZIndexOffset(0);
    }
  }

  setMode(mode, activeId = '') {
    this.mode = mode === 'taste' ? 'taste' : 'cuisine';
    this.activeId = activeId || '';
    this.applyProvinceStyles();
    this.buildCityMarkers();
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
        interactive: false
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
    if (this.cityCluster) {
      if (zoom < 7.4 && !this.map.hasLayer(this.cityCluster)) this.cityCluster.addTo(this.map);
      if (zoom >= 7.4 && this.map.hasLayer(this.cityCluster)) this.map.removeLayer(this.cityCluster);
    }
    if (this.dishCluster) {
      if (zoom >= 7.4 && !this.map.hasLayer(this.dishCluster)) this.dishCluster.addTo(this.map);
      if (zoom < 7.4 && this.map.hasLayer(this.dishCluster)) this.map.removeLayer(this.dishCluster);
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