import { azaoAvatarSVG, openAzaoAssistant } from '../components/azao-assistant.js';
import { openAuthSheet } from '../components/auth.js';
import { CUISINE_BY_ID, TASTE_BY_ID } from '../data/taxonomy.js';
import { api } from '../lib/api.js';
import { loadAtlasDishes } from '../lib/atlas-data.js';

import { mediaUrl } from '../config.js';
import {
  addNutritionEntry,
  currentUser,
  getAuth,
  getDietPreference,
  getFoodJourneyStats,
  getMessagesSeen,
  getNutritionDay,
  guestId,
  nutritionSummary,
  setDietPreference,
  subscribe,
  todayKey
} from '../lib/store.js';
import {
  avatar,
  difficultyLabel,
  emptyState,
  formatTime,
  html,
  icon,
  image,
  minutes,
  openSheet,
  qs,
  qsa,
  raw,
  skeletonCards,
  toast
} from '../lib/ui.js';
import { addBackInterceptor, navigate, removeBackInterceptor, replaceCurrentPath } from '../router.js';

const MEALS = [
  { id: 'breakfast', label: '早餐', hint: 'Morning', icon: 'sun' },
  { id: 'lunch', label: '午餐', hint: 'Noon', icon: 'utensils' },
  { id: 'dinner', label: '晚餐', hint: 'Evening', icon: 'bowl' },
  { id: 'snack', label: '加餐 / 夜宵', hint: 'Late', icon: 'flame' }
];

const MEAL_LABEL = Object.fromEntries(MEALS.map((item) => [item.id, item.label]));

const COMMON_INGREDIENTS = ['番茄', '牛肉', '豆腐', '鸡胸肉', '土豆', '青椒'];

const TERM_NAMES = [
  '小寒', '大寒', '立春', '雨水', '惊蛰', '春分',
  '清明', '谷雨', '立夏', '小满', '芒种', '夏至',
  '小暑', '大暑', '立秋', '处暑', '白露', '秋分',
  '寒露', '霜降', '立冬', '小雪', '大雪', '冬至'
];

// 1900 年小寒起的分钟偏移，用于按公历推算节气日期；只用于当天的节气标签。
const TERM_INFO = [
  0, 21208, 42467, 63836, 85337, 107014,
  128867, 150921, 173149, 195551, 218072, 240693,
  263343, 285989, 308563, 331033, 353350, 375494,
  397447, 419210, 440795, 462224, 483532, 504758
];

const TERM_POEMS = [
  { line: '小寒大寒，冷成冰团。', source: '民谚' },
  { line: '大寒到顶点，日后天渐暖。', source: '民谚' },
  { line: '春日春盘细生菜，忽忆两京梅发时。', source: '杜甫《立春》' },
  { line: '好雨知时节，当春乃发生。', source: '杜甫《春夜喜雨》' },
  { line: '微雨众卉新，一雷惊蛰始。', source: '韦应物《观田家》' },
  { line: '春分麦起身，一刻值千金。', source: '民谚' },
  { line: '清明时节雨纷纷，路上行人欲断魂。', source: '杜牧《清明》' },
  { line: '谷雨春光晓，山川黛色青。', source: '元稹《咏廿四气诗》' },
  { line: '绿树阴浓夏日长，楼台倒影入池塘。', source: '高骈《山亭夏日》' },
  { line: '小满者，物至于此小得盈满。', source: '《月令七十二候集解》' },
  { line: '时雨及芒种，四野皆插秧。', source: '陆游《时雨》' },
  { line: '昼晷已云极，宵漏自此长。', source: '韦应物《夏至避暑北池》' },
  { line: '倏忽温风至，因循小暑来。', source: '元稹《咏廿四气诗》' },
  { line: '赤日几时过，清风无处寻。', source: '曾几《大暑》' },
  { line: '云天收夏色，木叶动秋声。', source: '刘言史《立秋》' },
  { line: '离离暑云散，袅袅凉风起。', source: '白居易《早秋曲江感怀》' },
  { line: '露从今夜白，月是故乡明。', source: '杜甫《月夜忆舍弟》' },
  { line: '白露秋分夜，一夜冷一夜。', source: '民谚' },
  { line: '寒露惊秋晚，朝看菊渐黄。', source: '元稹《咏廿四气诗》' },
  { line: '霜降水返壑，风落木归山。', source: '白居易《岁晚》' },
  { line: '立冬补冬，补嘴空。', source: '民谚' },
  { line: '小雪腌菜，大雪腌肉。', source: '民谚' },
  { line: '大雪纷纷是丰年。', source: '民谚' },
  { line: '冬至不端饺子碗，冻掉耳朵没人管。', source: '民谚' }
];

const PHASES = ['春生', '春生', '春生', '春生', '春生', '春生', '夏长', '夏长', '夏长', '夏长', '夏长', '夏长', '秋收', '秋收', '秋收', '秋收', '秋收', '秋收', '冬藏', '冬藏', '冬藏', '冬藏', '冬藏', '冬藏'];

const DAY_MS = 86_400_000;

function termDayOf(year, index) {
  const offset = TERM_INFO[index] || 0;
  const utc = 31556925974.7 * (year - 1900) + offset * 60_000 + Date.UTC(1900, 0, 6, 2, 5);
  return new Date(utc).getUTCDate();
}

function solarTermOf(date = new Date()) {
  const year = date.getFullYear();
  const month = date.getMonth();
  const day = date.getDate();
  const first = month * 2;
  const second = first + 1;
  let index = first;
  if (day >= termDayOf(year, second)) index = second;
  else if (day >= termDayOf(year, first)) index = first;
  else index = first === 0 ? 23 : first - 1;
  return {
    index,
    name: TERM_NAMES[index],
    phase: PHASES[index],
    label: `${TERM_NAMES[index]} · ${PHASES[index]}`,
    poem: TERM_POEMS[index] || TERM_POEMS[0]
  };
}

function hash(value) {
  const text = String(value || '');
  let h = 2166136261;
  for (let i = 0; i < text.length; i += 1) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return Math.abs(h >>> 0);
}

function numberOr(value, fallback = 0) {
  const n = Number(value);
  return Number.isFinite(n) ? n : fallback;
}

function kcalOf(nutrition) {
  const value = nutrition?.total?.energyKcal ?? nutrition?.perServing?.energyKcal;
  return value == null ? null : Math.round(Number(value));
}

function macroOf(nutrition, key) {
  const value = nutrition?.total?.[key] ?? nutrition?.perServing?.[key];
  return value == null ? 0 : Math.round(Number(value) * 10) / 10;
}

function cuisineName(id) {
  return CUISINE_BY_ID[id]?.name || '';
}

function tasteName(id) {
  return TASTE_BY_ID[id]?.name || '';
}

function seasonMood(term) {
  const name = term?.name || '';
  if (/小寒|大寒|立冬|小雪|大雪|冬至/.test(name)) return `${name}前后，冷意一层层压下来，正想吃口热乎的`;
  if (/立春|雨水|惊蛰|春分|清明|谷雨/.test(name)) return `${name}时节，风里刚有一点暖，胃口也慢慢打开`;
  if (/立夏|小满|芒种|夏至|小暑|大暑/.test(name)) return `${name}天气渐热，想吃点有滋味又不腻的`;
  if (/立秋|处暑|白露|秋分|寒露|霜降/.test(name)) return `${name}昼暖夜凉，正适合把胃口慢慢收回来`;
  return `${name}这天，想吃一顿踏实的`;
}

function estimatedMinutes(dish) {
  const minutes = numberOr(dish?.prep) + numberOr(dish?.cook);
  return minutes > 0 ? Math.round(minutes) : 0;
}

function hasDishImage(dish) {
  return Boolean(String(dish?.image || '').trim());
}

function recommendationReason(dish, term) {
  const ingredients = (Array.isArray(dish?.ingredients) ? dish.ingredients : []).filter(Boolean).slice(0, 3);
  const taste = tasteName(dish?.tastes?.[0]);
  const texture = String(dish?.texture || '').trim();
  const textureLine = texture && !/家常做法为准/.test(texture)
    ? `，${/^口感/.test(texture) ? texture : `口感${texture}`}`
    : '';
  const mood = seasonMood(term);
  const ingredientLine = ingredients.length ? ingredients.join('、') : '手边现成的食材';
  const tasteLine = taste ? `${taste}的底子` : '不张扬的味道';
  const endings = [
    '配一碗热米饭，汤汁拌开最舒服。',
    '不用做满桌，这一盘就能把一顿饭安顿好。',
    '趁热吃，第一口是鲜，第二口就想添饭。'
  ];
  const ending = endings[hash(`${dish?.id || dish?.name}-${term?.name}`) % endings.length];
  return `${mood}。${dish?.name || '这一道'}用${ingredientLine}做一盘，${tasteLine}${textureLine}，${ending}`;
}

function ingredientNamesOf(nutrition, fallback = []) {
  const rows = (Array.isArray(nutrition?.ingredients) ? nutrition.ingredients : [])
    .map((row) => row?.standardName || row?.inputName || '')
    .filter(Boolean);
  if (rows.length) return rows;
  return (Array.isArray(fallback) ? fallback : [])
    .map((row) => (typeof row === 'string' ? row : row?.name))
    .filter(Boolean);
}

function aiReadyOf(auth) {
  const own = auth?.ai;
  const site = auth?.siteAi;
  return Boolean(own?.verified || (site?.enabled && site?.verified));
}

function greetingOf() {
  const hour = new Date().getHours();
  if (hour < 5) return '夜深了';
  if (hour < 10) return '早上好';
  if (hour < 14) return '午饭时间';
  if (hour < 18) return '下午好';
  return '晚上好';
}

function headerHtml() {
  return html`
    <header class="hv2-header" data-hv2-header role="banner">
      <button class="hv2-avatar" type="button" data-hv2-ai aria-label="打开食灵 AI 助手">
        <span class="hv2-avatar__face" data-hv2-face>${raw(azaoAvatarSVG('idle'))}</span>
        <i class="hv2-ai-dot" data-hv2-ai-dot aria-hidden="true"></i>
      </button>

      <form class="hv2-search" role="search" data-hv2-search-form>
        <span class="hv2-search__icon" aria-hidden="true">${icon('search')}</span>
        <input
          class="hv2-search__input"
          type="search"
          name="q"
          inputmode="search"
          enterkeyhint="search"
          autocomplete="off"
          autocapitalize="off"
          spellcheck="false"
          placeholder="搜索菜品、菜系、食材或查热量..."
          aria-label="搜索菜品、菜系、食材或查热量"
          data-hv2-search-input
        />
        <button class="hv2-search__clear" type="button" data-hv2-search-clear aria-label="清空搜索并返回首页" hidden>
          ${icon('close')}
        </button>
        <button class="hv2-search__submit" type="submit" aria-label="执行搜索">搜索</button>
      </form>

      <a class="hv2-mail" href="/messages" data-nav aria-label="查看消息">
        ${icon('mail')}
        <i class="hv2-mail__dot" data-hv2-unread hidden></i>
      </a>
    </header>
    <button class="hv2-drawer-handle" type="button" data-hv2-drawer-toggle aria-label="打开百宝箱" aria-expanded="false">
      <span></span>
    </button>
  `;
}

