import { api } from '../lib/api.js';
import { currentUser } from '../lib/store.js';
import { openAuthSheet } from '../components/auth.js';
import {
  compressImage,
  emptyState,
  html,
  icon,
  image,
  openConfirm,
  pageHeader,
  qs,
  qsa,
  raw,
  toast
} from '../lib/ui.js';
import { TASTES } from '../data/taxonomy.js';
import { openLocationPicker } from '../lib/map-picker.js';
import { wgs84ToGcj02 } from '../lib/geo.js';
import {
  findCatalogCity,
  formatAccuracy,
  formatLocationAge,
  getCurrentPosition,
  reverseGeocode
} from '../lib/location.js';

function newClientId() {
  if (globalThis.crypto?.randomUUID) return globalThis.crypto.randomUUID().replace(/-/g, '');
  return `c${Date.now().toString(36)}${Math.random().toString(36).slice(2, 10)}`;
}

export default {
  title: '美食打卡 · 食有灵',
  tab: 'map',

  async mount(root, ctx) {
    const editId = ctx.params?.id || '';
    const isEdit = Boolean(editId);
    const state = {
      catalog: null,
      current: null,
      cityId: ctx.query?.city || '',
      dishName: '',
      content: '',
      tastes: new Set(),
      photos: [],
      visibility: 'public',
      sync: true,
      location: {
        latitude: null,
        longitude: null,
        accuracy: null,
        source: 'manual',
        precision: 'city'
      },
      locationLabel: '',
      locationLabelAuto: false,
      busy: false,
      clientId: newClientId(),
      loaded: false
    };

    function gate() {
      root.innerHTML = html`
        ${pageHeader({ title: '美食打卡', sub: '记录一座城市，也记录当时那一口', back: true })}
        <section class="card checkin-gate">
          <div class="checkin-gate__mark">${icon('mapPin')}</div>
          <h2>登录后留下味觉足迹</h2>
          <p>打卡会记到你的账号，并可以选择同步到广场。未登录仍可浏览地图，但不会写入任何内容。</p>
          <button class="btn btn--primary btn--wide" type="button" data-open-auth>登录 / 注册</button>
        </section>
      `;
      qs('[data-open-auth]', root)?.addEventListener('click', () => {
        openAuthSheet({ message: '登录后才能留下打卡。' });
      });
    }

    async function boot() {
      if (!currentUser()) {
        gate();
        return;
      }
      root.innerHTML = html`${pageHeader({ title: isEdit ? '编辑打卡' : '新建打卡', sub: '选择城市、写下这一口', back: true })}<div class="checkin-loading">${icon('compass')} 正在读取城市信息…</div>`;
      try {
        const catalog = await api.map.catalog();
        state.catalog = catalog;
        if (isEdit) {
          const { checkin } = await api.map.checkin(editId);
          if (!checkin?.canEdit) {
            root.innerHTML = html`
              ${pageHeader({ title: '编辑打卡', back: true })}
              ${emptyState({ iconName: 'lock', title: '没有编辑权限', text: '只能编辑自己创建的打卡。' })}
            `;
            return;
          }
          state.current = checkin;
          state.cityId = checkin.cityId || '';
          // 新记录读 dishName；旧记录回退到关联图鉴菜名，编辑时直接变成可改的文本。
          state.dishName = checkin.dishName || checkin.dish?.name || '';
          state.content = checkin.content || '';
          state.tastes = new Set(checkin.tasteTags || []);
          state.photos = (checkin.photos || []).map((url, index) => ({ id: `old-${index}`, url, status: 'done' }));
          state.visibility = checkin.visibility || 'public';
          state.sync = Boolean(checkin.postId);
          state.location = {
            latitude: checkin.latitude,
            longitude: checkin.longitude,
            accuracy: checkin.locationAccuracy,
            source: checkin.locationSource || 'manual',
            precision: checkin.locationPrecision || 'city'
          };
          state.locationLabel = checkin.locationLabel || '';
        }
        if (!state.cityId && ctx.query?.city) state.cityId = ctx.query.city;
        if (!state.cityId && state.catalog.cities.length) {
          // 不预设城市；让用户明确选择，避免把打卡记到错误城市。
          state.cityId = '';
        }
        state.loaded = true;
        render();
      } catch (error) {
        root.innerHTML = html`
          ${pageHeader({ title: isEdit ? '编辑打卡' : '新建打卡', back: true })}
          <div class="card checkin-error">
            <h2>暂时打不开打卡</h2>
            <p>${error?.message || '城市数据加载失败'}</p>
            <button class="btn btn--primary" type="button" data-retry>重新加载</button>
          </div>
        `;
        qs('[data-retry]', root)?.addEventListener('click', boot);
      }
    }

    function cityOptions() {
      return (state.catalog?.cities || [])
        .map(
          (city) =>
            `<option value="${city.id}" ${state.cityId === city.id ? 'selected' : ''}>${city.name} · ${city.provinceName}</option>`
        )
        .join('');
    }

    function locationSummary() {
      const loc = state.location;
      if (loc.precision === 'exact' && Number.isFinite(loc.latitude)) {
        return {
          tone: 'exact',
          title: '精确位置已记录',
          text:
            loc.source === 'manual'
              ? '这是你在图上手动选定的位置。公开打卡会显示这个精确坐标，发布前会再次确认。'
              : `本次定位精度${formatAccuracy(loc.accuracy) || '未知'}。公开打卡会显示精确坐标，请确认你真的愿意公开。`
        };
      }
      if (loc.source === 'gps' && Number.isFinite(loc.latitude)) {
        return {
          tone: 'city',
          title: '已获取本次位置，按城市展示',
          text: `地图只显示到城市中心；坐标仅用于计算附近，不向公开地图暴露精确点。定位精度${formatAccuracy(loc.accuracy) || '未知'}。`
        };
      }
      return {
        tone: 'manual',
        title: state.cityId ? '手动选择城市' : '还没有选择位置',
        text: '不定位也能打卡。城市是你实际吃饭的城市，不是手机现在所在的城市。'
      };
    }

    function renderLocation() {
      const box = qs('[data-location-box]', root);
      if (!box) return;
      const summary = locationSummary();
      box.innerHTML = html`
        <div class="checkin-location__status checkin-location__status--${summary.tone}">
          <span class="checkin-location__dot"></span>
          <div><strong>${summary.title}</strong><p>${summary.text}</p></div>
        </div>
        <div class="checkin-location__actions">
          <button class="btn btn--ghost btn--sm" type="button" data-use-gps>${icon('mapPin')} 使用当前位置</button>
          <button class="btn btn--ghost btn--sm" type="button" data-pick-map>${icon('globe')} 在地图上选点</button>
          ${state.location.precision === 'exact'
            ? html`<button class="btn btn--ghost btn--sm" type="button" data-use-city>只记录到城市</button>`
            : html`<button class="btn btn--ghost btn--sm" type="button" data-use-exact ${Number.isFinite(state.location.latitude) ? '' : 'disabled'}>精确到店</button>`}
        </div>
        <p class="checkin-location__hint">当前位置 ≠ 吃饭地点。你可以修改城市；精确坐标只有你主动确认后才会公开。</p>
      `;
      qs('[data-use-gps]', box)?.addEventListener('click', useGps);
      qs('[data-pick-map]', box)?.addEventListener('click', pickOnMap);
      qs('[data-use-city]', box)?.addEventListener('click', useCityPrecision);
      qs('[data-use-exact]', box)?.addEventListener('click', useExactLocation);
    }

    function renderPhotos() {
      const box = qs('[data-photos]', root);
      if (!box) return;
      box.innerHTML = html`
        ${state.photos.map(
          (photo) => html`
            <figure class="checkin-photo ${photo.status === 'error' ? 'is-error' : ''}">
              ${photo.url || photo.localUrl
                ? image(photo.url || photo.localUrl, '打卡照片', { className: 'checkin-photo__img' })
                : html`<span class="checkin-photo__placeholder">${icon('image')}</span>`}
              ${photo.status === 'uploading'
                ? html`<figcaption class="checkin-photo__state">${icon('refresh')} 上传中…</figcaption>`
                : photo.status === 'error'
                  ? html`<figcaption class="checkin-photo__state">上传失败 <button type="button" data-retry-photo="${photo.id}">重试</button></figcaption>`
                  : ''}
              <button class="checkin-photo__remove" type="button" data-remove-photo="${photo.id}" aria-label="移除照片">${icon('close')}</button>
            </figure>
          `
        )}
        ${state.photos.length < 6
          ? html`<label class="checkin-photo-add">
              ${icon('camera')}<span>加照片</span>
              <input type="file" accept="image/*" multiple data-photo-input hidden />
            </label>`
          : ''}
      `;
      qs('[data-photo-input]', box)?.addEventListener('change', addPhotos);
      qsa('[data-remove-photo]', box).forEach((button) => {
        button.addEventListener('click', () => {
          state.photos = state.photos.filter((photo) => photo.id !== button.dataset.removePhoto);
          renderPhotos();
        });
      });
      qsa('[data-retry-photo]', box).forEach((button) => {
        button.addEventListener('click', () => retryPhoto(button.dataset.retryPhoto));
      });
    }

    function render() {
      if (!state.loaded) return;
      root.innerHTML = html`
        ${pageHeader({
          title: isEdit ? '编辑打卡' : '新建打卡',
          sub: '真实的人、城市与一口味道',
          back: true,
          actions: html`<button class="btn btn--primary btn--sm" type="submit" form="checkin-form" data-submit>${isEdit ? '保存' : '发布'}</button>`
        })}
        <form id="checkin-form" class="checkin-form" data-checkin-form novalidate>
          <section class="card checkin-section">
            <div class="checkin-section__head">
              <h2>${icon('mapPin')} 在哪里吃</h2>
              <span class="checkin-required">必填</span>
            </div>
            <label class="field">
              <span>城市 <em>*</em></span>
              <select name="cityId" data-city-select required>
                <option value="">选择你实际吃饭的城市</option>
                ${raw(cityOptions())}
              </select>
            </label>
            <label class="field">
              <span>店名 / 街区 / 位置描述 <small>可选，会显示在公开打卡里</small></span>
              <input type="text" name="locationLabel" maxlength="60" value="${state.locationLabel}" placeholder="例如：宽窄巷子附近、家里、某家小馆" data-location-label />
            </label>
            <div class="checkin-location" data-location-box></div>
          </section>

          <section class="card checkin-section">
            <div class="checkin-section__head">
              <h2>${icon('flame')} 吃了什么</h2>
              <span class="checkin-optional">可选</span>
            </div>
            <label class="field">
              <span>吃了什么 <small>手动填写，可以写多道菜</small></span>
              <input
                type="text"
                name="dishName"
                maxlength="120"
                value="${state.dishName}"
                placeholder="记录今天吃了什么，例如：麻辣小龙虾、家常红烧肉……"
                autocomplete="off"
                data-dish-name
              />
            </label>
            <p class="checkin-field-note">按你实际吃的写，可以写多道菜；不填也可以。发布后这段描述会出现在广场和地图里。</p>
          </section>

          <section class="card checkin-section">
            <div class="checkin-section__head">
              <h2>${icon('edit')} 这一口怎么样</h2>
              <span class="checkin-required">至少 2 个字</span>
            </div>
            <label class="field">
              <span>味觉日记 <em>*</em></span>
              <textarea name="content" rows="5" maxlength="800" data-content placeholder="当时吃到什么、和谁、店里是什么样子。真实一点，不用写成广告。">${state.content}</textarea>
              <small class="checkin-counter" data-counter>${state.content.length} / 800</small>
            </label>
            <div class="field">
              <span>口味标签 <small>最多 8 个</small></span>
              <div class="checkin-tastes">
                ${TASTES.map(
                  (taste) => html`<button type="button" class="taste-chip ${state.tastes.has(taste.id) ? 'is-active' : ''}" data-taste="${taste.id}">${taste.name}</button>`
                )}
              </div>
            </div>
          </section>

          <section class="card checkin-section">
            <div class="checkin-section__head">
              <h2>${icon('camera')} 照片</h2>
              <span class="checkin-optional">最多 6 张</span>
            </div>
            <div class="checkin-photos" data-photos></div>
            <p class="checkin-field-note">先压缩再上传；上传失败会保留失败状态，不会假装成功。同步到广场时只带前 3 张。</p>
          </section>

          <section class="card checkin-section">
            <div class="checkin-section__head">
              <h2>${icon('lock')} 谁可以看到</h2>
              <span class="checkin-optional">默认公开</span>
            </div>
            <div class="checkin-privacy">
              <label class="checkin-radio">
                <input type="radio" name="visibility" value="public" ${state.visibility === 'public' ? 'checked' : ''} data-visibility />
                <span><strong>公开到地图</strong><small>其他食客能在城市面板看到；默认只到城市级。</small></span>
              </label>
              <label class="checkin-radio">
                <input type="radio" name="visibility" value="private" ${state.visibility === 'private' ? 'checked' : ''} data-visibility />
                <span><strong>只给自己看</strong><small>不进入公开地图，只出现在「我的美食足迹」。</small></span>
              </label>
            </div>
            <label class="checkin-sync ${state.visibility === 'private' ? 'is-disabled' : ''}">
              <input type="checkbox" data-sync ${state.sync && state.visibility === 'public' ? 'checked' : ''} ${state.visibility === 'private' ? 'disabled' : ''} />
              <span><strong>同步到广场</strong><small>生成一条「美食打卡」帖子。失败时先保留打卡，可在详情页重试。</small></span>
            </label>
            ${state.current?.postId
              ? html`<p class="checkin-field-note checkin-field-note--warn">这条打卡已有一条广场帖子。改为私密时，系统会询问是否同时隐藏帖子。</p>`
              : ''}
          </section>

          <div class="checkin-submit">
            <button class="btn btn--primary btn--wide" type="submit" data-submit-main>${isEdit ? '保存修改' : '发布美食打卡'}</button>
            <p>${isEdit ? '保存后会同步更新已关联的广场帖子（如果存在）。' : '发布前不会上传任何内容；照片先上传，再写入打卡。'}</p>
          </div>
        </form>
      `;

      const citySelect = qs('[data-city-select]', root);
      citySelect?.addEventListener('change', () => {
        state.cityId = citySelect.value;
        // 换城市后原 GPS 坐标不再对应当前吃饭地点，避免把 A 城坐标记到 B 城。
        state.location.latitude = null;
        state.location.longitude = null;
        state.location.accuracy = null;
        state.location.source = 'manual';
        state.location.precision = 'city';
        if (state.locationLabelAuto) {
          state.locationLabel = '';
          state.locationLabelAuto = false;
          const labelInput = qs('[data-location-label]', root);
          if (labelInput) labelInput.value = '';
        }
        renderLocation();
      });
      qs('[data-dish-name]', root)?.addEventListener('input', (event) => {
        state.dishName = event.target.value;
      });
      const content = qs('[data-content]', root);
      content?.addEventListener('input', () => {
        state.content = content.value;
        const counter = qs('[data-counter]', root);
        if (counter) counter.textContent = `${content.value.length} / 800`;
      });
      qsa('[data-taste]', root).forEach((button) => {
        button.addEventListener('click', () => {
          const id = button.dataset.taste;
          if (state.tastes.has(id)) state.tastes.delete(id);
          else state.tastes.add(id);
          button.classList.toggle('is-active', state.tastes.has(id));
        });
      });
      qs('[data-location-label]', root)?.addEventListener('input', (event) => {
        state.locationLabel = event.target.value;
        state.locationLabelAuto = false;
      });
      qsa('[data-visibility]', root).forEach((radio) => {
        radio.addEventListener('change', () => {
          state.visibility = radio.value === 'private' ? 'private' : 'public';
          const sync = qs('[data-sync]', root);
          if (sync) {
            sync.disabled = state.visibility === 'private';
            if (state.visibility === 'private') {
              state.sync = false;
              sync.checked = false;
            }
          }
          const label = sync?.closest('.checkin-sync');
          label?.classList.toggle('is-disabled', state.visibility === 'private');
        });
      });
      qs('[data-sync]', root)?.addEventListener('change', (event) => {
        state.sync = event.target.checked;
      });
      qs('[data-checkin-form]', root)?.addEventListener('submit', submit);
      renderPhotos();
      renderLocation();
    }

    async function addPhotos(event) {
      const input = event.target;
      const files = [...(input.files || [])].slice(0, 6 - state.photos.length);
      input.value = '';
      for (const file of files) {
        if (!/^image\//.test(file.type)) {
          toast('只能选图片文件', 'warn');
          continue;
        }
        if (file.size > 12 * 1024 * 1024) {
          toast('单张图片不能超过 12MB', 'warn');
          continue;
        }
        const photo = {
          id: `local-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
          localUrl: '',
          url: '',
          status: 'uploading',
          error: ''
        };
        state.photos.push(photo);
        renderPhotos();
        try {
          photo.localUrl = await compressImage(file, 1600, 0.82, true);
          renderPhotos();
          const uploaded = await api.upload(photo.localUrl);
          photo.url = uploaded.url;
          photo.localUrl = '';
          photo.status = 'done';
        } catch (error) {
          photo.status = 'error';
          photo.error = error?.message || '上传失败';
        }
        renderPhotos();
      }
    }

    async function retryPhoto(id) {
      const photo = state.photos.find((item) => item.id === id);
      if (!photo || photo.status !== 'error') return;
      photo.status = 'uploading';
      renderPhotos();
      try {
        if (!photo.localUrl) throw new Error('原图已丢失，请移除后重新选择');
        const uploaded = await api.upload(photo.localUrl);
        photo.url = uploaded.url;
        photo.localUrl = '';
        photo.status = 'done';
      } catch (error) {
        photo.status = 'error';
        photo.error = error?.message || '上传失败';
        toast(photo.error, 'err', 3200);
      }
      renderPhotos();
    }

    async function pickOnMap() {
      const city = state.catalog?.cities?.find((item) => item.id === state.cityId);
      let center = null;
      if (Number.isFinite(state.location.latitude) && Number.isFinite(state.location.longitude)) {
        const gcj = wgs84ToGcj02(state.location.longitude, state.location.latitude);
        if (Number.isFinite(gcj.lat)) center = { lat: gcj.lat, lng: gcj.lng };
      } else if (Array.isArray(city?.coord) && city.coord.length >= 2) {
        // 城市中心是 WGS84，选点底图是 GCJ-02；不转换会让初始视野偏到隔壁街区。
        const gcj = wgs84ToGcj02(city.coord[0], city.coord[1]);
        if (Number.isFinite(gcj.lat)) center = { lat: gcj.lat, lng: gcj.lng };
      }
      const picked = await openLocationPicker({
        lat: center?.lat ?? 35.4,
        lng: center?.lng ?? 104.2,
        zoom: center ? 13 : 4,
        initial: state.location.precision === 'exact' && Number.isFinite(state.location.latitude)
          ? { lat: state.location.latitude, lng: state.location.longitude }
          : null
      });
      if (!picked) return;
      try {
        // 选点得到的是 GCJ-02 底图坐标，openLocationPicker 已转回 WGS84。
        // 仍要逆地理确认城市，避免把 A 城点选记到 B 城。
        const address = await reverseGeocode(picked.lat, picked.lng);
        const matched = findCatalogCity(state.catalog?.cities || [], address);
        if (!matched) {
          throw new Error(
            `这个位置解析为${[address.city, address.district].filter(Boolean).join('·') || '未知城市'}，站内暂未收录该城市，请先手动选择实际吃饭城市`
          );
        }
        state.cityId = matched.id;
        const citySelect = qs('[data-city-select]', root);
        if (citySelect) citySelect.value = matched.id;
        state.location = {
          latitude: picked.lat,
          longitude: picked.lng,
          accuracy: null,
          source: 'manual',
          precision: 'exact'
        };
        if (!state.locationLabel.trim()) {
          state.locationLabel = [address.district, address.street].filter(Boolean).join(' · ');
          state.locationLabelAuto = Boolean(state.locationLabel);
          const labelInput = qs('[data-location-label]', root);
          if (labelInput) labelInput.value = state.locationLabel;
        }
        renderLocation();
        toast('已选定地图位置；发布前会再次确认是否公开精确坐标', 'success', 3600);
      } catch (error) {
        toast(error?.message || '这个位置暂时无法确认城市，请换一个点', 'err', 4200);
      }
    }

    function useCityPrecision() {
      state.location.precision = 'city';
      state.location.latitude = null;
      state.location.longitude = null;
      state.location.accuracy = null;
      if (state.locationLabelAuto) {
        state.locationLabel = '';
        state.locationLabelAuto = false;
        const labelInput = qs('[data-location-label]', root);
        if (labelInput) labelInput.value = '';
      }
      renderLocation();
      toast('只记录到城市，不再公开精确坐标', 'info', 2200);
    }

    async function useExactLocation() {
      if (!Number.isFinite(state.location.latitude)) {
        toast('先使用当前位置，才能选择精确到店', 'warn');
        return;
      }
      const approved = await openConfirm({
        title: '公开精确位置？',
        message: '精确到店会保存并公开经纬度。请只在你愿意让别人看到这个位置时使用；随时可以改回只记录城市。',
        confirmText: '我确认公开精确位置'
      });
      if (!approved) return;
      state.location.precision = 'exact';
      renderLocation();
    }

    async function useGps() {
      const approved = await openConfirm({
        title: '使用本次位置？',
        message:
          '只在前台获取一次，用设备 GPS 解析省、市、区县，不会用 IP 猜城市。不会后台追踪，也不会自动把精确坐标公开。',
        confirmText: '允许本次定位'
      });
      if (!approved) return;
      try {
        const pos = await getCurrentPosition();
        if (pos.stale) {
          const approved = await openConfirm({
            title: '当前没有新定位',
            message: `系统只返回了${formatLocationAge(pos.ageMs)}的缓存位置。如果你已经移动，它可能不是你现在所在的城市；仍要使用它吗？`,
            confirmText: '使用上次位置'
          });
          if (!approved) {
            toast('已取消使用上次位置；可手动选择城市', 'info', 2800);
            return;
          }
        }
        const address = await reverseGeocode(pos.latitude, pos.longitude);
        const city = findCatalogCity(state.catalog?.cities || [], address);
        if (!city) {
          throw new Error(
            `当前位置解析为${[address.city, address.district].filter(Boolean).join('·') || '未知城市'}，站内暂未收录该城市，请手动选择实际吃饭城市`
          );
        }
        state.cityId = city.id;
        state.location = {
          latitude: pos.latitude,
          longitude: pos.longitude,
          accuracy: pos.accuracy,
          source: 'gps',
          precision: 'city'
        };
        const citySelect = qs('[data-city-select]', root);
        if (citySelect) citySelect.value = city.id;
        renderLocation();
        toast(
          `已定位到${[address.city, address.district, address.street].filter(Boolean).join('·')}${pos.stale ? `（系统上次位置，${formatLocationAge(pos.ageMs)}）` : ''}；默认按城市展示`,
          'success',
          3600
        );
      } catch (error) {
        toast(error?.message || '定位失败，请手动选择城市', 'err', 3800);
      }
    }

    async function submit(event) {
      event.preventDefault();
      if (state.busy) return;
      if (!currentUser()) {
        openAuthSheet({ message: '登录后才能发布打卡。' });
        return;
      }
      state.content = String(qs('[data-content]', root)?.value || state.content).trim();
      state.dishName = String(qs('[data-dish-name]', root)?.value || state.dishName).trim().slice(0, 120);
      if (state.content.length < 2) {
        toast('写两句吧，至少 2 个字', 'err');
        qs('[data-content]', root)?.focus();
        return;
      }
      if (!state.cityId) {
        toast('请选择你实际吃饭的城市', 'err');
        qs('[data-city-select]', root)?.focus();
        return;
      }
      if (state.photos.some((photo) => photo.status === 'uploading')) {
        toast('照片还在上传，请稍等', 'warn');
        return;
      }
      if (state.photos.some((photo) => photo.status === 'error')) {
        toast('有照片上传失败，请重试或移除后再发布', 'err');
        return;
      }
      const visiblePublic = state.visibility === 'public';
      if (visiblePublic && state.location.precision === 'exact') {
        const approved = await openConfirm({
          title: '精确位置会公开',
          message: '这条打卡会公开显示精确经纬度。确认继续吗？',
          confirmText: '确认公开'
        });
        if (!approved) return;
      }
      let hidePost = false;
      if (isEdit && state.visibility === 'private' && state.current?.postId) {
        const approved = await openConfirm({
          title: '同时隐藏广场帖子？',
          message: '打卡改为私密后，已经同步到广场的帖子不应继续公开。确认后会把关联帖子隐藏；也可以取消，先保持公开。',
          confirmText: '隐藏帖子并保存'
        });
        if (!approved) return;
        hidePost = true;
      }

      state.busy = true;
      const buttons = qsa('[data-submit], [data-submit-main]', root);
      buttons.forEach((button) => {
        button.disabled = true;
        button.dataset.label = button.textContent;
        button.textContent = isEdit ? '保存中…' : '发布中…';
      });
      const payload = {
        cityId: state.cityId,
        dishName: state.dishName || '',
        locationLabel: state.locationLabel.trim(),
        latitude: state.location.latitude,
        longitude: state.location.longitude,
        locationAccuracy: state.location.accuracy,
        locationSource: state.location.source,
        locationPrecision: state.location.precision,
        visibility: state.visibility,
        content: state.content,
        tasteTags: [...state.tastes],
        photos: state.photos.filter((photo) => photo.status === 'done').map((photo) => photo.url).filter(Boolean),
        syncToCommunity: state.visibility === 'public' && state.sync
      };
      if (isEdit) payload.hidePost = hidePost;
      try {
        const result = isEdit
          ? await api.map.updateCheckin(editId, payload)
          : await api.map.createCheckin({ ...payload, clientId: state.clientId });
        const checkin = result.checkin;
        if (result.syncError) {
          toast('打卡已保存，但广场同步失败；去详情页可以重试', 'warn', 5200);
        } else if (result.postSyncError) {
          toast('打卡已保存，但关联帖子同步有异常；详情页可继续处理', 'warn', 4600);
        } else {
          toast(isEdit ? '打卡已更新' : '已留下美食足迹', 'ok', 2200);
        }
        state.busy = false;
        window.dispatchEvent(new CustomEvent('fs:checkins-changed', { detail: { id: checkin?.id || '' } }));
        if (checkin?.id) ctx.navigate(`/checkins/${encodeURIComponent(checkin.id)}`, { replace: true });
      } catch (error) {
        state.busy = false;
        buttons.forEach((button) => {
          button.disabled = false;
          button.textContent = button.dataset.label || (isEdit ? '保存' : '发布');
        });
        toast(error?.message || '发布失败，内容还在，请稍后再试', 'err', 4600);
      }
    }

    await boot();
    return {
      onAuth() {
        if (currentUser() && !state.loaded) void boot();
      }
    };
  }
};