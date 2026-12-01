/**
 * 打卡位置选点器。
 *
 * 底图与主地图一致使用高德 GCJ-02 栅格瓦片；用户点选后先转回 WGS84 再交给
 * 打卡接口，保证“看到的位置”和“保存的位置”一致。只有用户真的点过地图，
 * 才允许确认精确坐标，不会把城市中心默认当成门店位置。
 */
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import { openSheet, html, qs } from './ui.js';
import { gcj02ToWgs84, wgs84ToGcj02 } from './geo.js';

const TILE_URL =
  'https://webrd0{s}.is.autonavi.com/appmaptile?lang=zh_cn&size=1&scale=1&style=8&x={x}&y={y}&z={z}';

export function openLocationPicker({
  lat = 35.4,
  lng = 104.2,
  zoom = 12,
  initial = null,
  title = '在地图上选点'
} = {}) {
  return new Promise((resolve) => {
    let map = null;
    let marker = null;
    let picked = null;
    let settled = false;

    const cleanup = () => {
      try {
        map?.remove();
      } catch {
        /* 面板关闭时 Leaflet 已销毁 */
      }
      map = null;
      marker = null;
    };
    const settle = (value) => {
      if (settled) return;
      settled = true;
      cleanup();
      resolve(value);
    };

    const sheet = openSheet({
      title,
      sub: '拖动地图找到你实际吃饭的位置，再点一下地图落点',
      content: html`
        <div class="map-picker">
          <div class="map-picker__canvas" data-map-picker-canvas></div>
          <div class="map-picker__bar">
            <span data-map-picker-coords>还没有选点</span>
            <span class="map-picker__hint">精确坐标会先保存，公开前还会再次向你确认</span>
          </div>
          <div class="sheet-actions">
            <button class="btn btn--ghost" type="button" data-picker-cancel>取消</button>
            <button class="btn btn--primary" type="button" data-picker-confirm disabled>使用这个位置</button>
          </div>
        </div>
      `,
      onMount(body, close) {
        const canvas = qs('[data-map-picker-canvas]', body);
        const coordText = qs('[data-map-picker-coords]', body);
        const confirm = qs('[data-picker-confirm]', body);
        const rootLayer = body.closest('.sheet-layer') || body;

        map = L.map(canvas, {
          zoomControl: true,
          attributionControl: false,
          minZoom: 3,
          maxZoom: 18,
          zoomSnap: 0.5,
          wheelPxPerZoomLevel: 80,
          tap: false
        }).setView([Number(lat) || 35.4, Number(lng) || 104.2], Number(zoom) || 12);
        L.tileLayer(TILE_URL, {
          subdomains: ['1', '2', '3', '4'],
          maxZoom: 18,
          className: 'map-base-tiles'
        }).addTo(map);

        const paint = () => {
          if (!picked) return;
          coordText.textContent = `${picked.lat.toFixed(5)}, ${picked.lng.toFixed(5)}`;
          confirm.disabled = false;
        };

        const setPoint = (ll) => {
          const gcjLat = Number(ll.lat);
          const gcjLng = Number(ll.lng);
          if (!Number.isFinite(gcjLat) || !Number.isFinite(gcjLng)) return;
          const wgs = gcj02ToWgs84(gcjLng, gcjLat);
          picked = { lat: wgs.lat, lng: wgs.lng, gcjLat, gcjLng };
          if (!marker) {
            marker = L.marker([gcjLat, gcjLng], {
              icon: L.divIcon({
                className: 'map-picker-pin-wrap',
                html: '<span class="map-picker-pin"><span></span></span>',
                iconSize: [30, 38],
                iconAnchor: [15, 34]
              }),
              keyboard: false
            }).addTo(map);
          } else {
            marker.setLatLng([gcjLat, gcjLng]);
          }
          paint();
        };

        if (initial && Number.isFinite(Number(initial.lat)) && Number.isFinite(Number(initial.lng))) {
          const g = wgs84ToGcj02(Number(initial.lng), Number(initial.lat));
          map.setView([g.lat, g.lng], Math.max(13, Number(zoom) || 12));
          setPoint({ lat: g.lat, lng: g.lng });
        }

        map.on('click', (event) => setPoint(event.latlng));
        qs('[data-picker-cancel]', body)?.addEventListener('click', () => {
          settle(null);
          close();
        });
        rootLayer.querySelectorAll('[data-sheet-close]').forEach((button) => {
          button.addEventListener('click', () => settle(null));
        });
        confirm.addEventListener('click', () => {
          if (!picked) return;
          const value = { lat: picked.lat, lng: picked.lng, gcjLat: picked.gcjLat, gcjLng: picked.gcjLng };
          settle(value);
          close();
        });
        requestAnimationFrame(() => map?.invalidateSize({ pan: false }));
        setTimeout(() => map?.invalidateSize({ pan: false }), 180);
      }
    });

    // 背景点击 / 返回键关闭也要结束 Promise，避免调用方一直等待。
    sheet.root.addEventListener('click', (event) => {
      if (event.target.closest('[data-sheet-close]')) settle(null);
    });
  });
}