function drawerHtml(term) {
  const stats = getFoodJourneyStats();
  return html`
    <section class="hv2-drawer" data-hv2-drawer aria-label="百宝箱" aria-hidden="true">
      <div class="hv2-drawer__inner">
        <div class="hv2-drawer__head">
          <div>
            <span class="eyebrow">百宝箱 · Treasure box</span>
            <p>把今天要用的，都放在手边。</p>
          </div>
          <button class="hv2-drawer__close" type="button" data-hv2-drawer-close aria-label="收起百宝箱">${icon('chevronDown')}</button>
        </div>

        <div class="hv2-shortcuts" aria-label="快捷入口">
          <button class="hv2-shortcut" type="button" data-hv2-shortcut="album">
            <span class="hv2-shortcut__orb hv2-shortcut__orb--album">${icon('book')}</span>
            <b>数字画册</b>
          </button>
          <button class="hv2-shortcut" type="button" data-hv2-shortcut="recipe">
            <span class="hv2-shortcut__orb hv2-shortcut__orb--recipe">${icon('chef')}</span>
            <b>智能菜谱</b>
          </button>
          <button class="hv2-shortcut" type="button" data-hv2-shortcut="kitchen">
            <span class="hv2-shortcut__orb hv2-shortcut__orb--kitchen">${icon('leaf')}</span>
            <b>食材厨房</b>
          </button>
          <button class="hv2-shortcut" type="button" data-hv2-shortcut="compare">
            <span class="hv2-shortcut__orb hv2-shortcut__orb--compare">${icon('compare')}</span>
            <b>营养对比</b>
          </button>
        </div>

        <div class="hv2-daily">
          <div class="hv2-daily__top">
            <div class="hv2-daily__stat">
              <span>累计寻味</span>
              <strong><b data-hv2-total-days>${stats.totalDays}</b><em>天</em></strong>
            </div>
            <span class="hv2-daily__divider" aria-hidden="true"></span>
            <div class="hv2-daily__stat">
              <span>连续打卡</span>
              <strong><b data-hv2-streak>${stats.streak}</b><em>天</em></strong>
            </div>
            <button class="hv2-wallpaper-btn" type="button" data-hv2-wallpaper>${icon('image')} 画册壁纸</button>
          </div>
          <div class="hv2-daily__poem">
            <span class="hv2-daily__term">${term.name} · 今日一味</span>
            <p>“${term.poem.line}”</p>
            <small>— ${term.poem.source}</small>
          </div>
          <p class="hv2-daily__note">计数来自本机的浏览、饮食与互动记录，不上传位置。</p>
        </div>
      </div>
    </section>
  `;
}

function recommendationSkeleton() {
  return html`
    <section class="hv2-card hv2-rec-card is-loading" aria-busy="true">
      <header class="hv2-card__head">
        <div>
          <span class="hv2-kicker">AI 今日推荐</span>
          <h2>今天，先吃这一口。</h2>
        </div>
      </header>
      <div class="hv2-rec-skeleton">
        <span></span>
        <div><i></i><i></i><i></i></div>
      </div>
    </section>
  `;
}

function recommendationHtml(dish, term) {
  if (!dish) {
    return html`
      <section class="hv2-card hv2-rec-card is-empty">
        <header class="hv2-card__head">
          <div>
            <span class="hv2-kicker">AI 今日推荐</span>
            <h2>今天，先吃这一口。</h2>
          </div>
          <span class="hv2-term-chip">${term.label}</span>
        </header>
        <div class="hv2-rec-empty">
          <span>${icon('sparkles')}</span>
          <p>菜谱库还没回应。等一会儿再让食灵翻一翻，不凭空编一道菜。</p>
        </div>
      </section>
    `;
  }
  const minutes = estimatedMinutes(dish);
  const cuisine = cuisineName(dish.cuisine);
  const taste = tasteName(dish.tastes?.[0]);
  const reason = recommendationReason(dish, term);
  return html`
    <section class="hv2-card hv2-rec-card" data-hv2-rec-card>
      <header class="hv2-card__head">
        <div>
          <span class="hv2-kicker">AI 今日推荐</span>
          <h2>今天，先吃这一口。</h2>
        </div>
        <span class="hv2-term-chip">${term.label}</span>
      </header>

      <a class="hv2-rec-dish" href="/dishes/${encodeURIComponent(dish.id)}" data-nav aria-label="查看${dish.name}详情">
        <span class="hv2-rec-media">
          ${image(dish.image, dish.name, { name: dish.name, className: 'hv2-rec-img', eager: true })}
          <i class="hv2-rec-stamp">食灵首选</i>
        </span>
        <span class="hv2-rec-body">
          <span class="hv2-rec-tags">
            ${cuisine ? html`<i>${cuisine}</i>` : ''}
            ${taste ? html`<i class="is-taste">${taste}</i>` : ''}
          </span>
          <strong>${dish.name}</strong>
          <small>
            ${minutes ? html`<span>${icon('clock')} 约 ${minutes} 分钟</span>` : html`<span>${icon('chef')} 家常好做</span>`}
          </small>
        </span>
      </a>

      <p class="hv2-rec-reason"><b>推荐理由</b>${reason}</p>

      <div class="hv2-rec-actions">
        <button class="hv2-rec-next" type="button" data-hv2-rec-next>
          ${icon('refresh')} 换一道菜
        </button>
        <a href="/dishes/${encodeURIComponent(dish.id)}" data-nav>看做法 ${icon('chevronRight')}</a>
      </div>
    </section>
  `;
}

function hotDishesHtml(dishes) {
  if (!dishes.length) {
    return html`
      <div class="hv2-rank-empty">
        <span>${icon('flame')}</span>
        <p>广场还在攒今天的热闹，等有人端菜上来，这里就热起来了。</p>
      </div>
    `;
  }
  return html`
    <ol class="hv2-rank-list hv2-hot-dishes">
      ${dishes.map((dish, index) => html`
        <li>
          <a class="hv2-rank-row" href="/dishes/${encodeURIComponent(dish.id)}" data-nav aria-label="第 ${index + 1} 名 ${dish.name}">
            <span class="hv2-rank-index">${index + 1}</span>
            <span class="hv2-rank-thumb">
              ${image(dish.image, dish.name, { name: dish.name, className: 'hv2-rank-img' })}
            </span>
            <span class="hv2-rank-body">
              <strong>${dish.name}</strong>
              <span class="hv2-rank-tags">
                ${cuisineName(dish.cuisine) ? html`<i>${cuisineName(dish.cuisine)}</i>` : ''}
                ${tasteName(dish.tastes?.[0]) ? html`<i>${tasteName(dish.tastes[0])}</i>` : ''}
              </span>
            </span>
            <span class="hv2-rank-metric">
              ${icon('flame')}
              <b>${Math.max(0, Math.round(numberOr(dish.heat)))}</b>
              <small>热度</small>
            </span>
          </a>
        </li>
      `)}
    </ol>
    <p class="hv2-rank-note">按食遇广场相关帖子的真实点赞聚合，不额外造热度。</p>
  `;
}

function hotPostsHtml(posts) {
  if (!posts.length) {
    return html`
      <div class="hv2-rank-empty">
        <span>${icon('chat')}</span>
        <p>今天的广场还没有热帖。等第一桌饭菜上桌，这里就有故事了。</p>
      </div>
    `;
  }
  return html`
    <ol class="hv2-rank-list hv2-hot-posts">
      ${posts.map((post, index) => {
        const images = Array.isArray(post.images) && post.images.length ? post.images : post.image ? [post.image] : [];
        const comments = Array.isArray(post.comments) ? post.comments.length : Number(post.commentCount) || 0;
        const summary = String(post.content || '').replace(/\s+/g, ' ').trim();
        return html`
          <li>
            <a class="hv2-rank-row hv2-rank-row--post" href="/community/${encodeURIComponent(post.id)}?from=home" data-nav aria-label="第 ${index + 1} 名热帖：${post.title || summary.slice(0, 24)}">
              <span class="hv2-rank-index">${index + 1}</span>
              <span class="hv2-rank-thumb">
                ${images.length
                  ? image(images[0], post.title || '食友的做菜记录', { name: post.title || '做菜记录', className: 'hv2-rank-img' })
                  : html`<span class="hv2-rank-img is-empty">${icon('image')}</span>`}
              </span>
              <span class="hv2-rank-body">
                <strong>${post.title || summary.slice(0, 30)}</strong>
                <span class="hv2-rank-author">
                  ${avatar(post.author?.name || '食客', 'sm', post.author?.avatar)}
                  <em>${post.author?.name || '食客'}</em>
                </span>
              </span>
              <span class="hv2-rank-metric hv2-rank-metric--post">
                <span>${icon('heart')}<b>${Math.max(0, Number(post.likes) || 0)}</b></span>
                <span>${icon('chat')}<b>${comments}</b></span>
              </span>
            </a>
          </li>
        `;
      })}
    </ol>
    <a class="hv2-rank-more" href="/community" data-nav>去食遇广场看全部 ${icon('arrowRight')}</a>
  `;
}

function mealCardHtml(summary, diet) {
  const meals = getNutritionDay().meals;
  const mealCount = MEALS.reduce((sum, meal) => sum + (meals[meal.id]?.length || 0), 0);
  return html`
    <section class="hv2-card hv2-meal-card" data-hv2-meal-card>
      <header class="hv2-card__head hv2-card__head--meal">
        <div>
          <span class="hv2-kicker">饮食记录 · ${todayKey().slice(5).replace('-', '.')}</span>
          <h2>这一笔，算进今天。</h2>
        </div>
        <button class="hv2-diet-pill ${diet === 'light' ? 'is-light' : ''}" type="button" data-hv2-diet-toggle aria-pressed="${diet === 'light'}">
          ${diet === 'light' ? '控卡轻食' : '家常均衡'} ${icon('refresh')}
        </button>
      </header>

      <div class="hv2-meal-tally">
        <strong>${summary.ingredientCount}</strong>
        <span>种食材</span>
        <em>今天 ${mealCount} 笔饮食</em>
      </div>
      <p class="hv2-meal-note">不追着数字吃饭，先把吃过的记下来。</p>

      <div class="hv2-meal-grid">
        ${MEALS.map((meal) => {
          const rows = meals[meal.id] || [];
          const kcal = rows.reduce((sum, row) => sum + numberOr(row.kcal), 0);
          return html`
            <button class="hv2-meal-btn" type="button" data-hv2-add-meal="${meal.id}">
              <span class="hv2-meal-btn__icon">${icon(meal.icon)}</span>
              <span class="hv2-meal-btn__label">${meal.label}</span>
              <small>${rows.length ? `${rows.length} 笔 · ${Math.round(kcal)} 千卡` : meal.hint}</small>
              <i>${icon('plus')}</i>
            </button>
          `;
        })}
      </div>

      <button class="hv2-ai-meal-btn" type="button" data-hv2-ask-nutrition>
        <span>${icon('sparkles')}</span>
        <b>问 AI 算营养</b>
        <em>用文字描述这一口，让食灵估一估</em>
        ${icon('arrowRight')}
      </button>
    </section>
  `;
}

function bannerHtml(aiReady, term) {
  if (aiReady === null) {
    return html`
      <section class="hv2-banner is-pending" aria-busy="true">
        <span class="hv2-banner__icon">${icon('sparkles')}</span>
        <span class="hv2-banner__copy"><b>正在确认食灵状态</b><small>稍等片刻，看看今天适合吃什么。</small></span>
      </section>
    `;
  }
  if (aiReady) {
    return html`
      <button class="hv2-banner is-ready" type="button" data-hv2-banner-action>
        <span class="hv2-banner__icon">${icon('sparkles')}</span>
        <span class="hv2-banner__copy">
          <b>节气寻味 · 看看今天适合吃什么</b>
          <small>${term.name}到了，让食灵顺着时令给你一个方向。</small>
        </span>
        <span class="hv2-banner__arrow">${icon('arrowRight')}</span>
      </button>
    `;
  }
  return html`
    <button class="hv2-banner is-config" type="button" data-hv2-banner-action>
      <span class="hv2-banner__icon">${icon('settings')}</span>
      <span class="hv2-banner__copy">
        <b>接入专属模型 · 解锁全能食灵助手</b>
        <small>接入一个 OpenAI 兼容模型，推荐、菜谱和营养问答才会真正开火。</small>
      </span>
      <span class="hv2-banner__arrow">${icon('arrowRight')}</span>
    </button>
  `;
}

function inspirationHtml(dishes) {
  if (!dishes.length) {
    return html`
      <div class="hv2-inspiration-empty">
        <span>${icon('sparkles')}</span>
        <p>菜谱库暂时没有回应。刷新后再让食灵翻一翻。</p>
      </div>
    `;
  }
  return html`
    <div class="hv2-dish-rail">
      ${dishes.map(
        (dish) => html`
          <a class="hv2-dish-card" href="/dishes/${encodeURIComponent(dish.id)}" data-nav>
            <span class="hv2-dish-card__media">
              ${image(dish.image, dish.name, { name: dish.name, className: 'hv2-dish-card__img' })}
              <span class="hv2-dish-card__kcal" data-hv2-dish-kcal="${dish.id}">待估算</span>
            </span>
            <span class="hv2-dish-card__body">
              <strong>${dish.name}</strong>
              <span class="hv2-dish-card__tags">
                ${cuisineName(dish.cuisine) ? html`<i>${cuisineName(dish.cuisine)}</i>` : ''}
                ${tasteName(dish.tastes?.[0]) ? html`<i class="is-taste">${tasteName(dish.tastes[0])}</i>` : ''}
              </span>
              <em>${dish.oneLiner || dish.signature || dish.intro || '翻开这道菜，看看它的风味与做法。'}</em>
            </span>
          </a>
        `
      )}
    </div>
  `;
}

