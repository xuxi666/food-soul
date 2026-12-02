import mapPage from './map.js';
import communityPage from './community.js';
import { consumeMapHubView } from '../lib/map-hub-view.js';
import { html, qs, qsa } from '../lib/ui.js';

/**
 * 美食地图一级模块：地图与广场共用同一个路由节点、同一个页面容器。
 * 两个视图只在首次使用时挂载，之后用重叠布局 + inert 切换；地图始终保持
 * 实际尺寸，避免 display:none 触发 Leaflet 零尺寸重排，广场滚动位置也留在原 DOM。
 */
export default {
  title: '美食地图 · 食有灵',
  tab: 'map',

  async mount(root, ctx) {
    const query = ctx.query || {};
    const intent = consumeMapHubView();
    const mapOnlyQuery = Boolean(query.checkin || query.city);
    const initialView =
      !mapOnlyQuery && (query.view === 'plaza' || intent?.view === 'plaza') ? 'plaza' : 'map';

    root.classList.add('page--map-hub');
    root.innerHTML = html`
      <div class="map-hub">
        <header class="map-hub__head">
          <div class="map-hub__title">
            <span class="map-hub__eyebrow">食有灵 · 中国味觉</span>
            <h1>美食地图</h1>
          </div>
          <div
            class="map-hub__switch"
            data-map-hub-switch
            data-view="${initialView}"
            role="tablist"
            aria-label="地图与广场"
          >
            <span class="map-hub__switch-thumb" aria-hidden="true"></span>
            <button
              id="map-hub-tab-map"
              class="map-hub__switch-item"
              type="button"
              role="tab"
              data-map-view="map"
              aria-selected="${initialView === 'map' ? 'true' : 'false'}"
              aria-controls="map-hub-map"
            >${iconMap()}<span>地图</span></button>
            <button
              id="map-hub-tab-plaza"
              class="map-hub__switch-item"
              type="button"
              role="tab"
              data-map-view="plaza"
              aria-selected="${initialView === 'plaza' ? 'true' : 'false'}"
              aria-controls="map-hub-plaza"
            >${iconPlaza()}<span>广场</span></button>
          </div>
        </header>

        <div class="map-hub__views">
          <section
            id="map-hub-map"
            class="map-hub__view map-hub__view--map${initialView === 'map' ? '' : ' is-inactive'}"
            data-map-hub-map
            role="tabpanel"
            aria-labelledby="map-hub-tab-map"
            aria-hidden="${initialView === 'map' ? 'false' : 'true'}"
            ${initialView === 'map' ? '' : 'inert'}
          ></section>
          <section
            id="map-hub-plaza"
            class="map-hub__view map-hub__view--plaza${initialView === 'plaza' ? '' : ' is-inactive'}"
            data-map-hub-plaza
            role="tabpanel"
            aria-labelledby="map-hub-tab-plaza"
            aria-hidden="${initialView === 'plaza' ? 'false' : 'true'}"
            ${initialView === 'plaza' ? '' : 'inert'}
          ></section>
        </div>
      </div>
    `;

    const hub = qs('.map-hub', root);
    const mapRoot = qs('[data-map-hub-map]', root);
    const plazaRoot = qs('[data-map-hub-plaza]', root);
    const switchEl = qs('[data-map-hub-switch]', root);
    const switchButtons = qsa('[data-map-view]', switchEl);

    const communityCtx = {
      ...ctx,
      query: {
        ...query,
        ...(intent?.sort ? { sort: intent.sort } : {})
      }
    };

    let currentView = initialView;
    let alive = true;
    let mapHooks = null;
    let communityHooks = null;
    let communityPromise = null;
    let plazaScroll = 0;
    let tabAbort = null;

    function paintSwitch(view) {
      switchEl.dataset.view = view;
      switchButtons.forEach((button) => {
        const active = button.dataset.mapView === view;
        button.setAttribute('aria-selected', active ? 'true' : 'false');
        button.tabIndex = active ? 0 : -1;
      });
      document.title = view === 'plaza' ? '广场 · 食有灵' : '美食地图 · 食有灵';
    }

    function rememberPlazaScroll() {
      if (currentView === 'plaza') plazaScroll = plazaRoot.scrollTop;
    }

    function showPlazaError(error) {
      if (!alive) return;
      plazaRoot.innerHTML = html`
        <div class="state-block map-hub__error">
          <div class="state-block__icon">${iconRetry()}</div>
          <h3>广场暂时没有打开</h3>
          <p>${error?.message || '网络暂时不可用，请稍后再试。'}</p>
          <button class="btn btn--primary btn--sm" type="button" data-map-hub-retry>重新加载</button>
        </div>
      `;
      qs('[data-map-hub-retry]', plazaRoot)?.addEventListener('click', () => {
        communityPromise = null;
        communityHooks = null;
        ensureCommunity();
      });
    }

    function ensureCommunity() {
      if (communityHooks) return Promise.resolve(communityHooks);
      if (communityPromise) return communityPromise;
      communityPromise = Promise.resolve(communityPage.mount(plazaRoot, communityCtx))
        .then((hooks) => {
          if (!alive) return null;
          communityHooks = hooks || {};
          if (currentView === 'plaza') {
            communityHooks.onShow?.();
            requestAnimationFrame(() => {
              if (alive && currentView === 'plaza') plazaRoot.scrollTop = plazaScroll;
            });
          }
          return communityHooks;
        })
        .catch((error) => {
          communityPromise = null;
          showPlazaError(error);
          return null;
        });
      return communityPromise;
    }

    function applyRequestedSort(sort) {
      if (!sort || !communityHooks) return;
      const button = qsa('[data-sort]', plazaRoot).find((item) => item.dataset.sort === sort);
      if (button && !button.classList.contains('is-on')) button.click();
    }

    function setViewState(element, active) {
      element.classList.toggle('is-inactive', !active);
      element.setAttribute('aria-hidden', active ? 'false' : 'true');
      if (active) element.removeAttribute('inert');
      else element.setAttribute('inert', '');
    }

    function setView(next, { scroll = false, sort = '' } = {}) {
      if (!alive) return;
      // 当前容器已经能响应切换时，一次性的外部意图立即作废，避免日后
      // 从帖子详情返回时被旧的“回地图”意图重新拉走。
      consumeMapHubView();
      const view = next === 'plaza' ? 'plaza' : 'map';
      if (view === currentView) {
        if (scroll) {
          if (view === 'plaza') plazaRoot.scrollTop = plazaScroll;
          else window.scrollTo({ top: 0, behavior: 'smooth' });
        }
        return;
      }

      rememberPlazaScroll();
      if (currentView === 'map') mapHooks?.onLeave?.();
      currentView = view;
      paintSwitch(view);

      setViewState(mapRoot, view === 'map');
      setViewState(plazaRoot, view === 'plaza');

      if (view === 'plaza') {
        void ensureCommunity().then((hooks) => {
          if (!alive || currentView !== 'plaza' || !hooks) return;
          hooks.onShow?.();
          applyRequestedSort(sort);
          requestAnimationFrame(() => {
            if (alive && currentView === 'plaza') plazaRoot.scrollTop = plazaScroll;
          });
        });
      } else {
        mapHooks?.onShow?.();
      }
    }

    function bindTabSignal() {
      tabAbort?.abort();
      tabAbort = new AbortController();
      window.addEventListener('foodsoul:map-tab', () => setView('map', { scroll: true }), {
        signal: tabAbort.signal
      });
    }

    switchButtons.forEach((button) => {
      button.addEventListener('click', () => setView(button.dataset.mapView));
    });

    switchEl.addEventListener('keydown', (event) => {
      if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
      event.preventDefault();
      const next = currentView === 'map' ? 'plaza' : 'map';
      setView(next);
      qs(`[data-map-view="${next}"]`, switchEl)?.focus();
    });

    paintSwitch(initialView);

    if (initialView === 'plaza') void ensureCommunity();

    mapHooks = await mapPage.mount(mapRoot, ctx);
    if (!alive) return null;

    return {
      onShow() {
        if (!alive) return;
        bindTabSignal();
        const next = consumeMapHubView();
        if (next && !(next.view === 'plaza' && (query.checkin || query.city))) {
          setView(next.view, { sort: next.view === 'plaza' ? next.sort : '' });
          if (next.view === 'plaza') applyRequestedSort(next.sort);
        } else if (currentView === 'plaza') {
          communityHooks?.onShow?.();
          requestAnimationFrame(() => {
            if (alive && currentView === 'plaza') plazaRoot.scrollTop = plazaScroll;
          });
        } else {
          mapHooks?.onShow?.({ reopenQuery: Boolean(query.checkin) });
        }
        paintSwitch(currentView);
        if (currentView === 'plaza') applyRequestedSort(next?.sort);
      },

      onLeave() {
        rememberPlazaScroll();
        mapHooks?.onLeave?.();
        tabAbort?.abort();
      },

      onAuth() {
        if (currentView === 'plaza') communityHooks?.onShow?.();
        else mapHooks?.onShow?.();
      }
    };
  }
};

function iconMap() {
  return html`<svg class="icon" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9"></circle><path d="M3 12h18M12 3c2.4 2.5 3.6 5.5 3.6 9S14.4 18.5 12 21c-2.4-2.5-3.6-5.5-3.6-9S9.6 5.5 12 3Z"></path></svg>`;
}

function iconPlaza() {
  return html`<svg class="icon" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M16 20v-1.8a3.2 3.2 0 0 0-3.2-3.2H6.2A3.2 3.2 0 0 0 3 18.2V20"></path><circle cx="9.5" cy="8" r="3.2"></circle><path d="M21 20v-1.8a3.2 3.2 0 0 0-2.4-3.1M15.5 5.1a3.2 3.2 0 0 1 0 5.8"></path></svg>`;
}

function iconRetry() {
  return html`<svg class="icon" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M20 11a8 8 0 1 0-2.3 6.7"></path><path d="M20 4v7h-7"></path></svg>`;
}