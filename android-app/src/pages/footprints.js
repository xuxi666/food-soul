import { api } from '../lib/api.js';
import { currentUser } from '../lib/store.js';
import { openAuthSheet } from '../components/auth.js';
import {
  emptyState,
  formatTime,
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
import { ChinaMap } from '../lib/map-engine.js';
import { colorForCategory } from '../data/map-taxonomy.js';
import { CUISINES, TASTES } from '../data/taxonomy.js';
import { scrollWindowTo } from '../lib/view-state.js';

function monthLabel(month) {
  return `${String(month).padStart(2, '0')} 月`;
}

function short(text, length = 74) {
  const value = String(text || '').replace(/\s+/g, ' ').trim();
  return value.length > length ? `${value.slice(0, length)}…` : value;
}

export default {
  title: '我的美食足迹 · 食有灵',
  tab: 'profile',

  async mount(root, ctx) {
    const state = {
      catalog: null,
      data: null,
      filters: { year: '', month: '', cityId: '', cuisine: '', taste: '' },
      busy: false,
      loading: false,
      bootSeq: 0,
      userId: '',
      map: null,
      pinLayer: null,
      disposed: false,
      pendingRefresh: false
    };

    function teardown() {
      state.map?.destroy();
      state.map = null;
      state.pinLayer = null;
      state.data = null;
      state.catalog = null;
    }

    function gate() {
      teardown();
      root.innerHTML = html`
        ${pageHeader({ title: '我的美食足迹', sub: '地图、日记与隐私', back: true })}
        <section class="card checkin-gate">
          <div class="checkin-gate__mark">${icon('globe')}</div>
          <h2>登录后查看你的味觉地图</h2>
          <p>打卡与足迹只属于当前账号。未登录不会读取或展示任何私人记录。</p>
          <button class="btn btn--primary btn--wide" type="button" data-open-auth>登录 / 注册</button>
        </section>
      `;
      qs('[data-open-auth]', root)?.addEventListener('click', () => {
        openAuthSheet({ message: '登录后查看你的美食足迹。' });
      });
    }

    async function boot() {
      const user = currentUser();
      if (!user) {
        gate();
        return;
      }
      if (state.loading && state.userId === user.id) return;
      const seq = ++state.bootSeq;
      state.loading = true;
      state.userId = user.id;
      teardown();
      root.innerHTML = html`${pageHeader({ title: '我的美食足迹', sub: '地图、日记与隐私', back: true })}<div class="checkin-loading">${icon('compass')} 正在整理你的足迹…</div>`;
      try {
        const [catalog, data] = await Promise.all([api.map.catalog(), api.map.footprints({ pageSize: 100 })]);
        if (state.disposed || seq !== state.bootSeq) return;
        state.catalog = catalog;
        state.data = data;
        render();
        await mountPersonalMap();
      } catch (error) {
        if (state.disposed || seq !== state.bootSeq) return;
        root.innerHTML = html`
          ${pageHeader({ title: '我的美食足迹', back: true })}
          <div class="card checkin-error">
            <h2>暂时打不开足迹</h2>
            <p>${error?.message || '网络暂时不可用'}</p>
            <button class="btn btn--primary" type="button" data-retry>重新加载</button>
          </div>
        `;
        qs('[data-retry]', root)?.addEventListener('click', boot);
      } finally {
        if (seq === state.bootSeq) state.loading = false;
      }
    }

    function optionList(list, selected, valueKey = 'id', labelKey = 'name') {
      return list
        .map((item) => {
          const value = item[valueKey];
          return `<option value="${value}" ${String(selected) === String(value) ? 'selected' : ''}>${item[labelKey]}</option>`;
        })
        .join('');
    }

    function render() {
      const data = state.data;
      const stats = data.stats || {};
      const filters = data.filters || { years: [], cities: [], cuisines: [], tastes: [] };
      const items = data.items || [];
      const selectedCity = filters.cities.find((city) => city.id === state.filters.cityId);
      const selectedCuisine = CUISINES.find((c) => c.id === state.filters.cuisine);
      const selectedTaste = TASTES.find((t) => t.id === state.filters.taste);
      const filterActive = Boolean(
        state.filters.year || state.filters.month || state.filters.cityId || state.filters.cuisine || state.filters.taste
      );
      root.innerHTML = html`
        ${pageHeader({
          title: '我的美食足迹',
          sub: stats.total ? `从 ${formatTime(stats.firstAt)} 开始，走过 ${stats.cities} 座城市` : '还没有留下足迹',
          back: true,
          actions: html`<a class="icon-button" href="/map" data-nav aria-label="打开食遇">${icon('globe')}</a>`
        })}

        <section class="footprint-stats">
          <div><strong>${stats.cities || 0}</strong><small>城市</small></div>
          <div><strong>${stats.total || 0}</strong><small>打卡</small></div>
          <div><strong>${stats.dishes || 0}</strong><small>菜品</small></div>
          <div><strong>${stats.photos || 0}</strong><small>照片</small></div>
        </section>

        <section class="footprint-map-card">
          <div class="footprint-map-card__head">
            <div><h2>我的味觉地图</h2><p>足迹只来自你的打卡，不包含其他人的公开记录。</p></div>
            <a href="/map" data-nav>去逛全图 ${icon('chevronRight')}</a>
          </div>
          <div class="footprint-map" data-footprint-map>
            <div class="footprint-map__loading">${icon('compass')} 地图加载中…</div>
          </div>
          <p class="footprint-map__hint">点地图上的红点查看打卡；私密打卡也只在这个私人视图出现。</p>
        </section>

        <section class="footprint-filters">
          <div class="footprint-filters__head">
            <h2>打卡日记 <small>${data.total} 条${filterActive ? '（已筛选）' : ''}</small></h2>
            ${filterActive ? html`<button type="button" class="footprint-clear" data-clear-filters>清除筛选</button>` : ''}
          </div>
          <div class="footprint-filter-grid">
            <label><span>年份</span><select data-filter="year"><option value="">全部</option>${raw(optionList(filters.years.map((year) => ({ id: year, name: `${year} 年` })), state.filters.year))}</select></label>
            <label><span>月份</span><select data-filter="month"><option value="">全部</option>${raw(Array.from({ length: 12 }, (_, index) => index + 1).map((month) => `<option value="${month}" ${String(state.filters.month) === String(month) ? 'selected' : ''}>${monthLabel(month)}</option>`).join(''))}</select></label>
            <label><span>城市</span><select data-filter="cityId"><option value="">全部</option>${raw(optionList(filters.cities, state.filters.cityId))}</select></label>
            <label><span>菜系</span><select data-filter="cuisine"><option value="">全部</option>${raw(optionList(CUISINES.filter((c) => filters.cuisines.includes(c.id)), state.filters.cuisine))}</select></label>
            <label class="footprint-filter-grid__wide"><span>味型</span><select data-filter="taste"><option value="">全部</option>${raw(optionList(TASTES.filter((t) => (filters.tastes || []).includes(t.id)), state.filters.taste))}</select></label>
          </div>
          <div class="footprint-filter-chips">
            ${state.filters.year ? html`<span>${state.filters.year} 年</span>` : ''}
            ${state.filters.month ? html`<span>${monthLabel(state.filters.month)}</span>` : ''}
            ${selectedCity ? html`<span>${selectedCity.name}</span>` : ''}
            ${selectedCuisine ? html`<span>${selectedCuisine.name}</span>` : ''}
            ${selectedTaste ? html`<span>${selectedTaste.name}</span>` : ''}
          </div>
        </section>

        ${items.length
          ? html`<section class="footprint-list">${items.map((item) => footprintCard(item))}</section>`
          : emptyState({
              iconName: 'mapPin',
              title: filterActive ? '这个筛选下还没有记录' : '还没有打卡',
              text: filterActive ? '换一个年份、城市或味型试试。' : '去食遇找一道菜、选一座城市，留下第一条味觉足迹。',
              action: html`<a class="btn btn--primary" href="/map" data-nav>去食遇</a>`
            })}

        <p class="footprint-foot">足迹服务会校验账号身份；私密打卡不会出现在公开地图和别人的视野里。删除打卡时可以单独选择是否删除关联广场帖子。</p>
      `;
      bind();
    }

    function footprintCard(item) {
      const publicLabel = item.visibility === 'public' ? '公开' : '私密';
      return html`
        <article class="footprint-item" data-checkin="${item.id}">
          <a class="footprint-item__main" href="/checkins/${encodeURIComponent(item.id)}" data-nav>
            <div class="footprint-item__thumb">
              ${item.photos?.[0]
                ? image(item.photos[0], item.dishName || item.dish?.name || item.cityName, { className: 'footprint-item__img' })
                : html`<span class="footprint-item__placeholder">${icon('mapPin')}</span>`}
            </div>
            <div class="footprint-item__body">
              <div class="footprint-item__top">
                <strong>${item.dishName || item.dish?.name || `在${item.cityName}的打卡`}</strong>
                <span class="footprint-privacy ${item.visibility === 'private' ? 'is-private' : ''}">${item.visibility === 'private' ? icon('lock') : icon('globe')}${publicLabel}</span>
              </div>
              <p class="footprint-item__meta">${item.cityName}${item.locationLabel ? ` · ${item.locationLabel}` : ''} · ${formatTime(item.createdAt)}</p>
              <p class="footprint-item__copy">${short(item.content)}</p>
              <div class="footprint-item__tags">
                ${(item.tasteNames || []).slice(0, 3).map((name) => html`<span>${name}</span>`)}
                ${item.postId ? html`<span class="${item.postDeleted ? 'is-muted' : ''}">${item.postDeleted ? '帖子已删除' : '已同步广场'}</span>` : ''}
              </div>
            </div>
          </a>
          <div class="footprint-item__actions">
            <a class="btn btn--ghost btn--sm" href="/checkins/${encodeURIComponent(item.id)}/edit" data-nav>${icon('edit')} 编辑</a>
            <button class="btn btn--ghost btn--sm" type="button" data-toggle-visibility="${item.id}" data-current="${item.visibility}">${item.visibility === 'public' ? '设为私密' : '改为公开'}</button>
            <button class="btn btn--danger-ghost btn--sm" type="button" data-delete-checkin="${item.id}">${icon('trash')} 删除</button>
          </div>
        </article>
      `;
    }

    function bind() {
      qsa('[data-filter]', root).forEach((select) => {
        select.addEventListener('change', () => {
          state.filters = { ...state.filters, [select.dataset.filter]: select.value };
          if (select.dataset.filter === 'year' && select.value && state.filters.month && !state.filters.year) return;
          void refresh();
        });
      });
      qs('[data-clear-filters]', root)?.addEventListener('click', () => {
        state.filters = { year: '', month: '', cityId: '', cuisine: '', taste: '' };
        void refresh();
      });
      qsa('[data-toggle-visibility]', root).forEach((button) => {
        button.addEventListener('click', () => toggleVisibility(button.dataset.toggleVisibility, button.dataset.current));
      });
      qsa('[data-delete-checkin]', root).forEach((button) => {
        button.addEventListener('click', () => deleteCheckin(button.dataset.deleteCheckin));
      });
    }

    async function refresh({ preserveScroll = false } = {}) {
      // 正在刷新时收到新的打卡变更，不能把这次刷新直接吞掉；挂起标记，
      // 等当前请求结束后由 onShow/下一次刷新补上。
      if (state.busy) {
        if (preserveScroll) state.pendingRefresh = true;
        return;
      }
      state.busy = true;
      const scrollY = preserveScroll ? window.scrollY || window.pageYOffset || 0 : 0;
      try {
        const data = await api.map.footprints({ ...state.filters, pageSize: 100 });
        state.data = data;
        render();
        // 数据变化后如果必须重绘，在同一个任务内恢复原窗口位置；
        // 不做 rAF 延迟，也不让筛选/详情返回出现顶部闪现。
        if (preserveScroll) scrollWindowTo(scrollY);
        await mountPersonalMap();
      } catch (error) {
        toast(error?.message || '筛选失败，请稍后重试', 'err', 3600);
      } finally {
        state.busy = false;
        if (state.pendingRefresh && root.isConnected) {
          state.pendingRefresh = false;
          void refresh({ preserveScroll: true });
        }
      }
    }

    async function toggleVisibility(id, current) {
      const item = state.data?.items?.find((x) => x.id === id);
      if (!item || state.busy) return;
      const target = current === 'public' ? 'private' : 'public';
      if (target === 'private' && item.postId && !item.postDeleted) {
        const ok = await openConfirm({
          title: '改为私密并隐藏帖子？',
          message: '这条打卡已同步到广场。改为私密后，关联帖子会一起隐藏，避免私人内容继续公开。确认继续吗？',
          confirmText: '隐藏帖子并改为私密'
        });
        if (!ok) return;
      }
      state.busy = true;
      try {
        await api.map.updateCheckin(id, { visibility: target, hidePost: target === 'private' });
        toast(target === 'private' ? '已改为私密' : '已改为公开', 'ok', 1800);
        state.busy = false;
        await refresh();
      } catch (error) {
        state.busy = false;
        toast(error?.message || '修改隐私失败', 'err', 3800);
      }
    }

    async function deleteCheckin(id) {
      if (state.busy) return;
      const item = state.data?.items?.find((x) => x.id === id);
      if (!item) return;
      const ok = await openConfirm({
        title: '删除这条打卡？',
        message: '删除后不会出现在你的美食足迹里。若已同步广场，下一步可以选择是否同时删除帖子。',
        confirmText: '继续删除',
        danger: true
      });
      if (!ok) return;
      let postAction = 'keep';
      if (item.postId) {
        const deletePost = await openConfirm({
          title: '关联广场帖子怎么处理？',
          message: '点「同时删除帖子」会一起删除；点「取消」则只删除打卡、保留帖子。',
          confirmText: '同时删除帖子',
          danger: true
        });
        postAction = deletePost ? 'delete' : 'keep';
      }
      state.busy = true;
      try {
        await api.map.deleteCheckin(id, postAction);
        toast('打卡已删除', 'ok', 1800);
        state.busy = false;
        await refresh();
      } catch (error) {
        state.busy = false;
        toast(error?.message || '删除失败', 'err', 3800);
      }
    }

    async function mountPersonalMap() {
      const host = qs('[data-footprint-map]', root);
      if (!host || !state.catalog) return;
      state.map?.destroy();
      state.map = null;
      host.innerHTML = '';
      try {
        const map = new ChinaMap(host, {
          colorForCategory,
          onView: () => renderPins()
        });
        map.mount();
        await map.load();
        if (state.disposed) return;
        map.resize();
        map.setCatalog(state.catalog);
        map.reset();
        state.map = map;
        renderPins();
      } catch {
        host.innerHTML = html`<div class="footprint-map__error">地图加载失败，不影响下方日记。</div>`;
      }
    }

    function renderPins() {
      const host = qs('[data-footprint-map]', root);
      if (!host || !state.map) return;
      let layer = qs('.footprint-map__pins', host);
      if (!layer) {
        layer = document.createElement('div');
        layer.className = 'footprint-map__pins';
        host.append(layer);
      }
      layer.replaceChildren();
      const items = state.data?.items || [];
      for (const item of items) {
        if (!Number.isFinite(item.mapLat) || !Number.isFinite(item.mapLng)) continue;
        const point = state.map.screenOf(item.mapLng, item.mapLat);
        if (!point) continue;
        const pin = document.createElement('button');
        pin.type = 'button';
        pin.className = `footprint-pin ${item.visibility === 'private' ? 'is-private' : ''}`;
        pin.style.left = `${point.x}px`;
        pin.style.top = `${point.y}px`;
        pin.title = `${item.dishName || item.dish?.name || item.cityName} · ${item.visibility === 'private' ? '私密' : '公开'}`;
        pin.innerHTML = '<span></span>';
        pin.addEventListener('click', () => ctx.navigate(`/checkins/${encodeURIComponent(item.id)}`));
        layer.append(pin);
      }
    }

    const onCheckinsChanged = () => {
      // 缓存中的足迹页先记账，回到前台时再刷新；当前可见时立即刷新。
      if (!root.isConnected) state.pendingRefresh = true;
      else if (state.data) void refresh({ preserveScroll: true });
    };
    window.addEventListener('fs:checkins-changed', onCheckinsChanged);

    await boot();
    return {
      onAuth() {
        const user = currentUser();
        if (!user) {
          gate();
          return;
        }
        if (user.id !== state.userId || !state.data) void boot();
      },
      onShow() {
        if (!state.data) return;
        state.map?.resize();
        if (state.pendingRefresh) {
          state.pendingRefresh = false;
          void refresh({ preserveScroll: true });
        }
      }
    };
  }
};