function inspirationSection() {
  return html`
    <section class="hv2-card hv2-inspiration-card">
      <header class="hv2-card__head">
        <div>
          <span class="hv2-kicker">AI 寻味灵感</span>
          <h2>${greetingOf()}，此刻翻到这三道。</h2>
        </div>
        <a class="hv2-text-link" href="/workshop?tab=recommend" data-nav>去 AI 推荐 ${icon('chevronRight')}</a>
      </header>
      <div data-hv2-inspiration>${skeletonCards(1)}</div>

      <div class="hv2-pantry">
        <div class="hv2-pantry__head">
          <div>
            <span class="hv2-kicker">手边食材 · 快速拼菜</span>
            <p>点一样，带着它进食材厨房，用 Epicure 风味图继续配。</p>
          </div>
          <span class="hv2-pantry__stamp">6 样</span>
        </div>
        <div class="hv2-chip-grid">
          ${COMMON_INGREDIENTS.map(
            (name, index) => html`
              <button class="hv2-ingredient-chip" type="button" data-hv2-ingredient="${name}" style="--i:${index}">
                <span>${name.slice(0, 1)}</span>
                <b>${name}</b>
                ${icon('plus')}
              </button>
            `
          )}
        </div>
      </div>
    </section>
  `;
}

function mapSection() {
  return html`
    <section class="hv2-card hv2-map-card" data-hv2-map-card>
      <div class="hv2-map-card__loading">${skeletonCards(1)}</div>
    </section>
  `;
}

function communitySection() {
  return html`
    <section class="hv2-community-section">
      <header class="hv2-community-head">
        <div>
          <span class="hv2-kicker">食友社区</span>
          <h2>看看别人今天，认真吃了什么。</h2>
        </div>
        <a class="hv2-text-link" href="/community" data-nav>去广场 ${icon('chevronRight')}</a>
      </header>
      <div class="hv2-feed" data-hv2-feed>${skeletonCards(2)}</div>
      <div class="hv2-feed-sentinel" data-hv2-feed-sentinel aria-hidden="true"></div>
      <p class="hv2-feed-end" data-hv2-feed-end hidden>已经翻到今天的尽头。</p>
    </section>
  `;
}

