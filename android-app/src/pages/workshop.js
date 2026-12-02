import { icon, html, openSheet, qs, toast } from '../lib/ui.js';
import { replaceCurrentPath } from '../router.js';
import {
  addWorkshopWishlist,
  deleteCreationHistory,
  deleteRecipeHistory,
  listCreationHistory,
  listRecommendationHistory,
  listRecipeHistory,
  listWorkshopWishlist,
  removeRecommendationHistory,
  removeWorkshopWishlist
} from '../lib/store.js';
import {
  contextFromQuery,
  kitchenRecipeContext,
  normalizeRecipeContext,
  recommendationRecipeContext
} from '../lib/workshop-context.js';
import recommendPage from './recommend.js';
import kitchenPage from './kitchen.js';
import recipePage from './recipe.js';

const TABS = [
  { id: 'recommend', label: 'AI推荐', sub: '说出条件', icon: 'sparkles' },
  { id: 'kitchen', label: '食材厨房', sub: '从食材出发', icon: 'leaf' },
  { id: 'recipe', label: '菜谱制作', sub: '把菜做出来', icon: 'book' }
];

const PAGES = {
  recommend: recommendPage,
  kitchen: kitchenPage,
  recipe: recipePage
};

function fmtTime(value) {
  const date = new Date(Number(value) || Date.now());
  return date.toLocaleString('zh-CN', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' });
}

function recipeName(record) {
  return record?.data?.recipe?.dish_name || record?.context?.name || '未命名菜谱';
}

export default {
  title: '美食工坊 · 食有灵',
  tab: 'workshop',
  async mount(root, ctx) {
    const initialTab = TABS.some((tab) => tab.id === ctx.query.tab) ? ctx.query.tab : 'recommend';
    const panels = {};
    const mounted = new Set();
    const mounting = new Map();
    const scrollByTab = {};
    let active = initialTab;
    let pendingRecipe = initialTab === 'recipe' ? contextFromQuery(ctx.query) : null;

    root.innerHTML = html`
      <div class="workshop-page">
        <header class="workshop-head">
          <div class="workshop-head__top">
            <div class="workshop-head__copy">
              <span class="eyebrow">FOOD WORKSHOP</span>
              <h1>美食工坊</h1>
              <p>探索味道，创造属于你的美食</p>
            </div>
            <div class="workshop-head__actions">
              <button class="icon-button" type="button" data-workshop-history aria-label="历史记录">${icon('clock')}</button>
              <a class="icon-button" href="/chat" data-nav aria-label="和 AI 对话">${icon('chat')}</a>
            </div>
          </div>
          <nav class="workshop-tabs" role="tablist" aria-label="美食工坊功能">
            ${TABS.map(
              (tab) => html`
                <button class="workshop-tab ${tab.id === active ? 'is-active' : ''}" type="button" role="tab"
                  data-workshop-tab="${tab.id}" aria-selected="${tab.id === active ? 'true' : 'false'}">
                  <span class="workshop-tab__icon">${icon(tab.icon)}</span>
                  <span class="workshop-tab__copy"><strong>${tab.label}</strong><small>${tab.sub}</small></span>
                </button>
              `
            )}
          </nav>
        </header>
        <div class="workshop-panels">
          ${TABS.map(
            (tab) => html`
              <section class="workshop-panel ${tab.id === active ? 'is-active' : ''}" data-workshop-panel="${tab.id}"
                role="tabpanel" aria-label="${tab.label}" ${tab.id === active ? '' : 'hidden'}>
                <div class="workshop-panel__loading">${icon('refresh')} 正在展开${tab.label}…</div>
              </section>
            `
          )}
        </div>
      </div>
    `;

    TABS.forEach((tab) => {
      panels[tab.id] = qs(`[data-workshop-panel="${tab.id}"]`, root);
    });

    function updateUrl(tab) {
      try {
        const url = new URL(location.href);
        url.searchParams.set('tab', tab);
        history.replaceState({ ...(history.state || {}), fs: true }, '', url.pathname + url.search);
        replaceCurrentPath(url.pathname + url.search);
      } catch {
        /* 不使用 URL 状态也不影响标签切换 */
      }
    }

    function setActive(tab) {
      active = tab;
      root.querySelectorAll('[data-workshop-tab]').forEach((button) => {
        const on = button.dataset.workshopTab === tab;
        button.classList.toggle('is-active', on);
        button.setAttribute('aria-selected', String(on));
      });
      Object.entries(panels).forEach(([id, panel]) => {
        const on = id === tab;
        panel.classList.toggle('is-active', on);
        panel.hidden = !on;
      });
      updateUrl(tab);
      document.title = '美食工坊 · 食有灵';
    }

    function workshopApi() {
      return {
        openTab: (tab, options = {}) => activate(tab, options),
        openRecipe: (context) => openRecipe(context),
        context: () => pendingRecipe,
        toast
      };
    }

    async function ensurePanel(tab) {
      if (mounted.has(tab)) return;
      if (mounting.has(tab)) return mounting.get(tab);
      const promise = (async () => {
        const panel = panels[tab];
        const page = PAGES[tab];
        const panelCtx = {
          ...ctx,
          params: tab === 'kitchen' ? { tab: ctx.query.section || '' } : {},
          query: { ...ctx.query, tab },
          embedded: true,
          embeddedWorkshop: true,
          workshop: workshopApi(),
          toast
        };
        try {
          await page.mount?.(panel, panelCtx);
          mounted.add(tab);
        } catch (error) {
          panel.innerHTML = html`
            <div class="state-block state-block--error">
              <div class="state-block__icon">${icon('alert')}</div>
              <h3>${tab === 'recommend' ? '推荐页没有展开' : tab === 'kitchen' ? '食材厨房没有展开' : '菜谱页没有展开'}</h3>
              <p>${error?.message || '页面加载失败，请稍后重试。'}</p>
              <button class="btn btn--primary btn--sm" type="button" data-workshop-retry="${tab}">再试一次</button>
            </div>
          `.toString();
          qs('[data-workshop-retry]', panel)?.addEventListener('click', () => {
            mounted.delete(tab);
            mounting.delete(tab);
            ensurePanel(tab);
          });
        }
      })().finally(() => mounting.delete(tab));
      mounting.set(tab, promise);
      return promise;
    }

    async function activate(tab, { restoreScroll = true } = {}) {
      if (!PAGES[tab]) return;
      if (restoreScroll && active) scrollByTab[active] = window.scrollY || 0;
      setActive(tab);
      await ensurePanel(tab);
      if (tab === 'recipe' && pendingRecipe) {
        const context = pendingRecipe;
        pendingRecipe = null;
        window.dispatchEvent(new CustomEvent('foodsoul:recipe-open', { detail: context }));
      }
      if (restoreScroll) {
        requestAnimationFrame(() => window.scrollTo({ top: scrollByTab[tab] || 0, behavior: 'auto' }));
      }
    }

    async function openRecipe(rawContext) {
      pendingRecipe = normalizeRecipeContext(rawContext || {});
      await activate('recipe');
    }

    function openHistory() {
      let category = 'recommend';
      const content = html`
        <div class="workshop-history">
          <div class="segmented workshop-history__tabs" role="tablist">
            <button class="segmented__btn is-on" type="button" data-history-tab="recommend">推荐历史</button>
            <button class="segmented__btn" type="button" data-history-tab="creation">创作历史</button>
            <button class="segmented__btn" type="button" data-history-tab="recipe">我的菜谱</button>
          </div>
          <div data-history-body></div>
          <p class="page-footnote">${icon('info')} 推荐、创作和菜谱历史都只保存在这台设备；不是账号云端数据。服务端已发布的社区菜谱仍在「我的 → 我的内容」。</p>
        </div>
      `;
      const sheet = openSheet({
        title: '美食工坊 · 历史记录',
        sub: '本机保存，换设备不会同步',
        content,
        onMount(body, close) {
          const host = qs('[data-history-body]', body);
          const draw = () => {
            body.querySelectorAll('[data-history-tab]').forEach((button) => {
              button.classList.toggle('is-on', button.dataset.historyTab === category);
            });
            if (category === 'recommend') drawRecommend(host, close);
            else if (category === 'creation') drawCreation(host, close);
            else drawRecipes(host, close);
          };
          body.querySelectorAll('[data-history-tab]').forEach((button) => {
            button.addEventListener('click', () => {
              category = button.dataset.historyTab;
              draw();
            });
          });
          draw();
        }
      });
      return sheet;
    }

    function emptyHistory(text) {
      return html`<div class="workshop-history__empty">${icon('clock')}<p>${text}</p></div>`;
    }

    function drawRecommend(host, close) {
      const records = listRecommendationHistory();
      if (!records.length) {
        host.innerHTML = emptyHistory('还没有推荐历史。回到 AI推荐，生成一桌菜后会自动留在这里。').toString();
        return;
      }
      host.innerHTML = html`
        <div class="workshop-history__list">
          ${records.map((record) => {
            const first = record.result?.topPick || record.result?.recommendations?.[0];
            return html`
              <div class="workshop-history__row">
                <button class="workshop-history__main" type="button" data-restore-recommend="${record.id}">
                  <span class="workshop-history__time">${fmtTime(record.at)}</span>
                  <strong>${first?.name || '一次推荐'}</strong>
                  <em>${record.result?.summary || `${(record.result?.recommendations || []).length + (record.result?.topPick ? 1 : 0)} 道菜`}</em>
                </button>
                <button class="icon-button" type="button" data-delete-recommend="${record.id}" aria-label="删除这条推荐历史">${icon('trash')}</button>
              </div>
            `;
          })}
        </div>
      `.toString();
      host.querySelectorAll('[data-restore-recommend]').forEach((button) => {
        button.addEventListener('click', async () => {
          const record = records.find((x) => x.id === button.dataset.restoreRecommend);
          if (!record?.result) return;
          close();
          await activate('recommend');
          window.dispatchEvent(new CustomEvent('foodsoul:recommend-restore', { detail: record.result }));
        });
      });
      host.querySelectorAll('[data-delete-recommend]').forEach((button) => {
        button.addEventListener('click', () => {
          removeRecommendationHistory(button.dataset.deleteRecommend);
          drawRecommend(host, close);
        });
      });
    }

    function drawCreation(host, close) {
      const records = listCreationHistory();
      const wishlist = listWorkshopWishlist();
      if (!records.length && !wishlist.length) {
        host.innerHTML = emptyHistory('还没有创作历史。去食材厨房选几样食材，或把 AI 推荐加入创作清单。').toString();
        return;
      }
      host.innerHTML = html`
        ${wishlist.length
          ? html`
              <div class="workshop-history__group">
                <h4>创作清单 <span>${wishlist.length}</span></h4>
                ${wishlist.map(
                  (item) => html`
                    <div class="workshop-history__row">
                      <button class="workshop-history__main" type="button" data-wishlist-recipe="${item.name}">
                        <span class="workshop-history__time">灵感 · ${fmtTime(item.at)}</span>
                        <strong>${item.name}</strong>
                        <em>${item.description || '从 AI 推荐保存'}</em>
                      </button>
                      <div class="workshop-history__actions">
                        <button class="btn btn--primary btn--xs" type="button" data-wishlist-recipe="${item.name}">做菜谱</button>
                        <button class="icon-button" type="button" data-remove-wishlist="${item.name}" aria-label="移出创作清单">${icon('trash')}</button>
                      </div>
                    </div>
                  `
                )}
              </div>`
          : ''}
        ${records.length
          ? html`
              <div class="workshop-history__group"><h4>厨房创作 <span>${records.length}</span></h4></div>
              <div class="workshop-history__list">
                ${records.map(
                  (record) => html`
                    <div class="workshop-history__row">
                      <button class="workshop-history__main" type="button" data-restore-creation="${record.id}">
                        <span class="workshop-history__time">${fmtTime(record.at)}</span>
                        <strong>${record.created?.recipe?.dish_name || record.dish?.name || '一次食材创作'}</strong>
                        <em>${(record.ingredients || []).map((x) => x.cn || x.name || x).join(' · ') || '基于 Epicure 风味数据'}</em>
                      </button>
                      <div class="workshop-history__actions">
                        <button class="btn btn--ghost btn--xs" type="button" data-creation-recipe="${record.id}">做成菜谱</button>
                        <button class="icon-button" type="button" data-delete-creation="${record.id}" aria-label="删除创作历史">${icon('trash')}</button>
                      </div>
                    </div>
                  `
                )}
              </div>`
          : ''}
      `.toString();
      host.querySelectorAll('[data-restore-creation]').forEach((button) => {
        button.addEventListener('click', async () => {
          const record = records.find((x) => x.id === button.dataset.restoreCreation);
          if (!record) return;
          close();
          await activate('kitchen');
          window.dispatchEvent(new CustomEvent('foodsoul:kitchen-restore', { detail: record }));
        });
      });
      host.querySelectorAll('[data-creation-recipe]').forEach((button) => {
        button.addEventListener('click', () => {
          const record = records.find((x) => x.id === button.dataset.creationRecipe);
          if (!record) return;
          close();
          openRecipe(kitchenRecipeContext(record.created, record.options || {}));
        });
      });
      host.querySelectorAll('[data-wishlist-recipe]').forEach((button) => {
        button.addEventListener('click', () => {
          const item = wishlist.find((x) => x.name === button.dataset.wishlistRecipe);
          if (!item) return;
          close();
          openRecipe(recommendationRecipeContext(item));
        });
      });
      host.querySelectorAll('[data-remove-wishlist]').forEach((button) => {
        button.addEventListener('click', () => {
          removeWorkshopWishlist(button.dataset.removeWishlist);
          drawCreation(host, close);
        });
      });
      host.querySelectorAll('[data-delete-creation]').forEach((button) => {
        button.addEventListener('click', () => {
          deleteCreationHistory(button.dataset.deleteCreation);
          drawCreation(host, close);
        });
      });
    }

    function drawRecipes(host, close) {
      const records = listRecipeHistory();
      if (!records.length) {
        host.innerHTML = emptyHistory('还没有生成过菜谱。在菜谱制作里输入菜名，或从推荐、食材厨房带一道菜过来。').toString();
        return;
      }
      host.innerHTML = html`
        <div class="workshop-history__list">
          ${records.map(
            (record) => html`
              <div class="workshop-history__row">
                <button class="workshop-history__main" type="button" data-view-recipe="${record.id}">
                  <span class="workshop-history__time">${fmtTime(record.at)}${record.saved ? ' · 已保存' : ''}</span>
                  <strong>${recipeName(record)}</strong>
                  <em>${record.context?.source === 'recommendation' ? '来自 AI推荐' : record.context?.source === 'kitchen' ? '来自食材厨房' : record.context?.source === 'atlas' ? '来自美食图鉴' : '手动输入'} · ${record.data?.recipe?.servings || record.context?.servings || 2} 人份</em>
                </button>
                <div class="workshop-history__actions">
                  <button class="btn btn--ghost btn--xs" type="button" data-recipe-context="${record.id}">继续制作</button>
                  <button class="icon-button" type="button" data-delete-recipe="${record.id}" aria-label="删除菜谱历史">${icon('trash')}</button>
                </div>
              </div>
            `
          )}
        </div>
      `.toString();
      host.querySelectorAll('[data-view-recipe]').forEach((button) => {
        button.addEventListener('click', async () => {
          const record = records.find((x) => x.id === button.dataset.viewRecipe);
          if (!record?.data?.recipe) return;
          close();
          await activate('recipe');
          window.dispatchEvent(new CustomEvent('foodsoul:recipe-history', { detail: record }));
        });
      });
      host.querySelectorAll('[data-recipe-context]').forEach((button) => {
        button.addEventListener('click', () => {
          const record = records.find((x) => x.id === button.dataset.recipeContext);
          if (!record) return;
          close();
          openRecipe(record.context || { name: recipeName(record), source: 'history' });
        });
      });
      host.querySelectorAll('[data-delete-recipe]').forEach((button) => {
        button.addEventListener('click', () => {
          deleteRecipeHistory(button.dataset.deleteRecipe);
          drawRecipes(host, close);
        });
      });
    }

    root.querySelectorAll('[data-workshop-tab]').forEach((button) => {
      button.addEventListener('click', () => activate(button.dataset.workshopTab));
    });
    qs('[data-workshop-history]', root)?.addEventListener('click', openHistory);

    // 推荐/厨房/菜谱之间的内部联动只切标签，不重新挂载，已填条件不会丢。
    window.addEventListener('foodsoul:workshop-recipe', (event) => {
      if (event.detail) openRecipe(event.detail);
    });
    window.addEventListener('foodsoul:workshop-wishlist', (event) => {
      if (!event.detail?.name) return;
      addWorkshopWishlist(event.detail);
      toast('已加入创作清单，可在历史记录里继续', 'ok');
    });

    await activate(initialTab, { restoreScroll: false });
    // 路由首挂载会在 mount 结束后回到顶部；旧 /kitchen/<section> 的定位
    // 要等这一帧之后再补一次，否则会被覆盖成 0。
    if (initialTab === 'kitchen' && ctx.query.section) {
      const sectionMap = {
        ingredients: '[data-kitchen-ingredients]',
        flavor: '[data-kitchen-analysis]',
        analysis: '[data-kitchen-analysis]',
        create: '[data-kitchen-create]',
        recipe: '[data-kitchen-result-section]',
        result: '[data-kitchen-result-section]',
        nutrition: '[data-kitchen-nutrition]'
      };
      const selector = sectionMap[ctx.query.section];
      if (selector) {
        setTimeout(() => qs(selector, root)?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 120);
      }
    }
  }
};