function normalizeSearchText(value) {
  return String(value ?? '')
    .toLowerCase()
    .replace(/[\s\u3000·•,，。.!！?？、;；:：/／\\|()[\]（）【】<>《》"'“”‘’\-—_]+/g, '');
}

function searchText(value) {
  if (Array.isArray(value)) return value.map(searchText).filter(Boolean).join(' ');
  if (value && typeof value === 'object') {
    return [value.name, value.cn, value.standardName, value.inputName, value.label, value.title]
      .filter(Boolean)
      .join(' ');
  }
  return String(value ?? '');
}

function ingredientNameOf(item) {
  if (typeof item === 'string') return item.trim();
  if (!item || typeof item !== 'object') return '';
  return String(item.standardName || item.name || item.cn || item.inputName || item.epicure || item.label || '').trim();
}

function atlasTasteOf(dish) {
  return (Array.isArray(dish?.tastes) ? dish.tastes : [])
    .map((taste) => (typeof taste === 'string' ? TASTE_BY_ID[taste] : taste))
    .filter(Boolean);
}

function atlasDishScore(dish, needle) {
  if (!needle) return 0;
  const cuisine = CUISINE_BY_ID[dish?.cuisine];
  const tastes = atlasTasteOf(dish);
  const tasteText = tastes
    .map((taste) => [taste.name, taste.en, taste.desc, Array.isArray(taste.notes) ? taste.notes.join(' ') : taste.notes].filter(Boolean).join(' '))
    .join(' ');

  // 数字画册里可用于检索的全部字段：菜名、菜系、味型、食材与画册文案。
  // 统一小写并去掉空白/标点后使用 includes()，英文菜名也不区分大小写。
  const fields = [
    dish?.name,
    dish?.nameEn,
    dish?.englishName,
    dish?.enName,
    dish?.aliases,
    cuisine?.name,
    cuisine?.en,
    cuisine?.region,
    cuisine?.tagline,
    tasteText,
    dish?.signature,
    dish?.oneLiner,
    dish?.intro,
    dish?.texture,
    dish?.history,
    dish?.ingredients,
    dish?.mainIngredients,
    dish?.tags,
    dish?.techniques,
    dish?.knowledge
  ];
  const haystack = normalizeSearchText(fields.map(searchText).join(' '));
  if (!haystack.includes(needle)) return 0;

  const name = normalizeSearchText(dish?.name);
  let score = 40;
  if (name === needle) score = 320;
  else if (name.startsWith(needle)) score = 240;
  else if (name.includes(needle)) score = 180;

  const aliasList = (Array.isArray(dish?.aliases) ? dish.aliases : [dish?.aliases])
    .map((alias) => normalizeSearchText(alias))
    .filter(Boolean);
  if (aliasList.some((alias) => alias === needle || alias.includes(needle))) score = Math.max(score, 220);
  if (normalizeSearchText(cuisine?.name).includes(needle)) score += 80;
  if (normalizeSearchText(tasteText).includes(needle)) score += 90;
  if (normalizeSearchText(searchText(dish?.ingredients) + searchText(dish?.mainIngredients)).includes(needle)) score += 60;
  return score;
}

function atlasDisplayText(value) {
  if (Array.isArray(value)) return value.map(atlasDisplayText).filter(Boolean);
  if (value && typeof value === 'object') {
    return String(value.text || value.content || value.note || value.desc || value.summary || value.name || '').trim();
  }
  return String(value ?? '').trim();
}

function atlasTextList(value) {
  const rows = Array.isArray(value) ? value : [value];
  return rows
    .flatMap((item) => {
      const text = atlasDisplayText(item);
      return Array.isArray(text) ? text : [text];
    })
    .filter(Boolean);
}

function atlasIngredientRows(dish) {
  const rows = Array.isArray(dish?.ingredients)
    ? dish.ingredients
    : Array.isArray(dish?.mainIngredients)
      ? dish.mainIngredients
      : [];
  return rows
    .map((item) => {
      if (typeof item === 'string') return { name: item.trim(), amount: '' };
      if (!item || typeof item !== 'object') return null;
      const name = ingredientNameOf(item);
      const amount = [item.amount, item.unit].filter(Boolean).join('');
      return name ? { name, amount } : null;
    })
    .filter(Boolean);
}

function atlasSearchListHtml(hits) {
  return html`
    <section class="hv2-card hv2-atlas-list">
      <header class="hv2-atlas-list__head">
        <span class="hv2-kicker">画册匹配 · ${hits.length}</span>
        <h2>先在画册里选一道</h2>
        <p>点开任意一道，直接在这里读它的完整画册详情。</p>
      </header>
      <div class="hv2-atlas-hit-list">
        ${hits.map((dish) => {
          const cuisine = CUISINE_BY_ID[dish?.cuisine]?.name || '';
          const tastes = atlasTasteOf(dish).map((taste) => taste.name).slice(0, 2);
          const summary = String(dish?.intro || dish?.oneLiner || dish?.signature || '').replace(/\s+/g, ' ').trim();
          return html`
            <button class="hv2-atlas-hit" type="button" data-hv2-search-open="${dish.id}" aria-label="查看${dish.name}的数字画册详情">
              ${image(dish.image, dish.name || '菜品', { name: dish.name || '菜品', className: 'hv2-atlas-hit__img' })}
              <span class="hv2-atlas-hit__body">
                <strong>${dish.name || '未命名菜品'}</strong>
                <small>${[cuisine, ...tastes].filter(Boolean).join(' · ') || '数字画册'}</small>
                ${summary ? html`<em>${summary.slice(0, 56)}</em>` : ''}
              </span>
              <span class="hv2-atlas-hit__cta">查看 ${icon('chevronRight')}</span>
            </button>
          `;
        })}
      </div>
    </section>
  `;
}

function atlasSearchDetailHtml(dish, { total, index }) {
  const cuisine = CUISINE_BY_ID[dish?.cuisine];
  const tastes = atlasTasteOf(dish);
  const ingredients = atlasIngredientRows(dish);
  const techniques = atlasTextList(dish?.techniques);
  const knowledge = atlasTextList(dish?.knowledge);
  const history = atlasTextList(dish?.history).join(' ');
  const intro = atlasTextList(dish?.intro || dish?.oneLiner || dish?.signature).join(' ');
  const texture = atlasTextList(dish?.texture).join(' ');
  const totalMinutes = minutes(dish);
  const timeText = totalMinutes ? `约 ${totalMinutes} 分钟` : atlasDisplayText(dish?.cookTime || dish?.time);
  const prep = Number(dish?.prep);
  const cook = Number(dish?.cook);
  const difficulty = difficultyLabel(dish?.difficulty);
  const servings = Number(dish?.servings);
  const detailKicker =
    total > 1 ? `数字画册详情 · ${index + 1} / ${total}` : '数字画册详情 · 唯一命中';

  return html`
    <article class="hv2-card hv2-atlas-detail">
      ${total > 1
        ? html`
            <div class="hv2-atlas-detail__toolbar">
              <button class="hv2-atlas-detail__back" type="button" data-hv2-search-back>${icon('arrowLeft')} 返回匹配列表</button>
              <span>${index + 1} / ${total}</span>
            </div>
          `
        : ''}
      <div class="hv2-atlas-detail__media">
        ${image(dish.image, dish.alt || dish.name || '菜品', { name: dish.name || '菜品', className: 'hv2-atlas-detail__img', eager: true })}
        <div class="hv2-atlas-detail__veil"></div>
        <span class="hv2-atlas-detail__stamp">${cuisine?.name || '中国菜'}</span>
        <div class="hv2-atlas-detail__head">
          <span class="hv2-kicker">${detailKicker}</span>
          <h2>${dish.name || '未命名菜品'}</h2>
          ${dish.nameEn || dish.englishName ? html`<small>${dish.nameEn || dish.englishName}</small>` : ''}
        </div>
      </div>

      <div class="hv2-atlas-detail__body">
        <div class="hv2-atlas-tags">
          <span class="hv2-atlas-tag hv2-atlas-tag--cuisine">${cuisine?.name || '中国菜'}</span>
          ${tastes.map((taste) => html`<span class="hv2-atlas-tag hv2-atlas-tag--taste">${taste.name}</span>`)}
          ${dish.signature ? html`<span class="hv2-atlas-tag hv2-atlas-tag--signature">${atlasTextList(dish.signature).join(' ')}</span>` : ''}
        </div>

        ${intro ? html`<p class="hv2-atlas-detail__intro">${intro}</p>` : ''}

        <div class="hv2-atlas-facts">
          ${timeText ? html`<span>${icon('clock')} ${timeText}</span>` : ''}
          ${prep > 0 ? html`<span>备料 ${prep} 分钟</span>` : ''}
          ${cook > 0 ? html`<span>烹制 ${cook} 分钟</span>` : ''}
          ${difficulty ? html`<span>${icon('flame')} ${difficulty}</span>` : ''}
          ${Number.isFinite(servings) && servings > 0 ? html`<span>${icon('utensils')} ${servings} 人份</span>` : ''}
        </div>

        ${texture
          ? html`
              <section class="hv2-atlas-detail__section hv2-atlas-detail__section--story">
                <h3>口感</h3>
                <p>${texture}</p>
              </section>
            `
          : ''}

        ${ingredients.length
          ? html`
              <section class="hv2-atlas-detail__section">
                <h3>代表食材</h3>
                <div class="hv2-atlas-ingredients">
                  ${ingredients.map(
                    (item) => html`<span class="hv2-atlas-ingredient"><b>${item.name}</b>${item.amount ? html`<small>${item.amount}</small>` : ''}</span>`
                  )}
                </div>
              </section>
            `
          : ''}

        ${techniques.length
          ? html`
              <section class="hv2-atlas-detail__section">
                <h3>做法要点</h3>
                <ol class="hv2-atlas-steps">
                  ${techniques.map(
                    (item, step) => html`<li><span>${step + 1}</span><p>${item}</p></li>`
                  )}
                </ol>
              </section>
            `
          : ''}

        ${knowledge.length
          ? html`
              <section class="hv2-atlas-detail__section">
                <h3>画册档案</h3>
                <ul class="hv2-atlas-knowledge">
                  ${knowledge.map((item) => html`<li>${item}</li>`)}
                </ul>
              </section>
            `
          : ''}

        ${history
          ? html`
              <section class="hv2-atlas-detail__section hv2-atlas-detail__section--story">
                <h3>来处与风味</h3>
                <p>${history}</p>
              </section>
            `
          : ''}

        <div class="hv2-atlas-detail__actions">
          ${total > 1
            ? html`<button class="btn btn--ghost btn--sm" type="button" data-hv2-search-back>${icon('arrowLeft')} 返回 ${total} 道匹配</button>`
            : ''}
          <a class="btn btn--ghost btn--sm" href="/dishes/${encodeURIComponent(dish.id)}" data-nav>${icon('book')} 完整菜品页</a>
        </div>
      </div>
    </article>
  `;
}

function homeSearchResultsHtml({ query, hits, selectedId, loading, error, loaded }) {
  const total = hits.length;
  const selected = total === 1 ? hits[0] : hits.find((dish) => String(dish.id) === String(selectedId));
  const index = selected ? hits.indexOf(selected) : 0;
  const summary = error
    ? '数字画册暂时没有打开'
    : !loaded || loading
      ? '正在读取完整数字画册…'
      : total
        ? `在数字画册中找到 ${total} 道菜`
        : '数字画册中没有匹配的菜品';

  return html`
    <div class="hv2-search-view">
      <header class="hv2-search-result-head">
        <div class="hv2-search-result-head__copy">
          <span class="hv2-kicker">数字画册 · ATLAS</span>
          <h1>“<em>${query}</em>”</h1>
          <p>${summary}</p>
        </div>
        <button class="hv2-search-result-exit" type="button" data-hv2-search-exit>
          ${icon('arrowLeft')} 返回首页
        </button>
      </header>

      ${error
        ? html`
            <div class="hv2-card hv2-search-empty hv2-search-error">
              <span class="hv2-search-empty__mark" aria-hidden="true">${icon('alert')}</span>
              <h2>数字画册暂时没有打开</h2>
              <p>搜索需要读取完整的画册数据，请检查网络后重试；这不是“画册里没有这道菜”。</p>
              <button class="btn btn--ghost btn--sm" type="button" data-hv2-search-retry>${icon('search')} 重新读取画册</button>
            </div>
          `
        : !loaded || loading
          ? html`
              <div class="hv2-card hv2-search-loading">
                <span class="hv2-search-loading__mark" aria-hidden="true">${icon('book')}</span>
                <div><b>正在翻数字画册</b><p>八大菜系的画册条目正在合到一起。</p></div>
              </div>
            `
          : !total
            ? html`
                <div class="hv2-card hv2-search-empty">
                  <span class="hv2-search-empty__mark" aria-hidden="true">${icon('search')}</span>
                  <h2>没有找到“${query}”</h2>
                  <p>换一个更短的菜名、菜系、味型或食材试试；只搜一个字也可以。</p>
                  <button class="btn btn--ghost btn--sm" type="button" data-hv2-search-exit>${icon('arrowLeft')} 回到首页推荐</button>
                </div>
              `
            : selected
              ? atlasSearchDetailHtml(selected, { total, index })
              : atlasSearchListHtml(hits)}
    </div>
  `;
}

function pageMarkup(term) {
  return html`
    ${headerHtml()}
    ${drawerHtml(term)}
    <main class="hv2-main" data-hv2-main>
      <div class="hv2-search-results" data-hv2-search-results hidden></div>

      <section class="hv2-welcome">
        <span class="eyebrow">${todayKey().replace(/-/g, ' · ')}</span>
        <h1>${greetingOf()}。<em>今天，想吃点什么？</em></h1>
        <p>先看看食灵今天挑的这一口，再顺着时令，把这一顿安顿好。</p>
      </section>

      <div data-hv2-rec>${recommendationSkeleton()}</div>

      <section class="hv2-card hv2-rank-card" data-hv2-hot-dishes-card>
        <header class="hv2-card__head hv2-rank-card__head">
          <div>
            <span class="hv2-kicker">热门菜品 · TOP 3</span>
            <h2>大家都在点的这三道。</h2>
          </div>
          <span class="hv2-rank-stamp">${icon('flame')} 广场热度</span>
        </header>
        <div data-hv2-hot-dishes>
          <div class="hv2-rank-skeleton"><span></span><span></span><span></span></div>
        </div>
      </section>

      <section class="hv2-card hv2-rank-card" data-hv2-hot-posts-card>
        <header class="hv2-card__head hv2-rank-card__head">
          <div>
            <span class="hv2-kicker">热门广场 · TOP 3</span>
            <h2>这三桌，大家都在看。</h2>
          </div>
          <a class="hv2-text-link" href="/community" data-nav>去广场 ${icon('chevronRight')}</a>
        </header>
        <div data-hv2-hot-posts>
          <div class="hv2-rank-skeleton"><span></span><span></span><span></span></div>
        </div>
      </section>

      <div data-hv2-meal></div>
      <div data-hv2-banner></div>
      ${inspirationSection()}
      ${mapSection()}
      ${communitySection()}
      <footer class="hv2-foot">
        <span class="brand-mark brand-mark--sm">食</span>
        <p>食有灵 · 把中国菜的味道讲清楚</p>
        <small>菜品、营养、地图与社区内容均来自站内数据；没有数据时留白，不编造。</small>
      </footer>
    </main>
  `;
}

function mapCardHtml(city, catalog) {
  const dishes = Array.isArray(catalog?.dishes) ? catalog.dishes : [];
  const cityDishes = city ? dishes.filter((dish) => dish.cityId === city.id) : [];
  const count = cityDishes.length || Number(city?.dishCount) || 0;
  const checkinCount = Number(city?.checkinCount) || 0;
  const province = (Array.isArray(catalog?.provinces) ? catalog.provinces : []).find((item) => item.id === city?.provinceId);
  const provinceName = province?.shortName || province?.name || '中国';
  const coord = Array.isArray(city?.coord) ? city.coord : [104, 35];
  const x = Math.min(96, Math.max(4, ((coord[0] - 73) / 62) * 100));
  const y = Math.min(88, Math.max(12, ((54 - coord[1]) / 36) * 100));
  return html`
    <section class="hv2-card hv2-map-card">
      <header class="hv2-card__head hv2-map-card__head">
        <div>
          <span class="hv2-kicker">食遇 · 城市风味地图</span>
          <h2>${city?.name || '中国城市'}，一口一口走。</h2>
        </div>
        <a class="hv2-mini-action" href="/checkins/new${city ? `?city=${encodeURIComponent(city.id)}` : ''}" data-nav>${icon('plus')} 打卡</a>
      </header>
      <div class="hv2-map-card__body">
        <div class="hv2-map-card__stats">
          <p><b>${count}</b><span>道本地代表菜</span></p>
          <p><b>${checkinCount}</b><span>处食客打卡</span></p>
          <a href="/map${city ? `?city=${encodeURIComponent(city.id)}` : ''}" data-nav>打开完整地图 ${icon('arrowRight')}</a>
        </div>
        <a class="hv2-map-preview" href="/map${city ? `?city=${encodeURIComponent(city.id)}` : ''}" data-nav aria-label="打开${city?.name || '中国'}风味地图">
          <svg viewBox="0 0 240 132" aria-hidden="true">
            <path class="hv2-map-preview__land" d="M20 88c18-24 28-46 54-52 22-5 34 9 52 3 22-7 36-23 58-16 18 6 26 26 21 44-5 20-22 37-45 41-28 5-48-7-70-3-24 4-48 16-70 3Z"></path>
            <path class="hv2-map-preview__river" d="M44 30c14 24 8 44 28 58 12 8 27 11 38 24"></path>
            <path class="hv2-map-preview__river hv2-map-preview__river--b" d="M176 20c-10 18-7 34-22 48-9 8-21 13-27 27"></path>
            <circle class="hv2-map-preview__pulse" cx="${x * 2.4}" cy="${y * 1.32}" r="16"></circle>
            <circle class="hv2-map-preview__pin" cx="${x * 2.4}" cy="${y * 1.32}" r="5"></circle>
            <text class="hv2-map-preview__label" x="${x * 2.4}" y="${y * 1.32 - 12}" text-anchor="middle">${city?.name || '食遇'}</text>
          </svg>
          <span class="hv2-map-preview__caption">${provinceName} · 风味坐标</span>
        </a>
      </div>
    </section>
  `;
}

function postHtml(post, liked) {
  const images = Array.isArray(post.images) && post.images.length ? post.images : post.image ? [post.image] : [];
  const commentCount = Array.isArray(post.comments) ? post.comments.length : Number(post.commentCount) || 0;
  return html`
    <article class="hv2-post" data-hv2-post="${post.id}">
      <a class="hv2-post__main" href="/community/${encodeURIComponent(post.id)}" data-nav>
        <header class="hv2-post__head">
          ${avatar(post.author?.name || '食客', 'sm', post.author?.avatar)}
          <span class="hv2-post__who">
            <strong>${post.author?.name || '食客'}</strong>
            <small>${formatTime(post.createdAt)}${post.kind ? ` · ${post.kind}` : ''}</small>
          </span>
          ${post.recipe ? html`<span class="hv2-post__recipe">${icon('book')} 菜谱</span>` : ''}
        </header>
        ${post.title ? html`<h3>${post.title}</h3>` : ''}
        <p>${String(post.content || '').slice(0, 180)}</p>
        ${images.length
          ? html`<span class="hv2-post__media">
              ${image(images[0], post.title || '食友的做菜记录', { name: post.title || '做菜记录', className: 'hv2-post__img' })}
              ${post.cityName ? html`<i>${icon('mapPin')} ${post.cityName}</i>` : ''}
            </span>`
          : ''}
      </a>
      <footer class="hv2-post__foot">
        <button class="hv2-post__like ${liked ? 'is-liked' : ''}" type="button" data-hv2-like="${post.id}" aria-pressed="${liked}">
          ${icon(liked ? 'heartFill' : 'heart')}<span data-hv2-like-count>${Number(post.likes) || 0}</span>
        </button>
        <a href="/community/${encodeURIComponent(post.id)}" data-nav>${icon('chat')} ${commentCount}</a>
        <a class="hv2-post__more" href="/community/${encodeURIComponent(post.id)}" data-nav>看详情 ${icon('chevronRight')}</a>
      </footer>
    </article>
  `;
}

function mealSheetContent(meal) {
  const suggestions = [];
  return html`
    <div class="hv2-add-food" data-hv2-add-food>
      <div class="hv2-add-food__meal">
        <span>${icon('utensils')} 记入 ${MEAL_LABEL[meal] || '加餐'}</span>
        <small>只会保存到本机，不同步到账号。</small>
      </div>
      <form class="hv2-food-search" data-hv2-food-form>
        ${icon('search')}
        <input type="search" name="food" placeholder="搜站内菜品，或直接写菜名，如「番茄炒蛋」" autocomplete="off" enterkeyhint="search" />
        <button type="submit">算一下</button>
      </form>
      <div class="hv2-food-suggest" data-hv2-food-suggest>
        <span>常吃的</span>
        ${['番茄炒蛋', '牛肉面', '白米饭', '清蒸鱼'].map((name) => html`<button type="button" data-hv2-food-quick="${name}">${name}</button>`)}
      </div>
      <div data-hv2-food-results></div>
      <div data-hv2-food-preview></div>
      <p class="hv2-add-food__note">${icon('info')} 热量由站内食物成分库按食材估算；估算会标注，不把它说成精确检测。</p>
      ${suggestions.join('')}
    </div>
  `;
}

export default {
  title: '食有灵 · FOOD SOUL',
  tab: 'home',
  async mount(root) {
    root.classList.add('hv2-page');
    document.body.classList.add('hv2-home-active');
    const term = solarTermOf();
    const state = {
      dishes: [],
      posts: [],
      hotPosts: [],
      hotDishes: [],
      recommendation: null,
      recBusy: false,
      postPage: 1,
      postHasMore: true,
      postLoading: false,
      catalog: null,
      city: null,
      auth: getAuth(),
      aiReady: aiReadyOf(getAuth()),
      unread: false,
      latestReplyAt: 0,
      diet: getDietPreference(),
      wallpaperDish: null,
      drawerOpen: false,
      disposed: false,
      searchActive: false,
      searchQuery: '',
      searchPool: [],
      searchDetailId: '',
      searchAtlasLoaded: false,
      searchAtlasPromise: null,
      searchAtlasError: '',
      searchBusy: false,
      searchReturnScroll: 0
    };
    root.innerHTML = pageMarkup(term).toString();

    const body = qs('[data-hv2-main]', root);
    const recHost = qs('[data-hv2-rec]', root);
    const hotDishesHost = qs('[data-hv2-hot-dishes]', root);
    const hotPostsHost = qs('[data-hv2-hot-posts]', root);
    const mealHost = qs('[data-hv2-meal]', root);
    const bannerHost = qs('[data-hv2-banner]', root);
    const inspirationHost = qs('[data-hv2-inspiration]', root);
    const feedHost = qs('[data-hv2-feed]', root);
    const drawer = qs('[data-hv2-drawer]', root);
    const header = qs('[data-hv2-header]', root);
    const handle = qs('[data-hv2-drawer-toggle]', root);
    const aiDot = qs('[data-hv2-ai-dot]', root);
    const unreadDot = qs('[data-hv2-unread]', root);
    const searchForm = qs('[data-hv2-search-form]', root);
    const searchInput = qs('[data-hv2-search-input]', root);
    const searchClear = qs('[data-hv2-search-clear]', root);
    const searchResults = qs('[data-hv2-search-results]', root);

    let unsubscribeStore = () => {};
    let feedObserver = null;
    let touchState = null;
    let pullFrame = 0;
    let recTimer = 0;
    let disposed = false;
    let deactivated = false;
    const HOME_SCROLL_KEY = 'foodsoul.home.scroll.v1';
    let restoreScrollValue = 0;
    try {
      restoreScrollValue = Math.max(0, Number(sessionStorage.getItem(HOME_SCROLL_KEY)) || 0);
    } catch {
      restoreScrollValue = 0;
    }

    function saveHomeScroll() {
      try {
        sessionStorage.setItem(HOME_SCROLL_KEY, String(body?.scrollTop || 0));
      } catch {
        /* 本地存储不可用时不影响页面。 */
      }
    }

    function restoreHomeScroll() {
      if (!restoreScrollValue) return;
      if (!root.isConnected || disposed) return;
      const max = body.scrollHeight - body.clientHeight;
      // 内容未铺满时不写一个会被浏览器截断的值；路由缓存返回时由
      // router 的视口恢复负责，这里仅用于冷启动/缓存淘汰后的兜底。
      if (max < restoreScrollValue - 4) return;
      body.scrollTop = restoreScrollValue;
      restoreScrollValue = 0;
    }

    const searchBackInterceptor = () => {
      if (document.body.classList.contains('hv2-wallpaper-open')) {
        document.querySelector('.hv2-wallpaper [data-hv2-wallpaper-close]')?.click();
        return true;
      }
      if (state.searchActive) {
        exitSearch();
        return true;
      }
      if (state.drawerOpen) {
        setDrawer(false);
        return true;
      }
      return false;
    };

    function syncSearchClear() {
      if (!searchClear) return;
      searchClear.hidden = !String(searchInput?.value || '').trim();
    }

    function setSearchMode(active) {
      state.searchActive = Boolean(active);
      if (searchResults) searchResults.hidden = !state.searchActive;
      body.classList.toggle('is-searching', state.searchActive);
      document.body.classList.toggle('hv2-search-mode', state.searchActive);
      if (!state.searchActive) {
        state.searchQuery = '';
        state.searchDetailId = '';
        if (searchResults) searchResults.innerHTML = '';
      }
    }

    function exitSearch() {
      if (!state.searchActive) return;
      const target = state.searchReturnScroll;
      searchInput?.blur();
      setSearchMode(false);
      if (searchInput) searchInput.value = '';
      syncSearchClear();
      state.searchReturnScroll = 0;
      // 退出搜索后首页内容已经重新显示，立即同步恢复滚动位置；不做 rAF 延迟，
      // 避免用户看到先回到顶部、下一帧才跳回原位置。
      if (!root.isConnected || disposed) return;
      const max = Math.max(0, body.scrollHeight - body.clientHeight);
      const previous = body.style.scrollBehavior;
      body.style.scrollBehavior = 'auto';
      body.scrollTop = Math.min(target, max);
      if (previous) body.style.scrollBehavior = previous;
      else body.style.removeProperty('scroll-behavior');
    }

    function paintSearch() {
      if (!searchResults || !state.searchActive) return;
      const query = normalizeSearchText(state.searchQuery);
      if (!query) return;
      // 只检索数字画册的菜品集合，不再混入广场帖、食材聚合或分类入口。
      const hits = state.searchPool
        .map((item) => ({ item, score: atlasDishScore(item, query) }))
        .filter((entry) => entry.score > 0)
        .sort((a, b) => b.score - a.score || String(a.item.name || '').localeCompare(String(b.item.name || ''), 'zh-Hans-CN'))
        .map((entry) => entry.item);
      searchResults.innerHTML = homeSearchResultsHtml({
        query: state.searchQuery,
        hits,
        selectedId: state.searchDetailId,
        loading: state.searchBusy,
        error: state.searchAtlasError,
        loaded: state.searchAtlasLoaded
      }).toString();
    }

    function ensureSearchData(force = false) {
      if (!force && state.searchAtlasLoaded) return Promise.resolve();
      if (state.searchAtlasPromise) return state.searchAtlasPromise;
      if (force) {
        state.searchAtlasLoaded = false;
        state.searchAtlasError = '';
      }
      state.searchBusy = true;
      state.searchAtlasError = '';
      if (state.searchActive) paintSearch();
      state.searchAtlasPromise = loadAtlasDishes()
        .then((items) => {
          if (disposed) return;
          state.searchPool = items;
          state.searchAtlasLoaded = true;
        })
        .catch(() => {
          if (disposed) return;
          // 读不全画册时不能伪装成“没有这道菜”，单独进入可重试的错误态。
          state.searchAtlasError = 'load-failed';
        })
        .finally(() => {
          state.searchBusy = false;
          state.searchAtlasPromise = null;
          if (!disposed && state.searchActive) paintSearch();
        });
      return state.searchAtlasPromise;
    }

    function runSearch(raw) {
      const query = String(raw ?? searchInput?.value ?? '').trim();
      if (!normalizeSearchText(query)) {
        exitSearch();
        return;
      }
      if (!state.searchActive) state.searchReturnScroll = body.scrollTop;
      state.searchActive = true;
      state.searchQuery = query;
      state.searchDetailId = '';
      if (searchInput) searchInput.value = query;
      syncSearchClear();
      if (searchResults) searchResults.hidden = false;
      body.classList.add('is-searching');
      document.body.classList.add('hv2-search-mode');
      body.scrollTop = 0;
      void ensureSearchData();
      paintSearch();
    }

    function focusSearchFromUrl() {
      let url;
      try {
        url = new URL(window.location.href);
      } catch {
        return;
      }
      if (url.searchParams.get('focus') !== 'search') return;
      const focusOnce = () => {
        if (!root.isConnected || disposed || !searchInput) return;
        searchInput.focus({ preventScroll: true });
      };
      // 从别的页面回到首页时，路由过渡结束前浏览器可能再把焦点还给 body；
      // 先抢一次，再在过渡结束后确认一次，避免链接跳过来却不弹键盘。
      window.setTimeout(focusOnce, 220);
      window.setTimeout(() => {
        if (!root.isConnected || disposed) return;
        if (document.activeElement === document.body) focusOnce();
        url.searchParams.delete('focus');
        const next = `${url.pathname}${url.search}${url.hash}`;
        try {
          history.replaceState(history.state, '', next);
        } catch {
          /* 地址栏不可写时保持原地址，不影响搜索框聚焦。 */
        }
        replaceCurrentPath(next);
      }, 620);
    }

    function paintNutrition() {
      if (!root.isConnected) return;
      const summary = nutritionSummary();
      mealHost.innerHTML = mealCardHtml(summary, state.diet).toString();
      updateJourney();
      bindNutrition();
    }

    function bindNutrition() {
      qsa('[data-hv2-add-meal]', mealHost).forEach((button) => {
        button.addEventListener('click', () => openMealSheet(button.dataset.hv2AddMeal));
      });
      qs('[data-hv2-diet-toggle]', mealHost)?.addEventListener('click', () => {
        state.diet = state.diet === 'light' ? 'home' : 'light';
        setDietPreference(state.diet);
        paintNutrition();
        toast(state.diet === 'light' ? '已切换到控卡轻食' : '已切换回家常均衡', 'ok', 1800);
      });
      qs('[data-hv2-ask-nutrition]', mealHost)?.addEventListener('click', () => {
        openAssistantNutrition();
      });
    }

    function updateJourney() {
      const stats = getFoodJourneyStats();
      qs('[data-hv2-total-days]', root)?.replaceChildren(document.createTextNode(String(stats.totalDays)));
      qs('[data-hv2-streak]', root)?.replaceChildren(document.createTextNode(String(stats.streak)));
    }

    function applyAiReady() {
      const ready = state.aiReady;
      aiDot.classList.toggle('is-ready', ready === true);
      aiDot.classList.toggle('is-off', ready === false);
      aiDot.title = ready ? 'AI 已就绪' : ready === false ? 'AI 尚未接入' : '正在确认 AI';
      const avatarButton = qs('[data-hv2-ai]', root);
      if (avatarButton) avatarButton.dataset.state = ready ? 'ready' : ready === false ? 'off' : 'pending';
      const face = qs('[data-hv2-face]', root);
      if (face && !face.querySelector('svg')) {
        face.innerHTML = azaoAvatarSVG(ready === false ? 'unconfigured' : 'idle');
      }
      bannerHost.innerHTML = bannerHtml(ready, term).toString();
      qs('[data-hv2-banner-action]', bannerHost)?.addEventListener('click', () => {
        if (state.aiReady) navigate(`/workshop?tab=recommend&term=${encodeURIComponent(term.name)}`);
        else navigate('/profile/ai');
      });
    }

    function openAssistantNutrition() {
      openAzaoAssistant();
      window.setTimeout(() => {
        const button = document.querySelector('[data-azao-feature="nutrition"]');
        if (button && button.getAttribute('aria-pressed') !== 'true') button.click();
      }, 80);
    }

    function openMealSheet(meal) {
      const sheet = openSheet({
        title: '加一笔饮食',
        sub: '先算清热量与营养，再记进今天。',
        content: mealSheetContent(meal),
        onMount(sheetBody, close) {
          const form = qs('[data-hv2-food-form]', sheetBody);
          const input = form?.querySelector('input');
          const resultsHost = qs('[data-hv2-food-results]', sheetBody);
          const previewHost = qs('[data-hv2-food-preview]', sheetBody);
          let current = null;
          let busy = false;

          const paintPreview = () => {
            if (!current) {
              previewHost.innerHTML = '';
              return;
            }
            const { name, nutrition, fallbackIngredients } = current;
            const energy = kcalOf(nutrition);
            const estimated = Boolean(nutrition?.flags?.estimated);
            const incomplete = Boolean(nutrition?.flags?.incomplete);
            const dataLabel = nutrition?.dataLabel || nutrition?.dataType || (estimated ? '估算' : '数据库计算');
            previewHost.innerHTML = html`
              <div class="hv2-food-result ${incomplete ? 'is-incomplete' : ''}">
                <div class="hv2-food-result__head">
                  <div><span class="eyebrow">${dataLabel}</span><h3>${name}</h3></div>
                  <span class="hv2-food-result__kcal">${energy == null ? '—' : energy}<small>${energy == null ? '' : ' 千卡'}</small></span>
                </div>
                ${energy == null
                  ? html`<p class="hv2-food-result__warn">${icon('alert')} 站内营养库没有为这道菜匹配到足够数据，不会凭空补一个热量。你可以换一种写法，或手填已知热量。</p>
                      <label class="hv2-manual-kcal">手填热量<input type="number" inputmode="numeric" min="1" max="5000" placeholder="千卡" data-hv2-manual-kcal /></label>`
                  : html`<div class="hv2-food-result__macros">
                      <span><b>${macroOf(nutrition, 'proteinG')}</b> 蛋白质 g</span>
                      <span><b>${macroOf(nutrition, 'fatG')}</b> 脂肪 g</span>
                      <span><b>${macroOf(nutrition, 'carbsG')}</b> 碳水 g</span>
                    </div>
                    ${incomplete ? html`<p class="hv2-food-result__warn">${icon('info')} 部分食材未匹配，当前热量可能偏低；仍会如实标注为估算。</p>` : ''}`}
                <button class="btn btn--primary btn--block" type="button" data-hv2-confirm-food>
                  ${icon('plus')} 记入${MEAL_LABEL[meal] || '加餐'}
                </button>
              </div>
            `.toString();

            qs('[data-hv2-confirm-food]', previewHost)?.addEventListener('click', () => {
              if (busy) return;
              let finalKcal = energy;
              if (finalKcal == null) {
                finalKcal = Number(qs('[data-hv2-manual-kcal]', previewHost)?.value);
                if (!Number.isFinite(finalKcal) || finalKcal <= 0) {
                  toast('先填一个热量，或换一道能算的菜', 'warn');
                  return;
                }
              }
              busy = true;
              addNutritionEntry({
                meal,
                name,
                kcal: finalKcal,
                proteinG: macroOf(nutrition, 'proteinG'),
                fatG: macroOf(nutrition, 'fatG'),
                carbsG: macroOf(nutrition, 'carbsG'),
                ingredients: ingredientNamesOf(nutrition, fallbackIngredients),
                source: 'nutrition-db'
              });
              close();
              paintNutrition();
              toast(`已记入${MEAL_LABEL[meal] || '加餐'}`, 'ok', 1800);
            });
          };

          const analyze = async (name, ingredients = []) => {
            const text = String(name || '').trim();
            if (!text || busy) return;
            busy = true;
            current = null;
            resultsHost.innerHTML = '';
            previewHost.innerHTML = html`<div class="hv2-food-loading">${icon('sparkles')} 正在用站内营养库核算「${text}」...</div>`.toString();
            try {
              const res = await api.nutrition.analyze({
                dishName: text,
                ingredients,
                sourceModule: 'home'
              });
              if (!res?.ok || !res.nutrition) throw new Error(res?.error || '这道菜暂时算不出来');
              current = { name: res.nutrition.dishName || text, nutrition: res.nutrition, fallbackIngredients: ingredients };
              paintPreview();
            } catch (err) {
              previewHost.innerHTML = html`<div class="hv2-food-error">${icon('alert')} ${err?.message || '营养分析失败，请稍后再试。'}</div>`.toString();
            } finally {
              busy = false;
            }
          };

          const paintSuggestions = (query = '') => {
            const q = String(query || '').trim().toLowerCase();
            const list = state.dishes
              .filter((dish) => !q || String(dish.name || '').toLowerCase().includes(q))
              .slice(0, q ? 5 : 4);
            if (!list.length) {
              resultsHost.innerHTML = q
                ? html`<p class="hv2-food-hint">站内没有同名菜品，直接按「${query}」让营养库算一下。</p>`.toString()
                : '';
              return;
            }
            resultsHost.innerHTML = html`
              <div class="hv2-food-picks">
                ${list.map(
                  (dish) => html`<button type="button" data-hv2-pick-food="${dish.id}">
                    <span>${dish.name}</span><small>${cuisineName(dish.cuisine) || '站内菜品'}</small>
                  </button>`
                )}
              </div>
            `.toString();
            qsa('[data-hv2-pick-food]', resultsHost).forEach((button) => {
              button.addEventListener('click', () => {
                const dish = state.dishes.find((item) => item.id === button.dataset.hv2PickFood);
                if (!dish) return;
                input.value = dish.name;
                analyze(dish.name, Array.isArray(dish.ingredients) ? dish.ingredients : []);
              });
            });
          };

          form?.addEventListener('submit', (event) => {
            event.preventDefault();
            const value = String(input?.value || '').trim();
            if (!value) return;
            const matched = state.dishes.find((dish) => dish.name === value);
            analyze(value, matched?.ingredients || []);
          });
          input?.addEventListener('input', () => paintSuggestions(input.value));
          qsa('[data-hv2-food-quick]', sheetBody).forEach((button) => {
            button.addEventListener('click', () => {
              input.value = button.dataset.hv2FoodQuick;
              analyze(button.dataset.hv2FoodQuick);
            });
          });
          paintSuggestions('');
        }
      });
      return sheet;
    }

    function openCompareSheet() {
      const picks = state.dishes.slice(0, 10);
      openSheet({
        title: '营养对比',
        sub: '选两道站内菜品，用同一套食物成分库并排看。',
        content: html`
          <div class="hv2-compare">
            <div class="hv2-compare__picks">
              <label>菜品 A<select data-hv2-compare-a>${picks.map((dish) => html`<option value="${dish.id}">${dish.name}</option>`)}</select></label>
              <span>对比</span>
              <label>菜品 B<select data-hv2-compare-b>${picks.map((dish) => html`<option value="${dish.id}">${dish.name}</option>`)}</select></label>
            </div>
            <button class="btn btn--primary btn--block" type="button" data-hv2-compare-run>开始对比</button>
            <div data-hv2-compare-result class="hv2-compare__result">
              ${picks.length ? html`<p>选好两道菜后，这里会出现热量、蛋白质、脂肪与碳水的并排结果。</p>` : html`<p>菜谱库还没有加载到可用于对比的菜品。</p>`}
            </div>
          </div>
        `,
        onMount(sheetBody) {
          const a = qs('[data-hv2-compare-a]', sheetBody);
          const b = qs('[data-hv2-compare-b]', sheetBody);
          if (picks.length > 1 && b) b.selectedIndex = 1;
          qs('[data-hv2-compare-run]', sheetBody)?.addEventListener('click', async (event) => {
            const dishA = state.dishes.find((dish) => dish.id === a?.value);
            const dishB = state.dishes.find((dish) => dish.id === b?.value);
            if (!dishA || !dishB) {
              toast('先选两道菜', 'warn');
              return;
            }
            if (dishA.id === dishB.id) {
              toast('换一道不同的菜再对比', 'warn');
              return;
            }
            const resultHost = qs('[data-hv2-compare-result]', sheetBody);
            const button = event.currentTarget;
            button.disabled = true;
            resultHost.innerHTML = html`<div class="hv2-food-loading">${icon('sparkles')} 正在并排核算两道菜...</div>`.toString();
            try {
              const [resA, resB] = await Promise.all([
                api.nutrition.analyze({ dishName: dishA.name, ingredients: dishA.ingredients || [], sourceModule: 'home' }),
                api.nutrition.analyze({ dishName: dishB.name, ingredients: dishB.ingredients || [], sourceModule: 'home' })
              ]);
              if (!resA?.ok || !resB?.ok) throw new Error('其中一道菜暂时没有足够数据');
              const rows = [
                ['热量', '千卡', kcalOf(resA.nutrition), kcalOf(resB.nutrition)],
                ['蛋白质', 'g', macroOf(resA.nutrition, 'proteinG'), macroOf(resB.nutrition, 'proteinG')],
                ['脂肪', 'g', macroOf(resA.nutrition, 'fatG'), macroOf(resB.nutrition, 'fatG')],
                ['碳水', 'g', macroOf(resA.nutrition, 'carbsG'), macroOf(resB.nutrition, 'carbsG')]
              ];
              resultHost.innerHTML = html`
                <div class="hv2-compare__table">
                  <div class="hv2-compare__table-head"><span></span><b>${dishA.name}</b><b>${dishB.name}</b></div>
                  ${rows.map(
                    (row) => html`<div class="hv2-compare__table-row"><span>${row[0]}</span><b>${row[2] == null ? '—' : row[2]}<small>${row[2] == null ? '' : ` ${row[1]}`}</small></b><b>${row[3] == null ? '—' : row[3]}<small>${row[3] == null ? '' : ` ${row[1]}`}</small></b></div>`
                  )}
                </div>
                <p class="hv2-gauge-sheet__note">${icon('info')} 都以整道菜的站内营养库估算为准；不同做法会改变结果。</p>
              `.toString();
            } catch (err) {
              resultHost.innerHTML = html`<div class="hv2-food-error">${icon('alert')} ${err?.message || '对比失败，请稍后再试。'}</div>`.toString();
            } finally {
              button.disabled = false;
            }
          });
        }
      });
    }

    function openWallpaper() {
      const dish = state.wallpaperDish || state.dishes.find((item) => item.image) || null;
      if (!dish?.image) {
        toast('画册图片还在路上，稍后再试', 'warn');
        return;
      }
      const src = mediaUrl(dish.image);
      const node = document.createElement('div');
      node.className = 'hv2-wallpaper';
      node.innerHTML = html`
        <div class="hv2-wallpaper__media">
          ${image(dish.image, dish.name, { name: dish.name, className: 'hv2-wallpaper__img', eager: true })}
          <span class="hv2-wallpaper__shade"></span>
          <div class="hv2-wallpaper__top">
            <span>食有灵 · 今日画册</span>
            <button type="button" data-hv2-wallpaper-close aria-label="关闭壁纸">${icon('close')}</button>
          </div>
          <div class="hv2-wallpaper__copy">
            <span class="eyebrow">${term.label}</span>
            <h2>${dish.name}</h2>
            <p>“${term.poem.line}”</p>
            <small>— ${term.poem.source}</small>
            <div class="hv2-wallpaper__actions">
              <button class="btn btn--primary" type="button" data-hv2-wallpaper-save>${icon('image')} 保存图片</button>
              <button class="btn btn--ghost" type="button" data-hv2-wallpaper-close>先看看</button>
            </div>
            <em>若系统阻止直接下载，长按图片即可保存到相册。</em>
          </div>
        </div>
      `.toString();
      document.body.append(node);
      document.body.classList.add('hv2-wallpaper-open');
      const close = () => {
        node.remove();
        document.body.classList.remove('hv2-wallpaper-open');
      };
      qsa('[data-hv2-wallpaper-close]', node).forEach((button) => button.addEventListener('click', close));
      qs('[data-hv2-wallpaper-save]', node)?.addEventListener('click', () => {
        // 原生端图片已由本地加载器转成 data URL；用它保存可避开
        // https://localhost 直接下载 http 图片时的混合内容拦截。
        const shown = qs('.hv2-wallpaper__img', node) || qs('img', node);
        const href = shown?.currentSrc || shown?.src || src;
        const ext = /\.(png|webp|jpe?g)(?:[?#]|$)/i.exec(src)?.[1]?.replace('jpeg', 'jpg') || 'jpg';
        const link = document.createElement('a');
        link.href = href;
        link.download = `食有灵-${dish.name || '今日画册'}.${ext}`;
        link.rel = 'noopener';
        link.target = '_blank';
        document.body.append(link);
        link.click();
        link.remove();
        toast('已尝试保存；若没有下载，长按图片保存到相册', 'info', 4200);
      });
    }

    function paintMap() {
      const host = qs('[data-hv2-map-card]', root);
      if (!host) return;
      if (!state.catalog?.cities?.length) {
        host.innerHTML = html`
          <section class="hv2-card hv2-map-card">
            <header class="hv2-card__head">
              <div><span class="hv2-kicker">食遇 · 城市风味地图</span><h2>地图数据暂时没有回应。</h2></div>
            </header>
            <div class="hv2-inspiration-empty">${icon('globe')}<p>到「食遇」里重新加载城市与打卡。</p><a class="btn btn--ghost btn--sm" href="/map" data-nav>打开地图</a></div>
          </section>
        `.toString();
        return;
      }
      const cities = state.catalog.cities;
      let saved = '';
      try {
        saved = JSON.parse(sessionStorage.getItem('foodsoul.map.view.v2') || 'null')?.selectedCityId || '';
      } catch {
        saved = '';
      }
      const city =
        cities.find((item) => item.id === saved) ||
        [...cities].sort((a, b) => (Number(b.dishCount) || 0) - (Number(a.dishCount) || 0) || (Number(b.checkinCount) || 0) - (Number(a.checkinCount) || 0))[0];
      state.city = city;
      host.innerHTML = mapCardHtml(city, state.catalog).toString();
    }

    function likePost(button) {
      const postId = button.dataset.hv2Like;
      const post = state.posts.find((item) => item.id === postId);
      if (!post || button.disabled) return;
      button.disabled = true;
      const previous = Math.max(0, Number(post.likes) || 0);
      const previousLiked = button.classList.contains('is-liked');
      const countNode = qs('[data-hv2-like-count]', button);
      const optimistic = previous + (previousLiked ? -1 : 1);
      button.classList.toggle('is-liked', !previousLiked);
      button.setAttribute('aria-pressed', String(!previousLiked));
      if (countNode) countNode.textContent = String(Math.max(0, optimistic));
      api.posts
        .like(postId)
        .then((res) => {
          const likes = Number(res?.likes);
          post.likes = Number.isFinite(likes) ? likes : Math.max(0, optimistic);
          if (countNode) countNode.textContent = String(post.likes);
          button.classList.toggle('is-liked', Boolean(res?.liked));
          button.setAttribute('aria-pressed', String(Boolean(res?.liked)));
        })
        .catch((err) => {
          post.likes = previous;
          if (countNode) countNode.textContent = String(previous);
          button.classList.toggle('is-liked', previousLiked);
          button.setAttribute('aria-pressed', String(previousLiked));
          toast(err?.status === 401 ? '登录后再点赞' : err?.message || '点赞没有成功，请稍后再试', 'warn');
          if (err?.status === 401) openAuthSheet({ message: '登录后即可给食友点赞。' });
        })
        .finally(() => {
          button.disabled = false;
        });
    }

    function paintFeed({ append = false, from = 0 } = {}) {
      if (!feedHost) return;
      if (!append) feedHost.innerHTML = '';
      const me = currentUser();
      const myGuest = guestId();
      const likedIds = new Set([me?.id, myGuest].filter(Boolean));
      feedHost.insertAdjacentHTML(
        'beforeend',
        state.posts
          .slice(append ? from : 0)
          .map((post) => {
            const liked = (post.likedBy || []).some((id) => likedIds.has(id));
            return postHtml(post, liked).toString();
          })
          .join('')
      );
      if (state.posts.length === 0) {
        feedHost.innerHTML = emptyState({
          iconName: 'chat',
          title: '社区还在等第一条记录',
          text: '去广场看看，或发布一张真实的做菜照片。',
          action: html`<a class="btn btn--primary btn--sm" href="/community/new" data-nav>${icon('plus')} 发布</a>`
        }).toString();
      }
    }

    async function loadPosts(page = 1) {
      if (state.postLoading) return;
      state.postLoading = true;
      try {
        const res = await api.posts.list({ page, pageSize: 5, sort: 'latest' });
        const items = Array.isArray(res?.items) ? res.items : [];
        const from = state.posts.length;
        if (page === 1) state.posts = items;
        else state.posts = [...state.posts, ...items];
        state.postHasMore = Boolean(res?.hasMore);
        state.postPage = page;
        paintFeed({ append: page > 1, from });
        const end = qs('[data-hv2-feed-end]', root);
        if (end) end.hidden = state.postHasMore;
        if (!state.postHasMore) feedObserver?.disconnect();
      } catch (err) {
        if (page === 1) {
          feedHost.innerHTML = emptyState({
            iconName: 'alert',
            title: '社区暂时没有连上',
            text: err?.message || '检查网络后再试一次。',
            action: html`<button class="btn btn--ghost btn--sm" type="button" data-hv2-feed-retry>${icon('refresh')} 重试</button>`
          }).toString();
          qs('[data-hv2-feed-retry]', feedHost)?.addEventListener('click', () => loadPosts(1));
        }
      } finally {
        state.postLoading = false;
      }
    }

    function setupFeedObserver() {
      const sentinel = qs('[data-hv2-feed-sentinel]', root);
      if (!sentinel || !('IntersectionObserver' in window)) return;
      feedObserver = new IntersectionObserver(
        (entries) => {
          if (!entries.some((entry) => entry.isIntersecting)) return;
          if (!state.postHasMore || state.postLoading) return;
          loadPosts(state.postPage + 1);
        },
        { rootMargin: '320px 0px' }
      );
      feedObserver.observe(sentinel);
    }

    function paintInspiration(dishes) {
      inspirationHost.innerHTML = inspirationHtml(dishes).toString();
      if (!dishes.length) return;
      state.wallpaperDish = dishes[0];
      dishes.forEach((dish) => {
        api.nutrition
          .analyze({ dishName: dish.name, ingredients: dish.ingredients || [], sourceModule: 'home' })
          .then((res) => {
            const node = qs(`[data-hv2-dish-kcal="${dish.id}"]`, root);
            if (!node || !root.isConnected) return;
            const kcal = kcalOf(res?.nutrition);
            node.textContent = kcal == null ? '热量待算' : `约 ${kcal} 千卡`;
            node.classList.toggle('is-muted', kcal == null);
          })
          .catch(() => {
            const node = qs(`[data-hv2-dish-kcal="${dish.id}"]`, root);
            if (node) {
              node.textContent = '热量待算';
              node.classList.add('is-muted');
            }
          });
      });
    }

    function pickInspiration(dishes) {
      const hour = new Date().getHours();
      const block = hour < 10 ? 0 : hour < 15 ? 1 : hour < 21 ? 2 : 3;
      // 寻味灵感是图片卡：没有可用图片的条目会让整张卡空掉，
      // 优先只从有图的菜里挑；实在没有图时才退回占位图。
      const withImage = dishes.filter(hasDishImage);
      const pool = withImage.length ? withImage : dishes;
      const ranked = [...pool].sort((a, b) => hash(`${a.id}-${block}`) - hash(`${b.id}-${block}`));
      const picked = [];
      const cuisines = new Set();
      const tastes = new Set();
      const take = (dish) => {
        if (picked.length >= 3 || picked.includes(dish)) return;
        picked.push(dish);
        const cuisine = cuisineName(dish.cuisine);
        const taste = tasteName(dish.tastes?.[0]);
        if (cuisine) cuisines.add(cuisine);
        if (taste) tastes.add(taste);
      };
      ranked.forEach((dish) => {
        const cuisine = cuisineName(dish.cuisine);
        if (picked.length < 3 && (!cuisine || !cuisines.has(cuisine))) take(dish);
      });
      ranked.forEach((dish) => {
        const taste = tasteName(dish.tastes?.[0]);
        if (picked.length < 3 && (!taste || !tastes.has(taste))) take(dish);
      });
      ranked.forEach((dish) => take(dish));
      return picked.slice(0, 3);
    }

    function recommendationPool() {
      const dishes = state.dishes.length ? state.dishes : state.hotDishes;
      const block = Math.floor(new Date().getHours() / 4);
      const withImage = dishes.filter((dish) => dish?.id && dish?.name && hasDishImage(dish));
      // 推荐位必须是一道能看见的菜；没有图片的 AI 生成条目不进轮换。
      return withImage.sort((a, b) => hash(`${a.id}-${term.name}-${todayKey()}-${block}`) - hash(`${b.id}-${term.name}-${todayKey()}-${block}`));
    }

    function bindRecommendation() {
      qs('[data-hv2-rec-next]', recHost)?.addEventListener('click', (event) => {
        if (state.recBusy) return;
        const pool = recommendationPool();
        if (pool.length < 2) {
          toast('菜谱库今天只翻到这一道，稍后再来换换。', 'info', 2200);
          return;
        }
        const button = event.currentTarget;
        button.disabled = true;
        button.classList.add('is-swapping');
        state.recBusy = true;
        const current = pool.findIndex((dish) => dish.id === state.recommendation?.id);
        state.recommendation = pool[(current + 1 + pool.length) % pool.length];
        window.clearTimeout(recTimer);
        recTimer = window.setTimeout(() => {
          recTimer = 0;
          state.recBusy = false;
          paintRecommendation();
        }, 110);
      });
    }

    function paintRecommendation() {
      if (!recHost || !root.isConnected) return;
      const pool = recommendationPool();
      if (!pool.length) {
        recHost.innerHTML = recommendationHtml(null, term).toString();
        return;
      }
      if (!state.recommendation || !pool.some((dish) => dish.id === state.recommendation.id)) {
        state.recommendation = pool[0];
      }
      recHost.innerHTML = recommendationHtml(state.recommendation, term).toString();
      bindRecommendation();
    }

    function paintHotDishes() {
      if (!hotDishesHost || !root.isConnected) return;
      hotDishesHost.innerHTML = hotDishesHtml(state.hotDishes).toString();
    }

    function paintHotPosts() {
      if (!hotPostsHost || !root.isConnected) return;
      hotPostsHost.innerHTML = hotPostsHtml(state.hotPosts).toString();
    }

    function heatByDish(posts) {
      const map = new Map();
      posts.forEach((post) => {
        const dishId = String(post?.dishId || '').trim();
        if (!dishId) return;
        const current = map.get(dishId) || { dishId, heat: 0, posts: 0 };
        current.heat += Math.max(0, Number(post.likes) || 0);
        current.posts += 1;
        map.set(dishId, current);
      });
      return map;
    }

    async function loadHotDishes(posts) {
      const heatMap = heatByDish(posts);
      const ranked = [...heatMap.values()].sort((a, b) => b.heat - a.heat || b.posts - a.posts);
      // 先用真实菜谱库顶上，避免菜品详情接口慢时整块榜单一直空着。
      if (!state.hotDishes.length && state.dishes.length) {
        state.hotDishes = state.dishes.slice(0, 3).map((dish) => ({
          ...dish,
          heat: heatMap.get(dish.id)?.heat || 0,
          heatPosts: heatMap.get(dish.id)?.posts || 0
        }));
        paintHotDishes();
      }
      let dishes = [];
      if (ranked.length) {
        const wanted = ranked.slice(0, 3);
        const results = await Promise.allSettled(wanted.map((entry) => api.dish(entry.dishId)));
        if (disposed) return;
        dishes = results
          .map((result, index) => {
            if (result.status !== 'fulfilled') return null;
            const dish = result.value?.dish;
            if (!dish?.id) return null;
            return { ...dish, heat: wanted[index].heat, heatPosts: wanted[index].posts };
          })
          .filter(Boolean);
      }
      const seen = new Set(dishes.map((dish) => dish.id));
      const fallback = state.dishes.filter((dish) => !seen.has(dish.id));
      fallback.forEach((dish) => {
        const entry = heatMap.get(dish.id);
        dishes.push({ ...dish, heat: entry?.heat || 0, heatPosts: entry?.posts || 0 });
      });
      state.hotDishes = dishes.sort((a, b) => b.heat - a.heat).slice(0, 3);
      paintHotDishes();
    }

    function setDrawer(open, { animate = true } = {}) {
      state.drawerOpen = Boolean(open);
      drawer.classList.toggle('is-open', state.drawerOpen);
      drawer.setAttribute('aria-hidden', String(!state.drawerOpen));
      handle?.setAttribute('aria-expanded', String(state.drawerOpen));
      drawer.style.transform = '';
      if (!animate) drawer.style.transition = 'none';
      if (!animate) requestAnimationFrame(() => (drawer.style.transition = ''));
      document.body.classList.toggle('hv2-drawer-open', state.drawerOpen);
      if (!open) drawer.style.removeProperty('--hv2-pull');
    }

    function bindTouch() {
      // 只监听顶栏与下拉把手，不再用 window 级 touchmove 拦截整页点击。
      const canStart = () => body.scrollTop <= 2 && !document.body.classList.contains('sheet-open');
      const applyPull = () => {
        pullFrame = 0;
        if (!touchState?.pulling || state.drawerOpen) return;
        const pull = touchState.pull || 0;
        drawer.style.transform = `translate(-50%, calc(-100% + ${pull}px))`;
        drawer.style.setProperty('--hv2-pull', `${pull}px`);
        const lifted = pull > 6;
        if (header?.classList.contains('is-pulling') !== lifted) header?.classList.toggle('is-pulling', lifted);
      };
      const onStart = (event) => {
        if (event.target.closest('[data-hv2-search-form], input, textarea')) {
          touchState = null;
          return;
        }
        if (event.touches.length !== 1 || !canStart()) {
          touchState = null;
          return;
        }
        const touch = event.touches[0];
        // 下拉只从顶部中央区域起手：左右边缘的纵向滑动交还给页面滚动。
        const viewportWidth = document.documentElement.clientWidth || window.innerWidth || 0;
        const inCenter = touch.clientX >= viewportWidth * 0.3 && touch.clientX <= viewportWidth * 0.7;
        const topLimit = (header?.getBoundingClientRect().bottom || 0) + 12;
        if (!state.drawerOpen && (!inCenter || touch.clientY > topLimit)) {
          touchState = null;
          return;
        }
        touchState = { x: touch.clientX, y: touch.clientY, pulling: false, dy: 0, pull: 0 };
      };
      const onMove = (event) => {
        if (!touchState || event.touches.length !== 1) return;
        const touch = event.touches[0];
        const dy = touch.clientY - touchState.y;
        const dx = touch.clientX - touchState.x;
        touchState.dy = dy;
        if (state.drawerOpen) {
          if (dy < -12 && Math.abs(dy) > Math.abs(dx) * 1.15) {
            setDrawer(false);
            touchState = null;
          }
          return;
        }
        if (body.scrollTop > 2) return;
        if (!touchState.pulling && dy > 8 && dy > Math.abs(dx) * 1.2) {
          touchState.pulling = true;
          document.body.classList.add('hv2-pulling');
        }
        if (!touchState.pulling) return;
        event.preventDefault();
        touchState.pull = Math.min(260, Math.max(0, dy));
        if (!pullFrame) pullFrame = requestAnimationFrame(applyPull);
      };
      const onEnd = () => {
        if (!touchState) return;
        const wasPulling = touchState.pulling;
        const pull = touchState.pull || 0;
        if (pullFrame) {
          cancelAnimationFrame(pullFrame);
          pullFrame = 0;
        }
        document.body.classList.remove('hv2-pulling');
        header?.classList.remove('is-pulling');
        if (wasPulling) setDrawer(pull >= 60);
        touchState = null;
      };
      const targets = [header, handle].filter(Boolean);
      targets.forEach((target) => {
        target.addEventListener('touchstart', onStart, { passive: true });
        target.addEventListener('touchmove', onMove, { passive: false });
        target.addEventListener('touchend', onEnd, { passive: true });
        target.addEventListener('touchcancel', onEnd, { passive: true });
      });
      root.__hv2Touch = { targets, onStart, onMove, onEnd };
    }

    function unbindTouch() {
      const handlers = root.__hv2Touch;
      if (!handlers) return;
      if (pullFrame) {
        cancelAnimationFrame(pullFrame);
        pullFrame = 0;
      }
      handlers.targets.forEach((target) => {
        target.removeEventListener('touchstart', handlers.onStart);
        target.removeEventListener('touchmove', handlers.onMove);
        target.removeEventListener('touchend', handlers.onEnd);
        target.removeEventListener('touchcancel', handlers.onEnd);
      });
      delete root.__hv2Touch;
    }

    function onScroll() {
      const top = body?.scrollTop || 0;
      header?.classList.toggle('is-scrolled', top > 8);
      if (state.drawerOpen && top > 12) setDrawer(false);
    }

    function refreshUnreadDot() {
      if (!unreadDot) return;
      // 只拿本机已读水位和首页最近一次拿到的回应时间比较：
      // 从消息页返回时不必重新请求接口，红点就能立即消失。
      state.unread = Boolean(state.latestReplyAt && state.latestReplyAt > getMessagesSeen());
      unreadDot.hidden = !state.unread;
    }

    function subscribeHomeStore() {
      unsubscribeStore = subscribe((type) => {
        if (disposed) return;
        if (type === 'nutrition' || type === 'dietPreference') paintNutrition();
        if (type === 'messagesSeen') refreshUnreadDot();
      });
    }

    function bindHeader() {
      searchForm?.addEventListener('click', (event) => {
        if (event.target.closest('button')) return;
        searchInput?.focus();
      });
      searchInput?.addEventListener('input', () => {
        syncSearchClear();
        if (state.searchActive && !String(searchInput?.value || '').trim()) exitSearch();
      });
      searchInput?.addEventListener('keydown', (event) => {
        if (event.key === 'Escape') {
          event.preventDefault();
          exitSearch();
        }
      });
      searchForm?.addEventListener('submit', (event) => {
        event.preventDefault();
        const query = String(searchInput?.value || '').trim();
        if (!query) {
          exitSearch();
          searchInput?.blur();
          return;
        }
        runSearch(query);
        searchInput?.blur();
      });
      searchClear?.addEventListener('click', () => {
        if (state.searchActive) exitSearch();
        else if (searchInput) {
          searchInput.value = '';
          searchInput.blur();
        }
        syncSearchClear();
      });
      searchResults?.addEventListener('click', (event) => {
        const open = event.target.closest('[data-hv2-search-open]');
        if (open) {
          state.searchDetailId = open.dataset.hv2SearchOpen || '';
          paintSearch();
          body.scrollTop = 0;
          return;
        }
        const back = event.target.closest('[data-hv2-search-back]');
        if (back) {
          state.searchDetailId = '';
          paintSearch();
          body.scrollTop = 0;
          return;
        }
        const retry = event.target.closest('[data-hv2-search-retry]');
        if (retry) {
          void ensureSearchData(true);
          return;
        }
        if (!event.target.closest('[data-hv2-search-exit]')) return;
        event.preventDefault();
        exitSearch();
      });
      syncSearchClear();
      qs('[data-hv2-ai]', root)?.addEventListener('click', () => openAzaoAssistant());
      handle?.addEventListener('click', () => setDrawer(!state.drawerOpen));
      qs('[data-hv2-drawer-close]', root)?.addEventListener('click', () => setDrawer(false));
      qs('[data-hv2-wallpaper]', root)?.addEventListener('click', openWallpaper);
      qsa('[data-hv2-shortcut]', root).forEach((button) => {
        button.addEventListener('click', () => {
          const action = button.dataset.hv2Shortcut;
          setDrawer(false);
          if (action === 'album') navigate('/atlas');
          else if (action === 'recipe') navigate('/workshop?tab=recipe');
          else if (action === 'kitchen') navigate('/workshop?tab=kitchen');
          else if (action === 'compare') openCompareSheet();
        });
      });
      qsa('[data-hv2-ingredient]', root).forEach((button) => {
        button.addEventListener('click', () => {
          const name = button.dataset.hv2Ingredient;
          navigate(`/workshop?tab=kitchen&ingredients=${encodeURIComponent(name)}`);
        });
      });
    }

    // 首屏先画本地数据：营养卡、记录卡、百宝箱立即可用，不整页盖骨架屏。
    paintNutrition();
    bannerHost.innerHTML = bannerHtml(null, term).toString();
    applyAiReady();
    updateJourney();
    bindHeader();
    bindTouch();
    addBackInterceptor(searchBackInterceptor);
    body.addEventListener('scroll', onScroll, { passive: true });
    focusSearchFromUrl();

    subscribeHomeStore();

    // 网络数据并行拉取；哪一块回来就先画哪一块。
    const [dishesRes, postsRes, hotPostsRes, catalogRes, authRes, healthRes, mineRes] = await Promise.allSettled([
      api.dishes({ limit: 24 }),
      api.posts.list({ page: 1, pageSize: 5, sort: 'latest' }),
      api.posts.list({ page: 1, pageSize: 40, sort: 'hot' }),
      api.map.catalog(),
      api.auth.me(),
      api.health(),
      currentUser() ? api.posts.list({ authorId: currentUser().id, pageSize: 20, sort: 'latest' }) : Promise.resolve(null)
    ]);
    if (disposed) return;

    if (authRes.status === 'fulfilled') {
      state.auth = authRes.value || state.auth;
      state.aiReady = aiReadyOf(state.auth);
      applyAiReady();
    } else {
      const ready = aiReadyOf(getAuth());
      state.aiReady = ready;
      applyAiReady();
    }

    state.dishes = dishesRes.status === 'fulfilled' ? dishesRes.value?.items || [] : [];
    paintRecommendation();
    paintInspiration(pickInspiration(state.dishes));

    if (catalogRes.status === 'fulfilled') {
      state.catalog = catalogRes.value;
      paintMap();
    } else {
      state.catalog = null;
      paintMap();
    }

    if (postsRes.status === 'fulfilled') {
      state.posts = postsRes.value?.items || [];
      state.postHasMore = Boolean(postsRes.value?.hasMore);
      paintFeed();
      setupFeedObserver();
      const end = qs('[data-hv2-feed-end]', root);
      if (end) end.hidden = state.postHasMore;
    } else {
      feedHost.innerHTML = emptyState({
        iconName: 'alert',
        title: '社区暂时没有连上',
        text: postsRes.reason?.message || '检查网络后再试一次。',
        action: html`<button class="btn btn--ghost btn--sm" type="button" data-hv2-feed-retry>${icon('refresh')} 重试</button>`
      }).toString();
      qs('[data-hv2-feed-retry]', feedHost)?.addEventListener('click', () => loadPosts(1));
    }

    const hotPool = hotPostsRes.status === 'fulfilled' ? hotPostsRes.value?.items || [] : [];
    const rankingPosts = hotPool.length ? hotPool : state.posts;
    state.hotPosts = rankingPosts.slice(0, 3);
    paintHotPosts();
    void loadHotDishes(rankingPosts).catch(() => {
      if (!disposed) paintHotDishes();
    });
    restoreHomeScroll();

    if (mineRes.status === 'fulfilled' && mineRes.value?.items?.length) {
      const mine = currentUser();
      const latest = mineRes.value.items
        .flatMap((post) =>
          (Array.isArray(post.comments) ? post.comments : [])
            .filter((comment) => comment?.author?.id !== mine?.id)
            .map((comment) => Number(comment.createdAt) || 0)
        )
        .reduce((max, value) => Math.max(max, value), 0);
      state.latestReplyAt = latest;
      refreshUnreadDot();
    }

    if (healthRes.status === 'fulfilled' && healthRes.value?.community) {
      // 社区总量只在页脚/辅助文案用到时不额外造数据；这里保留真实响应供后续使用。
    }

    feedHost.addEventListener('click', (event) => {
      const button = event.target.closest('[data-hv2-like]');
      if (!button) return;
      event.preventDefault();
      event.stopPropagation();
      likePost(button);
    });

    function cleanup() {
      if (disposed) return;
      disposed = true;
      deactivated = true;
      setDrawer(false, { animate: false });
      unbindTouch();
      body.removeEventListener('scroll', onScroll);
      if (recTimer) window.clearTimeout(recTimer);
      recTimer = 0;
      feedObserver?.disconnect();
      feedObserver = null;
      unsubscribeStore();
      unsubscribeStore = () => {};
      removeBackInterceptor(searchBackInterceptor);
      document.body.classList.remove('hv2-home-active');
      document.body.classList.remove('hv2-search-mode');
      document.body.classList.remove('hv2-drawer-open');
      document.body.classList.remove('hv2-pulling');
      document.body.classList.remove('hv2-wallpaper-open');
      document.querySelector('.hv2-wallpaper')?.remove();
      delete root.__hv2Dispose;
    }
    root.__hv2Dispose = cleanup;

    return {
      onShow() {
        if (!root.isConnected) return;
        if (deactivated) {
          // 路由缓存会复用同一份 DOM：离页时摘掉的全局监听要在这里接回来。
          deactivated = false;
          disposed = false;
          state.disposed = false;
          document.body.classList.add('hv2-home-active');
          bindTouch();
          addBackInterceptor(searchBackInterceptor);
          body.addEventListener('scroll', onScroll, { passive: true });
          subscribeHomeStore();
          if (state.postHasMore) setupFeedObserver();
          if (state.searchActive) {
            document.body.classList.add('hv2-search-mode');
            body.classList.add('is-searching');
            if (!state.searchAtlasLoaded) void ensureSearchData();
          }
          onScroll();
        }
        // 消息页可能刚刚更新了已读水位；首页缓存 DOM 不会重新 mount，
        // 因此每次重新显示都要重新算一次红点。
        refreshUnreadDot();
        focusSearchFromUrl();
        paintNutrition();
        // 缓存 DOM 的滚动由 router 在插入后同步恢复；这里不再做延迟 scrollTo，
        // 否则会盖掉路由刚恢复的位置，造成“先闪顶部再跳回”。
      },
      onLeave() {
        saveHomeScroll();
        cleanup();
      },
      onAuth() {
        api.auth
          .me()
          .then((data) => {
            state.auth = data || null;
            state.aiReady = aiReadyOf(state.auth);
            applyAiReady();
          })
          .catch(() => {});
      }
    };
  }
};