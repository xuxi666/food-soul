/**
 * 食有灵 · AI 助手
 * APP 端底部 C 位、常驻导航栏上方的全能小厨灵主视图。
 *
 * 设计约束：
 * - 纯原生 ES Module + CSS，不引入框架。
 * - 不依赖任何外部图片；三种状态全部是内联 SVG。
 * - 复用 /api/chat 的 mascot 模式；推荐、菜谱、营养等结构化卡片复用现有接口。
 * - 原生 WebView 里 CapacitorHttp 不能暴露 ReadableStream，chatStream 会先等完整
 *   SSE 再逐段回调；本组件因此始终在发送时进入“思考”态，收到 delta 后再逐字绘制。
 */

import { Capacitor, registerPlugin } from '@capacitor/core';
import { api, chatStream } from '../lib/api.js';
import { CUISINE_BY_ID } from '../data/taxonomy.js';
import { getAuth } from '../lib/store.js';
import { image, icon, qs, qsa, toast } from '../lib/ui.js';
import {
  buildDynamicPrompts,
  DEFAULT_PROMPTS,
  MODE_PREFIX,
  orderedFeatureIds,
  recordAssistantUse
} from '../lib/assistant-usage.js';
import { imageFromRecipeData, loadRecipeImage } from '../lib/recipe-image.js';
import { toUnifiedRecipe } from './recipe-result.js';
import { enterAuxModule, leaveAuxModule } from '../lib/module-router.js';
import { navigate } from '../router.js';

const NativeSpeech = registerPlugin('NativeSpeech');
const PROMPTS = DEFAULT_PROMPTS;

const FEATURES = [
  { id: 'recommend', label: '🍲 寻味推荐', hint: '按口味、预算和心情配一桌' },
  { id: 'recipe', label: '📖 智能菜谱', hint: '查做法、食材清单和步骤' },
  { id: 'nutrition', label: '🥗 营养测算', hint: '算热量、蛋白质和营养结构' },
  { id: 'epicure', label: '🧪 风味厨房', hint: '用风味图谱设计创意搭配' },
  { id: 'atlas', label: '📚 美食图鉴', hint: '聊菜系、味型和饮食文化' }
];

const MODE_SUGGESTIONS = {
  recommend: ['把其中一道换成更清淡的', '这些菜大概要花多少钱？', '帮我生成第一道菜的菜谱'],
  recipe: ['把步骤压缩成 30 分钟版本', '这些食材哪里买更合适？', '算算这道菜的热量'],
  nutrition: ['换成少油做法再算一次', '这顿的蛋白质够不够？', '给我一份更均衡的搭配'],
  epicure: ['再大胆一点，做一道融合菜', '这个搭配适合配什么酒？', '把食材换成冰箱里现有的'],
  atlas: ['川菜和粤菜的火候差别在哪？', '给我一条按味型入门的路线', '推荐一道代表菜']
};

const DEFAULT_SUGGESTIONS = ['再推荐一道适合工作日的菜', '帮我查查这道菜的来历', '算算这顿饭的热量'];

const WELCOME_READY =
  '叮！今天想吃点什么？告诉我你的心情、口味或手头食材，我能帮你推荐美食、查菜谱、算热量营养、搭风味！';
const WELCOME_UNCONFIGURED =
  '叮！我还没接入可用的 AI 模型。接上模型后，我就能帮你推荐美食、查菜谱、算营养，也能陪你聊风味。';

const state = {
  mounted: false,
  open: false,
  status: 'idle',
  aiReady: null,
  aiSource: '',
  model: '',
  checking: false,
  checkedAt: 0,
  messages: [],
  messageSeq: 0,
  pendingMessages: new Set(),
  scrollQueued: false,
  mode: '',
  modePrefix: '',
  userText: '',
  prompts: [],
  featureOrder: [],
  promptList: null,
  listening: false,
  listeningLabel: '',
  voiceBridgeReady: false,
  voiceMode: '',
  voiceBaseText: '',
  voiceInterim: '',
  voiceFinal: '',
  recognition: null,
  lastFocus: null,
  scrollLock: '',
  viewportBaseHeight: 0,
  keyboardOpen: false,
  keyboardScrollTimer: 0,
  scrollSnapTimer: 0,
  renderQueued: false,
  layer: null,
  panel: null,
  welcome: null,
  thread: null,
  form: null,
  input: null,
  dock: null,
  menu: null,
  plusMenu: null
};

/* ------------------------------------------------------------------ *
 * 内联 SVG：小厨灵的三态
 * ------------------------------------------------------------------ */

function steamPaths(className = '') {
  return `<g class="azao-steam ${className}" fill="none" stroke="#b8a58e" stroke-width="3" stroke-linecap="round">
    <path d="M72 47c-7-9 7-13 1-24" />
    <path d="M91 42c-8-10 8-14 1-26" />
    <path d="M109 48c-6-8 7-12 1-22" />
  </g>`;
}

function steamerBase() {
  return `<g class="azao-steamer">
    <ellipse cx="90" cy="158" rx="56" ry="12" fill="#d8bd91" opacity=".35" />
    <path d="M35 141q0 18 55 18t55-18l-5-16q-50 14-100 0z" fill="#d9bc87" stroke="#8a6238" stroke-width="2.2" />
    <ellipse cx="90" cy="126" rx="52" ry="10" fill="#f1dfbc" stroke="#8a6238" stroke-width="2.2" />
    <ellipse cx="90" cy="126" rx="42" ry="6.5" fill="none" stroke="#b58b4f" stroke-width="1.2" opacity=".75" />
    <path d="M42 139q48 13 96 0" fill="none" stroke="#a47a47" stroke-width="2" />
    <path d="M55 132l-5 13M75 136l-2 12M105 136l2 12M125 132l5 13" stroke="#a47a47" stroke-width="1.8" opacity=".7" />
  </g>`;
}

function bunBody() {
  return `<g class="azao-body-breathe">
    <path d="M54 86q0-34 36-34t36 34l-2 42q0 12-34 13t-34-13z" fill="#fffaf0" stroke="#7d4f31" stroke-width="2.6" />
    <g fill="none" stroke="#dcc6a7" stroke-width="1.8" stroke-linecap="round" opacity=".9">
      <path d="M90 59q-3 18-2 35" />
      <path d="M90 59q-11 14-13 33" />
      <path d="M90 59q11 14 13 33" />
      <path d="M90 59q-18 9-24 25" />
      <path d="M90 59q18 9 24 25" />
      <path d="M70 69q8 2 12 10M110 69q-8 2-12 10" opacity=".7" />
    </g>
    <path d="M86 56q1-7 7-6q5 1 3 7q-2 5-8 4" fill="#fffdf7" stroke="#c9ad8c" stroke-width="1.6" stroke-linecap="round" />
    <ellipse cx="90" cy="119" rx="31" ry="20" fill="#fffdf7" opacity=".52" />
    <circle cx="65" cy="103" r="6" fill="#f4b8aa" opacity=".52" />
    <circle cx="115" cy="103" r="6" fill="#f4b8aa" opacity=".52" />
    <circle cx="74" cy="74" r="1.2" fill="#e6d5bb" />
    <circle cx="105" cy="69" r="1" fill="#e6d5bb" />
    <circle cx="82" cy="66" r=".9" fill="#e6d5bb" />
  </g>`;
}

function happyFace() {
  return `<g class="azao-face">
    <circle cx="90" cy="78" r="11.5" fill="#b94132" stroke="#8e2f24" stroke-width="1.6" />
    <text x="90" y="83" text-anchor="middle" font-family="Songti SC, Noto Serif SC, serif" font-size="13" font-weight="700" fill="#fff4dc">灶</text>
    <path d="M74 96q5-5 10 0M96 96q5-5 10 0" fill="none" stroke="#4b3527" stroke-width="2.6" stroke-linecap="round" />
    <path d="M82 107q4 6 8 0q4 6 8 0" fill="none" stroke="#7d4f31" stroke-width="2.3" stroke-linecap="round" />
  </g>`;
}

function focusedFace() {
  return `<g class="azao-face">
    <circle cx="90" cy="79" r="11" fill="#b94132" stroke="#8e2f24" stroke-width="1.6" />
    <text x="90" y="84" text-anchor="middle" font-family="Songti SC, Noto Serif SC, serif" font-size="12.5" font-weight="700" fill="#fff4dc">灶</text>
    <path d="M73 94l10-3M97 91l10 3" fill="none" stroke="#4b3527" stroke-width="2.4" stroke-linecap="round" />
    <circle cx="78" cy="99" r="2.1" fill="#4b3527" />
    <circle cx="102" cy="99" r="2.1" fill="#4b3527" />
    <ellipse cx="90" cy="109" rx="4.4" ry="5.4" fill="#7d4f31" />
    <path d="M82 116q8-4 16 0" fill="none" stroke="#7d4f31" stroke-width="1.7" stroke-linecap="round" />
  </g>`;
}

function sadFace() {
  return `<g class="azao-face">
    <circle cx="90" cy="78" r="11.5" fill="#b94132" stroke="#8e2f24" stroke-width="1.6" />
    <text x="90" y="83" text-anchor="middle" font-family="Songti SC, Noto Serif SC, serif" font-size="13" font-weight="700" fill="#fff4dc">灶</text>
    <path d="M72 97q6 3 12 0M96 97q6-3 12 0" fill="none" stroke="#4b3527" stroke-width="2.2" stroke-linecap="round" />
    <circle cx="78" cy="99" r="2" fill="#4b3527" />
    <circle cx="102" cy="99" r="2" fill="#4b3527" />
    <path d="M78 103q-3 9 1 13q4-3 2-13" fill="#9bc7dd" opacity=".9" />
    <path d="M83 112q7-6 14 0" fill="none" stroke="#7d4f31" stroke-width="2.2" stroke-linecap="round" />
  </g>`;
}

function bib() {
  return `<g class="azao-bib">
    <path d="M64 116q26-9 52 0l-5 21q-21 10-42 0z" fill="#b94132" stroke="#8e2f24" stroke-width="2" />
    <path d="M72 124q5-5 9 0t9 0M92 132q5-5 9 0t9 0" fill="none" stroke="#f3d7b2" stroke-width="1.8" stroke-linecap="round" opacity=".9" />
    <circle cx="88" cy="120" r="2.2" fill="#f3d7b2" opacity=".85" />
  </g>`;
}

function spoon() {
  return `<g class="azao-spoon" transform="rotate(-18 134 128)">
    <path d="M128 138l14-22" fill="none" stroke="#5e879c" stroke-width="4.5" stroke-linecap="round" />
    <ellipse cx="146" cy="109" rx="10" ry="13" fill="#f8fcfc" stroke="#5e879c" stroke-width="2.2" />
    <path d="M141 109q5-4 10 0q-5 4-10 0Z" fill="#8db2c3" opacity=".85" />
    <path d="M143 103q3-2 5 1" fill="none" stroke="#5e879c" stroke-width="1.2" stroke-linecap="round" />
  </g>`;
}

function handsHoldingSpoon() {
  return `<g class="azao-hands">
    <path d="M57 120q-10 4-7 16" fill="none" stroke="#7d4f31" stroke-width="2.3" stroke-linecap="round" />
    <circle cx="50" cy="137" r="5.5" fill="#fffaf0" stroke="#7d4f31" stroke-width="2" />
    <path d="M123 119q11 5 7 17" fill="none" stroke="#7d4f31" stroke-width="2.3" stroke-linecap="round" />
    <circle cx="130" cy="137" r="5.5" fill="#fffaf0" stroke="#7d4f31" stroke-width="2" />
  </g>`;
}

function chefHat() {
  return `<g class="azao-chef-hat">
    <path d="M61 58q-8-14 7-18q2-15 18-13q10-13 25-1q18 0 16 16q13 7 4 20z" fill="#fffdf8" stroke="#7d4f31" stroke-width="2.3" />
    <path d="M65 57h56v12q-28 6-56 0z" fill="#f4e8d4" stroke="#7d4f31" stroke-width="2.1" />
    <path d="M77 42q7-5 12 0M96 36q7-4 11 2M106 51q6-1 8 4" fill="none" stroke="#d9c4a5" stroke-width="1.7" stroke-linecap="round" />
  </g>`;
}

function scroll() {
  return `<g class="azao-scroll">
    <rect x="59" y="111" width="62" height="27" rx="4" fill="#f0dfb8" stroke="#8a6238" stroke-width="2" />
    <rect x="54" y="108" width="9" height="33" rx="4" fill="#c89d5e" stroke="#7d4f31" stroke-width="1.8" />
    <rect x="117" y="108" width="9" height="33" rx="4" fill="#c89d5e" stroke="#7d4f31" stroke-width="1.8" />
    <path d="M70 118h40M70 125h32M70 132h36" stroke="#9f7c4b" stroke-width="1.4" stroke-linecap="round" opacity=".8" />
    <circle cx="61" cy="124" r="5" fill="#fffaf0" stroke="#7d4f31" stroke-width="1.8" />
    <circle cx="121" cy="124" r="5" fill="#fffaf0" stroke="#7d4f31" stroke-width="1.8" />
  </g>`;
}

function flame() {
  return `<g class="azao-flame">
    <path d="M138 91c11-10 16 3 10 11c11-3 17 10 6 20c-8 8-20 2-19-9c-9 4-11-8-3-14z" fill="#df6a3d" stroke="#a9432a" stroke-width="1.6" />
    <path d="M142 104c5-5 8 1 5 6c5-1 7 5 2 9c-4 3-9 0-8-5c-4 1-5-4-1-7z" fill="#f4b24c" />
    <path d="M145 119c2-2 4 0 3 3" fill="none" stroke="#fff0bd" stroke-width="2" stroke-linecap="round" />
  </g>`;
}

function sparkles() {
  return `<g class="azao-sparkles" fill="#d6a451">
    <path d="M128 73l2.2 5.4L136 81l-5.8 2.2L128 89l-2.2-5.8L120 81l5.8-2.6z" />
    <path d="M150 86l1.3 3.2l3.2 1.3l-3.2 1.3L150 95l-1.3-3.2l-3.2-1.3l3.2-1.3z" opacity=".8" />
  </g>`;
}

function emptyBowl() {
  return `<g class="azao-bowl">
    <path d="M59 126q31 17 62 0l-6 20q-25 12-50 0z" fill="#eaf4f7" stroke="#5e879c" stroke-width="2.2" />
    <ellipse cx="90" cy="126" rx="31" ry="8" fill="#d7eaf1" stroke="#5e879c" stroke-width="2" />
    <path d="M68 131q10 5 20 0M96 135q9 4 18 0" fill="none" stroke="#7fa8bb" stroke-width="1.6" stroke-linecap="round" opacity=".8" />
    <circle cx="61" cy="126" r="5" fill="#fffaf0" stroke="#7d4f31" stroke-width="1.8" />
    <circle cx="119" cy="126" r="5" fill="#fffaf0" stroke="#7d4f31" stroke-width="1.8" />
  </g>`;
}

function coldSmoke() {
  return `<g class="azao-cold" fill="none" stroke="#a9d1df" stroke-width="3" stroke-linecap="round">
    <path d="M73 120c-6-8 7-11 1-20" />
    <path d="M92 116c-7-8 7-12 1-21" />
    <path d="M109 120c-5-6 6-10 1-18" />
  </g>`;
}

function questionMarks() {
  return `<g class="azao-question" fill="#5e879c" font-family="Songti SC, Noto Serif SC, serif" font-size="20" font-weight="700">
    <text x="137" y="75">?</text>
    <text x="148" y="94" font-size="14" opacity=".7">?</text>
  </g>`;
}

export function azaoAvatarSVG(status = 'idle') {
  const mode = status === 'thinking' ? 'thinking' : status === 'unconfigured' ? 'unconfigured' : 'idle';
  const face = mode === 'thinking' ? focusedFace() : mode === 'unconfigured' ? sadFace() : happyFace();
  const top = mode === 'thinking' ? chefHat() : mode === 'unconfigured' ? '' : steamPaths();
  const extra =
    mode === 'thinking'
      ? `${flame()}${sparkles()}${scroll()}`
      : mode === 'unconfigured'
        ? `${coldSmoke()}${questionMarks()}${emptyBowl()}`
        : `${bib()}${spoon()}${handsHoldingSpoon()}`;
  return `<svg class="azao-svg azao-svg--${mode}" viewBox="0 0 180 180" role="img" aria-label="${mode === 'thinking' ? '小厨灵正在翻菜谱' : mode === 'unconfigured' ? '小厨灵还没有接入 AI' : '小厨灵在灶台边等你'}" xmlns="http://www.w3.org/2000/svg">
    ${steamerBase()}
    ${bunBody()}
    ${top}
    ${face}
    ${extra}
  </svg>`;
}

/* ------------------------------------------------------------------ *
 * 基础工具
 * ------------------------------------------------------------------ */

function esc(value) {
  return String(value ?? '').replace(/[&<>"']/g, (ch) => {
    const map = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
    return map[ch];
  });
}

function safeHref(value) {
  const href = String(value || '').trim();
  return /^(\/(?!\/)|https?:\/\/)/i.test(href) ? href : '#';
}

function iconSvg(name) {
  return icon(name, 'azao-icon');
}

function currentAvatarState() {
  return state.status === 'thinking' ? 'thinking' : state.status === 'unconfigured' ? 'unconfigured' : 'idle';
}

function statusLabel() {
  if (state.aiReady === false) return '未接入模型';
  if (state.streaming) return 'AI 检索中…';
  if (state.model) return `AI 已就绪 · ${state.model}`;
  return 'AI 已就绪';
}

function statusClass() {
  if (state.aiReady === false) return 'is-warn';
  if (state.streaming) return 'is-thinking';
  return 'is-ready';
}

function setStatus(next) {
  const safe = next === 'thinking' || next === 'unconfigured' ? next : 'idle';
  state.status = safe;
  if (state.layer) state.layer.dataset.azaoState = safe;
  if (state.dock) state.dock.dataset.azaoState = safe;
  updateAvatars();
  updateHeader();
}

function updateAvatars() {
  const mode = currentAvatarState();
  qsa('[data-azao-avatar]').forEach((node) => {
    // 状态栏/浮层头像只在状态真正变化时替换 SVG，避免每次状态切换都重算装饰层。
    if (node.dataset.azaoAvatarState === mode && node.querySelector('.azao-svg')) return;
    // 不能覆盖节点原有的定位类（azao-head__avatar / azao-dock__face 等），
    // 只替换 SVG 与状态标记；不同位置的尺寸由各自 class 决定。
    node.dataset.azaoAvatarState = mode;
    node.innerHTML = azaoAvatarSVG(mode);
  });
}

function updateHeader() {
  if (!state.layer) return;
  const sub = qs('[data-azao-head-sub]', state.layer);
  const dot = qs('[data-azao-head-dot]', state.layer);
  const label = statusLabel();
  if (sub) {
    sub.textContent = label;
    // 模型名可能被窄屏省略号截断；title 保留完整状态，长按/读屏仍可拿到。
    sub.title = label;
  }
  if (dot) dot.className = `azao-head__dot ${statusClass()}`;
  const welcomeText = qs('[data-azao-welcome-lead]', state.layer);
  if (welcomeText && !state.messages.length) {
    welcomeText.textContent = state.aiReady === false ? WELCOME_UNCONFIGURED : WELCOME_READY;
  }
}

function aiUsableFromAuth(payload) {
  const ai = payload?.ai || {};
  const site = payload?.siteAi || {};
  const personal = Boolean(ai.configured);
  const siteOn = Boolean(site.enabled);
  return {
    ready: personal || siteOn,
    source: personal ? 'personal' : siteOn ? 'site' : '',
    model: personal ? ai.model || '' : siteOn ? site.model || '' : ''
  };
}

async function checkAIConfig({ force = false } = {}) {
  if (state.checking) return state.aiReady;
  if (!force && state.checkedAt && Date.now() - state.checkedAt < 45_000) return state.aiReady;
  state.checking = true;
  try {
    const data = await api.auth.me();
    const info = aiUsableFromAuth(data);
    state.aiReady = info.ready;
    state.aiSource = info.source;
    state.model = info.model;
    state.checkedAt = Date.now();
    if (!state.streaming) setStatus(info.ready ? 'idle' : 'unconfigured');
    updateHeader();
    renderWelcome();
    return state.aiReady;
  } catch {
    // 网络故障不把用户误判成“没配置”。保留上一次结论，首次则保持待确认的 idle。
    if (state.aiReady === null) {
      state.aiReady = null;
      state.status = 'idle';
      updateAvatars();
      updateHeader();
    }
    return state.aiReady;
  } finally {
    state.checking = false;
  }
}

/* ------------------------------------------------------------------ *
 * 渲染
 * ------------------------------------------------------------------ */

function featureOrder() {
  const ids = orderedFeatureIds(FEATURES.map((item) => item.id));
  return ids.map((id) => FEATURES.find((item) => item.id === id)).filter(Boolean);
}

function featureMarkup() {
  return featureOrder().map(
    (item) =>
      `<button class="azao-feature" type="button" data-azao-feature="${item.id}" aria-pressed="${state.mode === item.id ? 'true' : 'false'}" title="${esc(item.hint)}"><span>${item.label}</span></button>`
  ).join('');
}

function normalizePrompt(prompt) {
  return typeof prompt === 'string' ? { text: prompt, mode: '' } : prompt || { text: '', mode: '' };
}

function promptMarkup() {
  return (state.prompts.length ? state.prompts : PROMPTS).map(
    (item, index) => {
      const prompt = normalizePrompt(item);
      return `<button class="azao-prompt" type="button" data-azao-prompt="${index}"><span class="azao-prompt__index">0${index + 1}</span><span>${esc(prompt.text)}</span><span class="azao-prompt__arrow">↗</span></button>`;
    }
  ).join('');
}

function panelMarkup() {
  return `<section class="azao-panel" role="region" aria-label="食有灵 AI 助手" aria-describedby="azao-welcome-lead" tabindex="-1">
    <header class="azao-head" data-azao-head role="banner">
      <span class="azao-status">
        <i class="azao-head__dot" data-azao-head-dot></i>
        <span data-azao-head-sub>${esc(statusLabel())}</span>
      </span>
      <span class="azao-head__spacer"></span>
      <button class="azao-head__button" type="button" data-azao-menu-open aria-label="更多操作" aria-expanded="false">${iconSvg('more')}</button>
      <div class="azao-menu" data-azao-menu hidden>
        <button type="button" data-azao-settings>${iconSvg('settings')}<span>AI 接入设置</span></button>
        <button type="button" data-azao-clear>${iconSvg('trash')}<span>清空当前会话</span></button>
        <p class="azao-menu__label">切换烹饪模式</p>
        <div class="azao-menu__modes">${FEATURES.map((item) => `<button type="button" data-azao-mode="${item.id}">${item.label.replace(/^[^\s]+\s/, '')}</button>`).join('')}</div>
      </div>
    </header>

    <div class="azao-body" data-azao-scroll>
      <section class="azao-welcome" data-azao-welcome>
        <div class="azao-welcome__hero">
          <span class="azao-welcome__avatar" data-azao-avatar>${azaoAvatarSVG(state.status)}</span>
          <div class="azao-welcome__bubble">
            <p class="azao-welcome__eyebrow">食有灵 AI 助手</p>
            <p id="azao-welcome-lead" data-azao-welcome-lead>${esc(
              state.aiReady === false ? WELCOME_UNCONFIGURED : WELCOME_READY
            )}</p>
          </div>
        </div>
        <div class="azao-welcome__prompts">
          <div class="azao-welcome__section"><span>你可以这样做：</span><em>根据最近的操作推荐</em></div>
          <div data-azao-prompt-list>${promptMarkup()}</div>
        </div>
        <div class="azao-welcome__guide" data-azao-welcome-guide ${state.aiReady === false ? '' : 'hidden'}>
          <p>接入一个 OpenAI 兼容模型后，我才能真正开火。你可以用站点内置模型，也可以配置自己的模型。</p>
          <button class="azao-cta" type="button" data-azao-settings>${iconSvg('settings')} 去接入 AI</button>
        </div>
      </section>

      <section class="azao-thread ai-messages-list" data-azao-thread aria-live="polite" aria-relevant="additions text"></section>
    </div>

    <div class="azao-compose">
      <div class="azao-features" data-azao-features aria-label="能力快捷入口">${featureMarkup()}</div>
      <div class="azao-listening" data-azao-listening hidden role="status" aria-live="polite">
        <span class="azao-listening__wave" aria-hidden="true"><i></i><i></i><i></i><i></i></span>
        <span class="azao-listening__text" data-azao-listening-text>正在聆听，请说中文…</span>
      </div>
      <form class="azao-inputbar" data-azao-form>
        <button class="azao-inputbar__button azao-inputbar__voice" type="button" data-azao-voice aria-label="语音输入">
          <span class="azao-mic" aria-hidden="true"><i></i></span>
        </button>
        <textarea class="azao-inputbar__textarea" data-azao-input rows="1" maxlength="1200" placeholder="问问吃什么、查菜谱或算营养..." aria-label="给食有灵 AI 助手发消息"></textarea>
        <button class="azao-inputbar__button" type="button" data-azao-plus-open aria-label="更多输入方式" aria-expanded="false">${iconSvg('plus')}</button>
        <button class="azao-inputbar__submit" type="submit" data-azao-send aria-label="发送">${iconSvg('send')}</button>
        <button class="azao-inputbar__submit azao-inputbar__stop" type="button" data-azao-stop hidden aria-label="停止生成"><span class="azao-stop-square"></span></button>
        <div class="azao-plus-menu" data-azao-plus-menu hidden>
          <button type="button" data-azao-settings>${iconSvg('settings')}<span>去 AI 设置</span></button>
          <button type="button" data-azao-clear>${iconSvg('refresh')}<span>开启新对话</span></button>
        </div>
      </form>
      <p class="azao-disclaimer">内容由AI生成，仅供参考</p>
    </div>
  </section>`;
}

function renderWelcome() {
  if (!state.welcome) return;
  const hasThread = state.messages.length > 0;
  state.welcome.classList.toggle('is-hidden', hasThread);
  const prompts = qs('[data-azao-welcome-lead]', state.welcome);
  if (prompts) prompts.textContent = state.aiReady === false ? WELCOME_UNCONFIGURED : WELCOME_READY;
  const guide = qs('[data-azao-welcome-guide]', state.welcome);
  if (guide) guide.hidden = state.aiReady !== false;
}

function formatText(text) {
  const safe = esc(text)
    .replace(/`([^`\n]+)`/g, '<code>$1</code>')
    .replace(/\*\*([^*\n]+)\*\*/g, '<strong>$1</strong>');
  const blocks = safe.split(/\n{2,}/);
  return blocks
    .map((block) => {
      const lines = block.split('\n');
      if (lines.length > 1 && lines.every((line) => /^\s*[-*·]\s+/.test(line))) {
        return `<ul>${lines.map((line) => `<li>${line.replace(/^\s*[-*·]\s+/, '')}</li>`).join('')}</ul>`;
      }
      return `<p>${lines.join('<br>')}</p>`;
    })
    .join('');
}

function richCard(card) {
  if (!card) return '';
  if (card.type === 'recommend') {
    const dishes = [card.data?.topPick, ...(card.data?.recommendations || [])].filter(Boolean).slice(0, 3);
    if (!dishes.length) return '';
    return `<div class="azao-rich azao-rich--recommend">
      <div class="azao-rich__head"><span>${iconSvg('sparkles')} 寻味结果</span><em>${dishes.length ? `${dishes.length} 道` : ''}</em></div>
      <div class="azao-rich__list">${dishes
        .map((dish) => {
          const name = esc(dish.name || '一道菜');
          const reason = esc(dish.reason || dish.description || '').slice(0, 78);
          const link = dishLink(dish);
          return `<a class="azao-dish" href="${safeHref(link)}" data-nav>
            <span class="azao-dish__main"><strong>${name}</strong><small>${reason}</small></span>
            <span class="azao-dish__go">${iconSvg('chevronRight')}</span>
          </a>`;
        })
        .join('')}</div>
      <p class="azao-rich__foot">${esc(card.data?.summary || '按你的口味和预算挑的，点开可以看菜品或继续生成菜谱。')}</p>
    </div>`;
  }
  if (card.type === 'recipe') {
    const dish = card.data?.dish || {};
    if (!dish.name) return '';
    const ingredients = (dish.ingredients || []).slice(0, 8).map((item) => esc(item?.name || item)).filter(Boolean);
    const techniques = (dish.techniques || []).slice(0, 4).map((item) => esc(item?.name || item)).filter(Boolean);
    const steps = (dish.steps || [])
      .slice(0, 8)
      .map((step) => {
        const action = esc(step?.action || step?.title || step?.description || step?.note || '');
        if (!action) return '';
        const meta = [step?.heat, step?.minutes ? `${Number(step.minutes)} 分钟` : ''].filter(Boolean).map(esc).join(' · ');
        return `<li>${action}${meta ? `<em>${meta}</em>` : ''}</li>`;
      })
      .filter(Boolean);
    return `<div class="azao-rich azao-rich--recipe">
      <div class="azao-rich__head"><span>${iconSvg('book')} 图鉴菜谱</span><em>${esc(CUISINE_BY_ID[dish.cuisine]?.name || '家常')}</em></div>
      <h4>${esc(dish.name)}</h4>
      <p>${esc(dish.oneLiner || '已从美食图鉴找到这道菜，食材和做法可以接着展开。')}</p>
      ${ingredients.length || steps.length
        ? `<details class="azao-recipe-fold">
            <summary>${steps.length ? '食材清单与做法步骤' : '食材清单与关键技法'}<span>${ingredients.length + steps.length || techniques.length} 项</span></summary>
            ${ingredients.length ? `<div class="azao-chip-row">${ingredients.map((item) => `<span class="azao-mini-chip">${item}</span>`).join('')}</div>` : ''}
            ${steps.length
              ? `<ol class="azao-recipe-steps">${steps.join('')}</ol>`
              : techniques.length
                ? `<div class="azao-chip-row azao-chip-row--muted">${techniques.map((item) => `<span class="azao-mini-chip">${item}</span>`).join('')}</div>`
                : ''}
            ${!steps.length ? '<p class="azao-rich__foot">完整步骤可以打开菜谱页查看。</p>' : ''}
          </details>`
        : techniques.length
          ? `<div class="azao-chip-row azao-chip-row--muted">${techniques.map((item) => `<span class="azao-mini-chip">${item}</span>`).join('')}</div>`
          : ''}
      <a class="azao-text-link" href="${safeHref(dish.id ? `/dishes/${encodeURIComponent(dish.id)}` : `/recipe?name=${encodeURIComponent(dish.name)}`)}" data-nav>打开完整菜品 / 菜谱 ${iconSvg('arrowUpRight')}</a>
    </div>`;
  }
  if (card.type === 'generated_recipe') {
    const recipe = card.recipe;
    if (!recipe?.dish_name) return '';
    const difficulty = recipe.difficulty === 'easy' ? '简单' : recipe.difficulty === 'hard' ? '进阶' : '中等';
    const minutes = Number(recipe.cook_time_minutes) || 0;
    const ingredientLines = (recipe.ingredients || [])
      .slice(0, 12)
      .map((item) => `<li><span>${esc(item.name)}</span><b>${esc(String(item.amount ?? ''))}${esc(item.unit || '')}</b></li>`)
      .join('');
    const seasoningLines = (recipe.seasonings || [])
      .slice(0, 10)
      .map((item) => `<li><span>${esc(item.name)}</span><b>${esc(String(item.amount ?? ''))}${esc(item.unit || '')}</b></li>`)
      .join('');
    const stepLines = (recipe.steps || [])
      .slice(0, 12)
      .map((step) => {
        const meta = [step.heat_level === 'high' ? '大火' : step.heat_level === 'low' ? '小火' : step.heat_level === 'medium' ? '中火' : '', step.duration_minutes ? `${step.duration_minutes} 分钟` : '']
          .filter(Boolean)
          .join(' · ');
        return `<li><span class="azao-generated__step-no">${esc(String(step.step || ''))}</span><div><strong>${esc(step.title || '')}</strong>${step.description ? `<p>${esc(step.description)}</p>` : ''}${meta ? `<em>${esc(meta)}</em>` : ''}</div></li>`;
      })
      .join('');
    const hero = card.imageUrl
      ? `<div class="azao-generated__hero">${String(image(card.imageUrl, recipe.dish_name, { className: 'azao-generated__image', eager: true }))}</div>`
      : '';
    return `<div class="azao-rich azao-rich--generated">
      <div class="azao-rich__head"><span>${iconSvg('book')} 智能菜谱</span><em>${minutes ? `${minutes} 分钟` : 'AI 原创'}</em></div>
      ${hero}
      <h4>${esc(recipe.dish_name)}</h4>
      ${recipe.intro ? `<p>${esc(recipe.intro)}</p>` : ''}
      <div class="azao-generated__meta"><span>${esc(difficulty)}</span><span>${recipe.servings || 2} 人份</span><span>${recipe.taste_profile?.length ? esc(recipe.taste_profile.slice(0, 3).join(' · ')) : '家常味'}</span></div>
      ${ingredientLines || seasoningLines ? `<details class="azao-generated__fold" open><summary>食材与调味料</summary><div class="azao-generated__columns">${ingredientLines ? `<div><h5>食材</h5><ul>${ingredientLines}</ul></div>` : ''}${seasoningLines ? `<div><h5>调味料</h5><ul>${seasoningLines}</ul></div>` : ''}</div></details>` : ''}
      ${stepLines ? `<details class="azao-generated__fold" open><summary>做法步骤<span>${recipe.steps.length} 步</span></summary><ol class="azao-generated__steps">${stepLines}</ol></details>` : ''}
      <a class="azao-text-link" href="/recipe?name=${encodeURIComponent(recipe.dish_name)}" data-nav>打开菜谱页继续调整 ${iconSvg('arrowUpRight')}</a>
    </div>`;
  }
  if (card.type === 'nutrition') {
    const nutrition = card.data?.nutrition || card.data;
    if (!nutrition?.total) return '';
    const total = nutrition.total;
    const metrics = [
      ['热量', total.energyKcal, 'kcal'],
      ['蛋白质', total.proteinG, 'g'],
      ['脂肪', total.fatG, 'g'],
      ['碳水', total.carbsG, 'g']
    ];
    const numberOrNull = (value) => {
      if (value === null || value === undefined || value === '') return null;
      const n = Number(value);
      return Number.isFinite(n) ? n : null;
    };
    return `<div class="azao-rich azao-rich--nutrition">
      <div class="azao-rich__head"><span>${iconSvg('leaf')} 营养测算</span><em>${esc(nutrition.dataLabel || '数据库估算')}</em></div>
      <div class="azao-nutrition-grid">${metrics
        .map(([label, value, unit]) => {
          const n = numberOrNull(value);
          return `<div><span>${label}</span><strong>${n === null ? '暂无' : n.toFixed(1)}<small>${unit}</small></strong></div>`;
        })
        .join('')}</div>
      <p class="azao-rich__foot">${esc(card.note || (nutrition.assumptions || [])[0] || '按当前食材与用量估算，仅供日常饮食参考。')}</p>
    </div>`;
  }
  if (card.type === 'epicure') {
    const pairs = (card.pairs || [])
      .slice(0, 4)
      .map(
        (pair) => `<div class="azao-pair">
          <span>${esc(pair.a)} × ${esc(pair.b)}</span>
          <strong>${Number.isFinite(Number(pair.score)) ? Number(pair.score).toFixed(2) : '—'}</strong>
          <em>${esc(pairLabel(pair.label))}</em>
        </div>`
      )
      .join('');
    return `<div class="azao-rich azao-rich--epicure">
      <div class="azao-rich__head"><span>${iconSvg('flame')} 风味厨房</span><em>${pairs ? 'Epicure 搭配' : '创意搭配'}</em></div>
      <p>已把你的食材带进风味图谱：${card.ingredients.map((item) => `<span class="azao-mini-chip">${esc(item)}</span>`).join('')}</p>
      ${
        card.unavailable
          ? `<p class="azao-rich__foot">${esc(card.unavailable)} 这次不虚构搭配分数，去风味厨房再试一次。</p>`
          : pairs
            ? `<div class="azao-pairs">${pairs}</div>`
            : '<p class="azao-rich__foot">这几样食材暂时没有可用的搭配分数，先看看风味厨房里的相近食材。</p>'
      }
      ${(card.notes || []).slice(0, 2).map((note) => `<p class="azao-rich__foot">${esc(String(note).slice(0, 180))}</p>`).join('')}
      ${(card.unresolved || []).length ? `<p class="azao-rich__foot">未收录、未参与计算：${esc(card.unresolved.join('、'))}</p>` : ''}
      ${pairs ? '<p class="azao-rich__foot">分数是 Epicure 余弦相似度（0–1）；「很高」等标签是相对配料池的分位，不代表绝对口味评分。</p>' : ''}
      <a class="azao-text-link" href="/workshop?tab=kitchen" data-nav>打开风味厨房 ${iconSvg('arrowUpRight')}</a>
    </div>`;
  }
  if (card.type === 'atlas') {
    return `<div class="azao-rich azao-rich--atlas">
      <div class="azao-rich__head"><span>${iconSvg('book')} 美食图鉴</span><em>顺着味型逛</em></div>
      <div class="azao-chip-row">${(card.cuisines || [])
        .map((item) => `<a class="azao-mini-chip azao-mini-chip--link" href="${safeHref(item.href)}" data-nav>${esc(item.label)} ${iconSvg('chevronRight')}</a>`)
        .join('')}</div>
      <p class="azao-rich__foot">图鉴里还有菜系、味型和代表菜；也可以继续问我某道菜的来历。</p>
    </div>`;
  }
  return '';
}

function pairLabel(value) {
  const raw = String(value || '').toLowerCase();
  if (raw.includes('very high')) return '很高';
  if (raw.includes('high')) return '高';
  if (raw.includes('moderate')) return '中等';
  if (raw.includes('low')) return '低';
  return '搭配度';
}

function dishLink(dish) {
  if (!dish) return '#';
  if (dish.id && !String(dish.id).startsWith('ai-')) return `/dishes/${encodeURIComponent(dish.id)}`;
  return `/recipe?name=${encodeURIComponent(dish.name || '')}`;
}

function ensureMessageId(message) {
  if (!message._id) {
    state.messageSeq += 1;
    message._id = `azao-msg-${state.messageSeq}`;
  }
  return message._id;
}

/**
 * 入场动效只在 appendChild 时触发一次。动画结束后锁定 animation，
 * 避免后续原位更新时 Android WebView 重新合成整行。
 */
function markRowEntered(row) {
  const settle = (event) => {
    if (event && event.target !== row) return;
    row.classList.add('is-settled');
    row.removeEventListener('animationend', settle);
  };
  row.addEventListener('animationend', settle);
  window.setTimeout(() => {
    row.classList.add('is-settled');
    row.removeEventListener('animationend', settle);
  }, 320);
}

function createUserElement(message) {
  const row = document.createElement('div');
  row.className = 'azao-msg azao-msg--user';
  row.dataset.msgId = ensureMessageId(message);
  row.innerHTML = `<div class="azao-msg__bubble">${formatText(message.content)}</div>`;
  message._el = { row };
  return row;
}

function createAssistantElement(message) {
  const row = document.createElement('div');
  row.className = 'azao-msg azao-msg--ai ai-msg-row';
  row.dataset.msgId = ensureMessageId(message);
  row.innerHTML = `
    <span class="azao-msg__avatar azao-avatar" data-azao-msg-avatar></span>
    <div class="azao-msg__main ai-bubble-wrapper">
      <div class="azao-msg__bubble" data-azao-msg-bubble>
        <div class="azao-thinking azao-thinking-placeholder ai-thinking-placeholder" aria-label="小厨灵正在思考"><i></i><i></i><i></i><span>小厨灵在翻菜谱</span></div>
        <div class="azao-text-body ai-text-body" data-azao-text hidden></div>
        <span class="azao-cursor" data-azao-cursor hidden aria-hidden="true"></span>
        <div class="azao-msg__bubble-extras" data-azao-bubble-extras hidden></div>
      </div>
      <div class="azao-msg__extras" data-azao-msg-extras hidden></div>
      <div class="azao-followups azao-suggestions ai-followups" data-azao-followups hidden></div>
    </div>`;
  const el = {
    row,
    avatar: qs('[data-azao-msg-avatar]', row),
    bubble: qs('[data-azao-msg-bubble]', row),
    thinking: qs('.azao-thinking-placeholder', row),
    body: qs('[data-azao-text]', row),
    cursor: qs('[data-azao-cursor]', row),
    bubbleExtras: qs('[data-azao-bubble-extras]', row),
    extras: qs('[data-azao-msg-extras]', row),
    followups: qs('[data-azao-followups]', row),
    avatarState: '',
    renderedHtml: '',
    cardsRef: null,
    retryRef: false,
    followupsSig: '',
    guideRendered: false
  };
  message._el = el;
  return row;
}

/**
 * 原位更新单条 AI 气泡：思考占位、正文、追问、卡片、重试都只改各自的
 * 固定子节点，外层 .azao-msg 永不替换，历史消息也不参与重绘。
 */
function updateAssistantMessage(message) {
  if (!message || message.role !== 'assistant' || !state.messages.includes(message)) return;
  const el = message._el;
  if (!el?.row) return;

  const content = String(message.content || '');
  const hasContent = content.length > 0;
  el.thinking.hidden = !(message.streaming && !hasContent);
  el.body.hidden = !hasContent;
  if (hasContent) {
    const nextHtml = formatText(content);
    if (el.renderedHtml !== nextHtml) {
      el.body.innerHTML = nextHtml;
      el.renderedHtml = nextHtml;
    }
  } else if (el.renderedHtml) {
    el.body.innerHTML = '';
    el.renderedHtml = '';
  }
  el.cursor.hidden = !(message.streaming && hasContent);

  const nextAvatar = message.guide ? 'unconfigured' : message.avatarState || 'idle';
  if (el.avatarState !== nextAvatar) {
    el.avatarState = nextAvatar;
    el.avatar.className = `azao-msg__avatar azao-avatar azao-avatar--${nextAvatar}`;
    el.avatar.innerHTML = azaoAvatarSVG(nextAvatar);
  }

  const guide = Boolean(message.guide);
  el.bubble.classList.toggle('azao-msg__bubble--guide', guide);
  el.row.classList.toggle('is-error', Boolean(message.error) && !guide);
  if (guide) {
    if (!el.guideRendered) {
      el.bubbleExtras.innerHTML = `<button class="azao-cta" type="button" data-azao-settings>${iconSvg('settings')} 去接入 AI</button>`;
      el.bubbleExtras.hidden = false;
      el.guideRendered = true;
    }
  } else if (el.guideRendered) {
    el.bubbleExtras.innerHTML = '';
    el.bubbleExtras.hidden = true;
    el.guideRendered = false;
  }

  if (el.cardsRef !== message.cards || el.retryRef !== Boolean(message.retry)) {
    const cards = (message.cards || []).map(richCard).filter(Boolean).join('');
    const retry = message.retry
      ? `<button class="azao-retry" type="button" data-azao-retry>${iconSvg('refresh')} 再试一次</button>`
      : '';
    el.extras.innerHTML = `${cards}${retry}`;
    el.extras.hidden = !cards && !retry;
    el.cardsRef = message.cards;
    el.retryRef = Boolean(message.retry);
  }

  const isLast = state.messages[state.messages.length - 1] === message;
  const canShowFollowups =
    !state.streaming && isLast && !guide && (message.suggestions || []).length > 0;
  const suggestions = canShowFollowups ? (message.suggestions || []).slice(0, 3) : [];
  const followupsSig = suggestions.join('\u0001');
  if (el.followupsSig !== followupsSig) {
    el.followups.innerHTML = suggestions
      .map((item) => `<button type="button" data-azao-suggestion="${esc(item)}">${esc(item)}</button>`)
      .join('');
    el.followupsSig = followupsSig;
  }
  el.followups.hidden = suggestions.length === 0;
}

function scrollThreadToEnd() {
  if (!state.messages.length || state.scrollQueued) return;
  state.scrollQueued = true;
  requestAnimationFrame(() => {
    state.scrollQueued = false;
    if (!state.messages.length) return;
    const scroller = state.layer?.querySelector('[data-azao-scroll]');
    if (scroller) scroller.scrollTop = scroller.scrollHeight;
  });
}

function appendMessage(message) {
  if (!state.thread || !message) return null;
  if (message._el?.row?.isConnected) return message._el;
  const row = message.role === 'user' ? createUserElement(message) : createAssistantElement(message);
  state.thread.appendChild(row);
  markRowEntered(row);
  if (message.role === 'assistant') updateAssistantMessage(message);
  renderWelcome();
  scrollThreadToEnd();
  return message._el;
}

function scheduleMessageSync(message) {
  if (!message) return;
  state.pendingMessages.add(message);
  if (state.renderQueued) return;
  state.renderQueued = true;
  requestAnimationFrame(() => {
    state.renderQueued = false;
    const pending = state.pendingMessages;
    state.pendingMessages = new Set();
    pending.forEach((item) => updateAssistantMessage(item));
    scrollThreadToEnd();
  });
}

/**
 * 只补齐缺失的气泡并原位刷新已存在的 AI 气泡；绝不重写 state.thread。
 * 打开浮层、恢复对话、状态校验都走这里。
 */
function syncThread() {
  if (!state.thread) return;
  state.messages.forEach((message) => {
    if (!message._el?.row?.isConnected) {
      appendMessage(message);
      return;
    }
    if (message.role === 'assistant') updateAssistantMessage(message);
  });
  renderWelcome();
  if (state.messages.length) scrollThreadToEnd();
}

function hidePreviousFollowups(current) {
  state.messages.forEach((message) => {
    if (message !== current && message._el?.followups) message._el.followups.hidden = true;
  });
}

function clearThread() {
  const oldMessages = state.messages;
  oldMessages.forEach((message) => {
    message._el = null;
  });
  state.messages = [];
  state.pendingMessages.clear();
  if (state.thread) state.thread.replaceChildren();
  renderWelcome();
}

function syncComposer() {
  if (!state.form) return;
  const send = qs('[data-azao-send]', state.form);
  const stop = qs('[data-azao-stop]', state.form);
  if (send) send.hidden = state.streaming;
  if (stop) stop.hidden = !state.streaming;
  qsa('[data-azao-feature]', state.layer).forEach((button) => {
    const active = button.dataset.azaoFeature === state.mode;
    button.classList.toggle('is-active', active);
    button.setAttribute('aria-pressed', active ? 'true' : 'false');
  });
}

function autosizeInput() {
  if (!state.input) return;
  state.input.style.height = 'auto';
  state.input.style.height = `${Math.min(state.input.scrollHeight, 116)}px`;
}

function prefixOf(mode = state.mode) {
  return MODE_PREFIX[mode] || '';
}

function parseInputBody(value) {
  const prefix = prefixOf();
  const text = String(value ?? '');
  if (!prefix) return text;
  // 用户把输入框全选删除时，正文确实应该为空，不能把旧正文又补回来。
  if (!text) return '';
  if (text.startsWith(prefix)) return text.slice(prefix.length);
  // 用户删除/改坏前缀但保留了正文时，只恢复引导，不把损坏的前缀当正文。
  if (state.userText && text.endsWith(state.userText) && !text.startsWith(prefix)) {
    return state.userText;
  }
  if (prefix.startsWith(text)) return state.userText;
  const known = Object.values(MODE_PREFIX).find((item) => text.startsWith(item));
  return known ? text.slice(known.length) : text;
}

/** 界面始终显示 modePrefix + userText；切换模式只换前缀，不碰正文。 */
function syncInputDisplay({ focus = false } = {}) {
  if (!state.input) return;
  const prefix = prefixOf();
  const value = prefix + state.userText;
  if (state.input.value !== value) {
    const caret = state.input.selectionStart ?? value.length;
    const bodyCaret = Math.max(0, caret - prefix.length);
    state.input.value = value;
    const nextCaret = prefix.length + Math.min(bodyCaret, state.userText.length);
    try {
      state.input.setSelectionRange(nextCaret, nextCaret);
    } catch {
      /* 某些 WebView 在隐藏状态下不允许设置选区 */
    }
  }
  state.modePrefix = prefix;
  state.input.placeholder = prefix ? '继续补充你的需求…' : '问问吃什么、查菜谱或算营养...';
  autosizeInput();
  if (focus) state.input.focus({ preventScroll: true });
}

function readInputBody() {
  if (!state.input) return state.userText;
  state.userText = parseInputBody(state.input.value);
  return state.userText;
}

function setUserText(value, { focus = false } = {}) {
  state.userText = String(value ?? '');
  syncInputDisplay({ focus });
}

function currentFeature(mode = state.mode) {
  return FEATURES.find((item) => item.id === mode) || null;
}

function refreshPrompts({ rotate = false } = {}) {
  state.prompts = buildDynamicPrompts({ mode: state.mode, rotate });
  if (state.promptList) state.promptList.innerHTML = promptMarkup();
}

function renderFeatureOrder() {
  const host = state.layer?.querySelector('[data-azao-features]');
  if (!host) return;
  host.innerHTML = featureMarkup();
}

/* ------------------------------------------------------------------ *
 * 意图与结构化卡片
 * ------------------------------------------------------------------ */

function detectIntent(text, forced = '') {
  if (forced) return forced;
  if (/营养|热量|卡路里|蛋白质|脂肪|碳水|成分/.test(text)) return 'nutrition';
  if (/菜谱|做法|步骤|食材清单|查询.*菜|红烧肉/.test(text)) return 'recipe';
  if (/风味|搭配|创意|图谱|鸡胸肉|番茄|食材.*设计/.test(text)) return 'epicure';
  if (/菜系|川菜|粤菜|味型|图鉴|八大菜/.test(text)) return 'atlas';
  if (/推荐|吃什么|口味|预算|心情|不知道吃/.test(text)) return 'recommend';
  return '';
}

function stripAmount(value) {
  return String(value || '')
    .replace(/^(一碗|一份|一盘|一杯|一个|一只|一条|一块|一些|半碗|半份|两个|两根|三|两)/, '')
    .replace(/^的/, '')
    .trim();
}

function extractDishName(text) {
  let value = String(text || '')
    .replace(/[。！？?；;].*$/, '')
    .replace(/^.*?(?:查询|查一下|查查|帮我|请|想做|想查|看看|算算|计算|来一道)/, '')
    .replace(/^(?:查询|查一下|查查|查|看看|了解|学做|做|来一道)/, '')
    .replace(/的?(详细)?(做法|菜谱|食材清单|热量|营养成分|营养|卡路里).*$/, '')
    .trim();
  value = value.split(/[或、，,]|加|和/).map(stripAmount).filter(Boolean)[0] || value;
  return value.slice(0, 24).trim();
}

const INGREDIENT_ALIASES = {
  鸡胸肉: '鸡肉',
  鸡胸: '鸡肉',
  西红柿: '番茄',
  土豆: '马铃薯',
  青椒: '甜椒'
};

function extractIngredients(text) {
  const matched = String(text || '').match(/(?:手头有|冰箱里有|有|用)([^。！？?；;]+)/);
  const raw = matched ? matched[1] : text;
  const cleaned = raw
    .replace(/(?:用|按|从)?风味图谱.*$/, '')
    .replace(/(?:帮我|请|设计|创意|搭配|推荐|做成|做一道).*$/, '');
  const items = cleaned
    .split(/[、，,和加+\/]/)
    .map(stripAmount)
    .map((item) => item.replace(/^(?:用|把|拿|从)/, '').trim())
    .filter((item) => item.length >= 1 && item.length <= 12)
    .filter((item) => !/风味|图谱|搭配|帮我|设计|创意|菜谱|推荐|食材|冰箱|手头/.test(item))
    .slice(0, 5)
    .map((item) => INGREDIENT_ALIASES[item] || item);
  return items.length ? items : ['鸡肉', '番茄'];
}

/**
 * 营养接口的 dishName 模板不包含“牛肉面”这类复合菜；对首屏示例做一个
 * 明确标注的常见份量拆解，避免接口返回 0 被误当成真实计算结果。
 * 这里只在用户明确提到这些食物时使用，其他菜仍交给接口按菜名匹配。
 */
function nutritionPayload(text) {
  const items = [];
  const notes = [];
  if (/牛肉面/.test(text)) {
    items.push({ name: '面条', amount: 200, unit: 'g', role: 'main' }, { name: '牛肉', amount: 80, unit: 'g', role: 'main' });
    notes.push('一碗牛肉面按约 200g 面条、80g 牛肉估算');
  }
  if (/煎蛋|荷包蛋/.test(text)) {
    items.push({ name: '鸡蛋', amount: 50, unit: 'g', role: 'main' });
    notes.push('一个煎蛋按约 50g 估算');
  } else if (/鸡蛋|蛋花/.test(text)) {
    items.push({ name: '鸡蛋', amount: 50, unit: 'g', role: 'main' });
    notes.push('一个鸡蛋按约 50g 估算');
  }
  if (items.length) {
    return {
      payload: { ingredients: items, allowTypicalPortions: true, servings: 1 },
      note: `${notes.join('，')}；按生食材和调味料计算，未扣除烹调损失。`
    };
  }
  return {
    payload: { dishName: extractDishName(text) || text.slice(0, 40), sourceModule: 'unknown', servings: 1, allowTypicalPortions: true },
    note: ''
  };
}

function extractCuisines(text) {
  const map = [
    { id: 'chuan', label: '川菜', pattern: /川菜|四川|重庆/ },
    { id: 'yue', label: '粤菜', pattern: /粤菜|广东|广州|香港/ },
    { id: 'lu', label: '鲁菜', pattern: /鲁菜|山东/ },
    { id: 'su', label: '苏菜', pattern: /苏菜|江苏|淮扬/ },
    { id: 'zhe', label: '浙菜', pattern: /浙菜|浙江|杭州/ },
    { id: 'min', label: '闽菜', pattern: /闽菜|福建/ },
    { id: 'xiang', label: '湘菜', pattern: /湘菜|湖南/ },
    { id: 'hui', label: '徽菜', pattern: /徽菜|安徽/ }
  ];
  const hits = map.filter((item) => item.pattern.test(text)).slice(0, 4);
  const list = hits.length ? hits : [{ id: 'chuan', label: '川菜' }, { id: 'yue', label: '粤菜' }];
  return list.map((item) => ({ label: item.label, href: `/cuisines/${item.id}` }));
}

async function generateRecipeCard(text) {
  const dishName = extractDishName(text);
  if (!dishName) return null;
  const data = await api.recipe({
    dishName,
    servings: 2,
    difficulty: 'medium',
    ingredients: '',
    taste: '',
    notes: `来自 AI 助手智能菜谱：${String(text).slice(0, 400)}`
  });
  const recipe = toUnifiedRecipe(data);
  if (!recipe?.dish_name) return null;
  let imageUrl = imageFromRecipeData(data, recipe.dish_name)?.url || '';
  if (!imageUrl) {
    const imageResult = await loadRecipeImage({
      name: recipe.dish_name,
      data,
      ingredients: (recipe.ingredients || []).map((item) => item.name),
      flavor: recipe.taste_profile || [],
      description: recipe.intro || ''
    });
    imageUrl = imageResult?.url || '';
  }
  return { type: 'generated_recipe', recipe, imageUrl };
}

async function runTool(intent, text, message) {
  if (!intent) return null;
  try {
    if (intent === 'recommend') {
      const data = await api.recommendations.generate({ freeText: text });
      if (!data || (!data.topPick && !(data.recommendations || []).length)) return null;
      return { type: 'recommend', data };
    }
    if (intent === 'recipe') {
      // 优先走现有的完整菜谱生成接口；图鉴 lookup 只作为生成失败时的兜底。
      const generated = await generateRecipeCard(text);
      if (generated) return generated;
      const dishName = extractDishName(text);
      if (!dishName) return null;
      const data = await api.recipeLookup({ dishName });
      if (data?.status === 'ok' && data.dish) return { type: 'recipe', data };
      if (data?.status === 'ambiguous' && data.candidates?.length) {
        return { type: 'recommend', data: { topPick: data.candidates[0], recommendations: data.candidates.slice(1, 3), summary: '图鉴里有多道相近的菜，我先列出来，你可以点开确认。' } };
      }
      return null;
    }
    if (intent === 'nutrition') {
      const { payload, note } = nutritionPayload(text);
      const data = await api.nutrition.analyze(payload);
      const energy = data?.nutrition?.total?.energyKcal;
      if (!data?.ok || !data.nutrition || energy === null || energy === undefined) return null;
      return { type: 'nutrition', data, note };
    }
    if (intent === 'epicure') {
      const ingredients = extractIngredients(text);
      try {
        const data = await api.epicure.analyze({ mode: 'multi', ingredients });
        const pairs = (data?.results?.pairs || [])
          .filter((pair) => pair?.a && pair?.b)
          .map((pair) => ({
            a: String(pair.a).slice(0, 24),
            b: String(pair.b).slice(0, 24),
            score: pair.score,
            label: pair.label || ''
          }));
        return {
          type: 'epicure',
          ingredients,
          pairs,
          notes: (data?.notes || []).map((note) => String(note)).slice(0, 2),
          unresolved: (data?.unresolved || []).map((item) => String(item)).slice(0, 6),
          unavailable: data?.ok === false ? data?.error || 'Epicure 没有返回有效结果。' : ''
        };
      } catch (error) {
        return {
          type: 'epicure',
          ingredients,
          pairs: [],
          unavailable: error?.message ? String(error.message).slice(0, 160) : '风味分析暂时不可用。'
        };
      }
    }
    if (intent === 'atlas') {
      const dishName = extractDishName(text);
      if (dishName && dishName.length <= 16) {
        try {
          const data = await api.recipeLookup({ dishName });
          if (data?.status === 'ok' && data.dish) return { type: 'recipe', data };
        } catch {
          // 图鉴没有命中时继续给菜系入口。
        }
      }
      return { type: 'atlas', cuisines: extractCuisines(text) };
    }
  } catch {
    // 能力卡片是增强项，失败不能影响主对话的可读性。
    return null;
  }
  return null;
}

function suggestionsFor(intent, text) {
  const list = MODE_SUGGESTIONS[intent] || DEFAULT_SUGGESTIONS;
  const lower = String(text || '');
  if (/辣|川菜/.test(lower) && intent === 'recommend') {
    return ['换成不辣的版本', '给我一人食的小份量', '这些菜要准备多久？'];
  }
  return list.slice(0, 3);
}

/* ------------------------------------------------------------------ *
 * 对话
 * ------------------------------------------------------------------ */

function isNativeRuntime() {
  return Boolean(window.Capacitor?.isNativePlatform?.());
}

function stopPlayback(message) {
  if (message?._playTimer) {
    clearInterval(message._playTimer);
    message._playTimer = null;
  }
  if (message) message._queue = [];
}

/**
 * 浏览器端是真正的 SSE 逐段渲染；原生 CapacitorHttp 只能拿到完整 SSE 文本，
 * 这里在收到整段回答后按字符播放。播放的是已经收到的真实内容，不伪造网络流。
 */
function enqueuePlayback(message, delta) {
  const chars = Array.from(String(delta || ''));
  if (!chars.length) return;
  message._queue = message._queue || [];
  message._queue.push(...chars);
  if (message._playTimer) return;
  message._playTimer = setInterval(() => {
    if (!state.messages.includes(message)) {
      stopPlayback(message);
      return;
    }
    if (!message._queue?.length) {
      stopPlayback(message);
      if (message._done) message._finalize?.();
      return;
    }
    const take = Math.min(message._queue.length, Math.max(1, Math.ceil(message._queue.length / 90)));
    message.content += message._queue.splice(0, take).join('');
    scheduleMessageSync(message);
  }, 16);
}

function aiErrorMessage(error) {
  const code = error?.code || error?.data?.code || '';
  if (code === 'ai_disabled') {
    return '站点内置 AI 暂未开启，请联系管理员开启；也可以去「AI 接入设置」接入自己的模型。';
  }
  if (code === 'ai_not_configured' || code === 'auth_required') {
    return '我的灶台还没点火：当前没有可用的 AI 模型配置。去「AI 接入设置」接上模型后，我就能继续。';
  }
  if (code === 'rate_limited' || error?.status === 429) return '问得有点快，灶台需要喘口气，稍等几秒再问一次。';
  if (code === 'aborted') return '已停止这次回答。';
  if (error?.status === 401) return '登录状态已过期。重新登录或接入自己的 AI 后再试。';
  return `灶台这边出了点小状况：${String(error?.message || '请稍后再试').slice(0, 100)}`;
}

function showUnconfiguredGuide({ toastMessage = '' } = {}) {
  setStatus('unconfigured');
  state.aiReady = false;
  if (toastMessage) toast(toastMessage, 'warn', 3200);
  renderWelcome();
  syncThread();
}

async function send(text, forcedMode = '') {
  const mode = forcedMode || state.mode;
  const prefix = MODE_PREFIX[mode] || '';
  let content = String(text || '').trim();
  if (prefix && content.startsWith(prefix)) content = content.slice(prefix.length).trim();
  if (!content || state.streaming) return;
  if (state.aiReady === false) {
    showUnconfiguredGuide({ toastMessage: '我还没接入 AI，先去接上模型。' });
    return;
  }
  if (state.listening) stopVoice({ silent: true });
  state.mode = mode;
  recordAssistantUse(mode, content);
  const intent = detectIntent(content, state.mode);
  const userMessage = { role: 'user', content };
  const aiMessage = {
    role: 'assistant',
    content: '',
    streaming: true,
    cards: [],
    suggestions: [],
    avatarState: 'thinking'
  };
  state.messages.push(userMessage, aiMessage);
  const draftText = content;
  const draftMode = mode;
  state.userText = '';
  syncInputDisplay();
  closeMenus();
  state.streaming = true;
  setStatus('thinking');
  syncComposer();
  // 历史行保持原节点，只在末尾追加本轮用户行与固定三段式 AI 外壳。
  hidePreviousFollowups(aiMessage);
  appendMessage(userMessage);
  appendMessage(aiMessage);

  // 能力卡片与对话并行：卡片慢一点出现，不阻塞文字流。
  runTool(intent, content, aiMessage).then((card) => {
    if (!card || !state.messages.includes(aiMessage) || aiMessage.error || aiMessage.guide) return;
    aiMessage.cards = [card];
    scheduleMessageSync(aiMessage);
  });

  const controller = new AbortController();
  state.controller = controller;
  let failed = false;
  const contextMessages = state.messages
    .filter((message) => !message.guide && message.content)
    .slice(-12)
    .map((message) => ({ role: message.role, content: message.content }));

  const finish = () => {
    if (failed) return;
    aiMessage.streaming = false;
    aiMessage.avatarState = 'idle';
    aiMessage.suggestions = suggestionsFor(intent, content);
    state.streaming = false;
    state.controller = null;
    setStatus(state.aiReady === false ? 'unconfigured' : 'idle');
    syncComposer();
    // 流式结束只收起光标、更新头像、填充追问区，正文节点保持原样。
    updateAssistantMessage(aiMessage);
  };
  aiMessage._finalize = () => {
    aiMessage._done = false;
    finish();
  };

  const handleError = (error) => {
    if (failed) return;
    // 用户点“停止”触发 AbortError：保留已生成的内容，不要误判成 AI 故障。
    if (controller.signal.aborted || error?.name === 'AbortError') return;
    failed = true;
    stopPlayback(aiMessage);
    // 发送失败时如果输入框还空着，把刚才的正文放回去；用户已经重新输入则不覆盖。
    if (draftText && !readInputBody().trim()) {
      if (!state.mode) state.mode = draftMode;
      setUserText(draftText);
    }
    const code = error?.code || error?.data?.code || '';
    aiMessage.streaming = false;
    aiMessage.avatarState = 'unconfigured';
    aiMessage.error = true;
    if (code === 'ai_not_configured' || code === 'ai_disabled' || code === 'auth_required' || error?.status === 401) {
      aiMessage.guide = true;
      aiMessage.content = aiErrorMessage(error);
      showUnconfiguredGuide();
    } else {
      aiMessage.content = aiMessage.content || aiErrorMessage(error);
      aiMessage.retry = true;
      aiMessage.suggestions = ['先聊聊今天想吃什么'];
      state.aiReady = true;
      setStatus('idle');
    }
    state.streaming = false;
    state.controller = null;
    syncComposer();
    updateAssistantMessage(aiMessage);
  };

  try {
    await chatStream(
      { mode: 'mascot', messages: contextMessages },
      {
        signal: controller.signal,
        onMeta(meta) {
          if (meta?.aiConfigured === false) {
            handleError({ code: 'ai_not_configured', message: meta.aiMessage || '当前没有可用的模型配置' });
            return;
          }
          if (meta?.model) {
            state.model = String(meta.model || '');
            updateHeader();
          }
        },
        onDelta(delta) {
          if (!delta || failed) return;
          if (isNativeRuntime()) enqueuePlayback(aiMessage, delta);
          else aiMessage.content += delta;
          scheduleMessageSync(aiMessage);
        },
        onDone() {
          if (failed) return;
          if (isNativeRuntime() && aiMessage._playTimer) {
            aiMessage._done = true;
            aiMessage.suggestions = suggestionsFor(intent, content);
            return;
          }
          finish();
        },
        onError(error) {
          handleError(error);
        }
      }
    );
  } catch (error) {
    if (!failed) handleError(error);
  } finally {
    if (state.controller === controller) state.controller = null;
    if (state.streaming && !aiMessage._playTimer) {
      // 正常路径由 onDone 收尾；这里兜底防止网络异常后按钮卡在“停止”。
      // 原生端收到完整 SSE 后仍可能在逐字播放，此时不能提前收尾。
      state.streaming = false;
      aiMessage.streaming = false;
      syncComposer();
      setStatus(state.aiReady === false ? 'unconfigured' : 'idle');
      updateAssistantMessage(aiMessage);
    }
  }
}

function stopStreaming() {
  if (!state.streaming) return;
  state.controller?.abort();
  state.streaming = false;
  state.controller = null;
  const last = [...state.messages].reverse().find((message) => message.role === 'assistant' && message.streaming);
  if (last) {
    stopPlayback(last);
    last._done = false;
    last.streaming = false;
    last.avatarState = 'idle';
    if (!last.content) last.content = '已停止这次回答。';
  }
  setStatus(state.aiReady === false ? 'unconfigured' : 'idle');
  syncComposer();
  if (last) updateAssistantMessage(last);
}

function retryLast() {
  const lastUser = [...state.messages].reverse().find((message) => message.role === 'user');
  if (lastUser) send(lastUser.content, state.mode);
}

function clearConversation() {
  if (state.streaming) {
    state.controller?.abort();
    state.streaming = false;
    state.controller = null;
  }
  state.messages.forEach(stopPlayback);
  // 只有用户主动“清空会话”才允许移除列表节点；任何流式状态切换都不走这里。
  clearThread();
  state.mode = '';
  state.modePrefix = '';
  state.userText = '';
  syncInputDisplay();
  closeMenus();
  setStatus(state.aiReady === false ? 'unconfigured' : 'idle');
  syncComposer();
  state.layer?.querySelector('[data-azao-scroll]')?.scrollTo({ top: 0, behavior: 'smooth' });
}

function openSettings() {
  close();
  setTimeout(() => navigate('/profile/ai'), 80);
}

/* ------------------------------------------------------------------ *
 * 语音输入
 * ------------------------------------------------------------------ */

const VOICE_HINTS = {
  recommend: '请说口味或预算，比如“想吃清淡的”',
  recipe: '请说菜名，比如“红烧肉”',
  nutrition: '请说菜名或食材，比如“番茄炒蛋”',
  epicure: '请说食材，比如“鸡胸肉和番茄”',
  atlas: '请说菜名，比如“麻婆豆腐”'
};

const VOICE_ERRORS = {
  permission_denied: '麦克风权限未开启，请在系统设置里允许「食有灵」使用麦克风，或直接打字。',
  not_available: '当前手机没有可用的系统语音识别服务，可以直接打字问我。',
  no_speech: '没有听到声音，靠近麦克风再说一次，或直接打字。',
  no_match: '没听清，再说一次，或者直接打字。',
  network: '语音识别网络异常；可以直接打字，不影响对话。',
  network_timeout: '语音识别网络超时；可以直接打字。',
  busy: '语音识别正忙，请稍等一秒再点麦克风。',
  audio: '没有收到有效声音，请检查麦克风，或直接打字。',
  service_error: '系统语音服务暂时不可用，可以直接打字。',
  timeout: '这次没有听清，已结束录音，可以再点麦克风试一次。',
  cancelled: '',
  model_failed: '离线语音模型准备失败，请检查手机存储空间后重试；也可以直接打字。',
  not_ready: '离线语音模型还没准备好，请稍等再点一次麦克风。',
  start_failed: '语音输入启动失败，可以直接打字问我。'
};

function voiceIsNative() {
  return Boolean(Capacitor?.isNativePlatform?.());
}

function setListeningState(active, label = '') {
  state.listening = active;
  state.listeningLabel = active ? label || '正在聆听，请说中文…' : '';
  if (state.layer) {
    state.layer.classList.toggle('is-listening', active);
    const panel = state.layer.querySelector('[data-azao-listening]');
    if (panel) panel.hidden = !active;
    const text = state.layer.querySelector('[data-azao-listening-text]');
    if (text) text.textContent = state.listeningLabel || '正在聆听，请说中文…';
    const voice = state.layer.querySelector('[data-azao-voice]');
    if (voice) {
      voice.classList.toggle('is-recording', active);
      voice.setAttribute('aria-pressed', active ? 'true' : 'false');
      voice.setAttribute('aria-label', active ? '结束语音输入' : '语音输入');
    }
  }
}

function voiceAppend(transcript) {
  const text = String(transcript || '').trim();
  if (!text) return;
  const base = String(state.voiceBaseText || '').trim();
  state.userText = base ? `${base}${text}` : text;
  syncInputDisplay();
}

function finishVoice({ errorCode = '' } = {}) {
  if (!state.listening) return;
  // 中文识别结果可能只有临时结果；用户主动结束时也把它留在输入框里。
  if (state.voiceInterim && !state.voiceFinal) voiceAppend(state.voiceInterim);
  setListeningState(false);
  state.voiceBaseText = '';
  state.voiceInterim = '';
  state.voiceFinal = '';
  if (errorCode) {
    const message = VOICE_ERRORS[errorCode] || '语音识别没有完成，可以直接打字继续。';
    if (message) toast(message, 'warn', 3400);
  }
}

function stopVoice({ silent = false } = {}) {
  if (state.recognition) {
    try {
      state.recognition.stop();
    } catch {
      /* noop */
    }
    state.recognition = null;
  }
  if (voiceIsNative() && state.listening) {
    NativeSpeech.stop().catch(() => {});
  }
  finishVoice();
  if (!silent && state.input?.value) autosizeInput();
}

async function ensureVoiceBridge() {
  if (state.voiceBridgeReady) return;
  state.voiceBridgeReady = true;
  try {
    await NativeSpeech.addListener('partial', ({ text }) => {
      if (!state.listening) return;
      state.voiceInterim = String(text || '').trim();
      voiceAppend(state.voiceInterim);
    });
    await NativeSpeech.addListener('result', ({ text }) => {
      if (!state.listening) return;
      state.voiceFinal = String(text || '').trim();
      if (state.voiceFinal) {
        state.voiceInterim = '';
        voiceAppend(state.voiceFinal);
        setListeningState(true, '已识别，可修改后发送');
      }
    });
    await NativeSpeech.addListener('error', ({ code }) => {
      if (!state.listening) return;
      finishVoice({ errorCode: String(code || 'recognition_failed') });
    });
    await NativeSpeech.addListener('end', () => {
      // 正常结果已经写入输入框；这里只负责收起录音态。
      if (state.listening) finishVoice();
    });
  } catch {
    state.voiceBridgeReady = false;
  }
}

async function startNativeVoice() {
  await ensureVoiceBridge();
  const availability = await NativeSpeech.available();
  if (!availability?.available) {
    toast(VOICE_ERRORS.not_available, 'warn', 3600);
    return;
  }
  const permission = await NativeSpeech.requestPermissions();
  if (!permission?.granted) {
    toast(VOICE_ERRORS.permission_denied, 'warn', 4200);
    return;
  }
  state.voiceBaseText = readInputBody();
  state.voiceInterim = '';
  state.voiceFinal = '';
  const hint = VOICE_HINTS[state.mode] || '正在聆听，请说中文…';
  setListeningState(true, availability.modelReady ? hint : '首次使用，正在准备离线中文语音模型…');
  if (!availability.modelReady) {
    await NativeSpeech.prepare();
    setListeningState(true, hint);
  }
  await NativeSpeech.start({ language: 'zh-CN' });
}

function startWebVoice() {
  const Recognition = window.SpeechRecognition || window.webkitSpeechRecognition;
  if (!Recognition) {
    toast('当前浏览器不支持语音识别，可以直接打字问我。', 'warn', 3200);
    return;
  }
  state.voiceBaseText = readInputBody();
  state.voiceInterim = '';
  state.voiceFinal = '';
  try {
    const recognition = new Recognition();
    recognition.lang = 'zh-CN';
    recognition.interimResults = true;
    recognition.continuous = false;
    recognition.maxAlternatives = 1;
    state.recognition = recognition;
    setListeningState(true, '正在聆听，请说中文…');
    recognition.onresult = (event) => {
      let transcript = '';
      for (let i = event.resultIndex; i < event.results.length; i += 1) {
        transcript += event.results[i][0]?.transcript || '';
      }
      if (!transcript) return;
      state.voiceInterim = transcript;
      voiceAppend(transcript);
    };
    recognition.onerror = (event) => {
      state.recognition = null;
      const code = event?.error === 'not-allowed' ? 'permission_denied' : event?.error === 'no-speech' ? 'no_speech' : 'recognition_failed';
      finishVoice({ errorCode: code });
    };
    recognition.onend = () => {
      state.recognition = null;
      finishVoice();
    };
    recognition.start();
  } catch {
    state.recognition = null;
    finishVoice({ errorCode: 'start_failed' });
  }
}

function startVoice() {
  if (state.listening) {
    stopVoice();
    return;
  }
  if (!voiceIsNative()) {
    startWebVoice();
    return;
  }
  startNativeVoice().catch((error) => {
    finishVoice();
    const code = String(error?.code || error?.message || '');
    toast(VOICE_ERRORS[code] || VOICE_ERRORS.start_failed, 'warn', 3600);
  });
}

/* ------------------------------------------------------------------ *
 * 打开 / 关闭 / 事件
 * ------------------------------------------------------------------ */

function closeMenus() {
  if (state.menu) state.menu.hidden = true;
  if (state.plusMenu) state.plusMenu.hidden = true;
  qs('[data-azao-menu-open]', state.layer)?.setAttribute('aria-expanded', 'false');
  qs('[data-azao-plus-open]', state.layer)?.setAttribute('aria-expanded', 'false');
}

function open() {
  if (!state.layer || state.open) return;
  state.open = true;
  enterAuxModule('ai');
  // 每次打开都按最近使用重排快捷功能，并按最新记录刷新五条示例；
  // 刷新发生在显示之前，不会让用户看到按钮跳动。
  renderFeatureOrder();
  refreshPrompts({ rotate: true });
  readInputBody();
  syncInputDisplay();
  state.lastFocus = document.activeElement;
  state.scrollLock = document.body.style.overflow;
  document.body.style.overflow = 'hidden';
  document.body.classList.add('azao-open');
  state.dock?.setAttribute('aria-expanded', 'true');
  state.layer.hidden = false;
  state.viewportBaseHeight = Math.max(window.innerHeight, window.visualViewport?.height || 0);
  applyViewport();
  requestAnimationFrame(() => {
    state.layer.classList.add('is-open');
    state.panel?.focus({ preventScroll: true });
  });
  syncThread();
  updateHeader();
  checkAIConfig({ force: true });
}

function close() {
  if (!state.layer || !state.open) return;
  state.open = false;
  leaveAuxModule();
  state.layer.classList.remove('is-open');
  document.body.classList.remove('azao-open');
  state.dock?.setAttribute('aria-expanded', 'false');
  document.body.style.overflow = state.scrollLock || '';
  closeMenus();
  if (state.listening || state.recognition) stopVoice({ silent: true });
  resetViewportStyles({ resetBase: true });
  setTimeout(() => {
    if (!state.open && state.layer) state.layer.hidden = true;
  }, 220);
  state.lastFocus?.focus?.({ preventScroll: true });
}

function scrollThreadToBottom(behavior = 'smooth') {
  const scroller = state.layer?.querySelector('[data-azao-scroll]');
  if (!scroller) return;
  scroller.scrollTo({ top: scroller.scrollHeight, behavior });
}

function scheduleThreadScroll(delay = 120) {
  window.clearTimeout(state.keyboardScrollTimer);
  window.clearTimeout(state.scrollSnapTimer);
  state.keyboardScrollTimer = window.setTimeout(() => {
    if (!state.open) return;
    scrollThreadToBottom('smooth');
    // 长列表的平滑滚动可能超过 1s；补一次吸附，确保最新气泡一定露出来。
    state.scrollSnapTimer = window.setTimeout(() => {
      if (!state.open) return;
      const scroller = state.layer?.querySelector('[data-azao-scroll]');
      if (scroller) scroller.scrollTop = scroller.scrollHeight;
    }, 420);
  }, delay);
}

function setKeyboardState(open) {
  if (!state.layer || state.keyboardOpen === open) return;
  state.keyboardOpen = open;
  state.layer.classList.toggle('is-keyboard-open', open);
  document.body.classList.toggle('azao-keyboard-open', open);
  if (open) {
    scheduleThreadScroll();
  } else {
    window.clearTimeout(state.keyboardScrollTimer);
    window.clearTimeout(state.scrollSnapTimer);
  }
}

function resetViewportStyles({ resetBase = false } = {}) {
  if (state.layer) {
    state.layer.style.top = '';
    state.layer.style.height = '';
    state.layer.style.bottom = '';
    state.layer.classList.remove('is-keyboard-open');
  }
  if (state.panel) {
    state.panel.style.height = '';
    state.panel.style.removeProperty('--azao-vvh');
  }
  document.body.classList.remove('azao-keyboard-open');
  state.keyboardOpen = false;
  window.clearTimeout(state.keyboardScrollTimer);
  window.clearTimeout(state.scrollSnapTimer);
  if (resetBase) state.viewportBaseHeight = 0;
}

function applyViewport() {
  if (!state.panel || !state.layer) return;
  if (!state.open) {
    resetViewportStyles();
    return;
  }

  const vv = window.visualViewport;
  if (!vv) return;

  const height = Math.max(0, Math.round(vv.height || 0));
  if (!height) return;

  if (!state.viewportBaseHeight) {
    state.viewportBaseHeight = Math.max(window.innerHeight, height);
  }

  // Android 15 起窗口可能不再随键盘 resize，部分机型 window.innerHeight 也会
  // 一起变小；所以同时用“打开面板时的完整视口”做基线，不能只看 innerHeight。
  const offsetTop = Math.max(0, Math.round(vv.offsetTop || 0));
  const baseGap = Math.max(0, state.viewportBaseHeight - height - offsetTop);
  const layoutGap = Math.max(0, window.innerHeight - height - offsetTop);
  const keyboardHeight = Math.max(baseGap, layoutGap);
  const keyboardOpen = keyboardHeight > 120;

  if (!keyboardOpen) {
    resetViewportStyles();
    // 键盘收起、地址栏收放或旋转屏后，重新记录当前完整视口作为下一次基线。
    state.viewportBaseHeight = Math.max(window.innerHeight, height);
    return;
  }

  setKeyboardState(true);
  state.panel.style.setProperty('--azao-vvh', `${height}px`);
  state.layer.style.top = `${offsetTop}px`;
  state.layer.style.height = `${height}px`;
  state.layer.style.bottom = 'auto';
  state.panel.style.height = '100%';
}

function mount() {
  if (state.mounted) return;
  const slot = document.querySelector('[data-azao-slot]');
  if (!slot) return;
  state.mounted = true;
  slot.innerHTML = `<button class="azao-dock" type="button" data-azao-open-dock aria-label="打开食有灵 AI 助手" aria-expanded="false" data-azao-state="idle">
      <span class="azao-dock__halo" aria-hidden="true"></span>
      <span class="azao-dock__face" data-azao-avatar>${azaoAvatarSVG('idle')}</span>
      <span class="azao-dock__badge" aria-hidden="true"></span>
    </button>`;

  const layer = document.createElement('div');
  layer.className = 'azao-layer';
  layer.hidden = true;
  layer.dataset.azaoState = 'idle';
  layer.innerHTML = panelMarkup();
  document.body.appendChild(layer);

  state.layer = layer;
  state.panel = qs('.azao-panel', layer);
  state.welcome = qs('[data-azao-welcome]', layer);
  state.thread = qs('[data-azao-thread]', layer);
  state.form = qs('[data-azao-form]', layer);
  state.input = qs('[data-azao-input]', layer);
  state.dock = slot.querySelector('.azao-dock');
  state.menu = qs('[data-azao-menu]', layer);
  state.plusMenu = qs('[data-azao-plus-menu]', layer);
  state.promptList = qs('[data-azao-prompt-list]', layer);
  refreshPrompts();
  syncInputDisplay();

  state.dock?.addEventListener('click', open);
  window.addEventListener('fs:azao-dismiss', close);
  qs('[data-azao-menu-open]', layer)?.addEventListener('click', () => {
    if (!state.menu) return;
    const willOpen = state.menu.hidden;
    closeMenus();
    state.menu.hidden = !willOpen;
    qs('[data-azao-menu-open]', layer)?.setAttribute('aria-expanded', willOpen ? 'true' : 'false');
  });
  qs('[data-azao-plus-open]', layer)?.addEventListener('click', (event) => {
    event.stopPropagation();
    if (!state.plusMenu) return;
    const willOpen = state.plusMenu.hidden;
    closeMenus();
    state.plusMenu.hidden = !willOpen;
    qs('[data-azao-plus-open]', layer)?.setAttribute('aria-expanded', willOpen ? 'true' : 'false');
  });

  layer.addEventListener('click', (event) => {
    const target = event.target.closest('button, a');
    if (!target || !layer.contains(target)) return;
    if (target.dataset.azaoPrompt !== undefined) {
      const rawPrompt = state.prompts[Number(target.dataset.azaoPrompt)];
      const prompt = rawPrompt ? normalizePrompt(rawPrompt) : null;
      if (prompt?.text) {
        if (state.aiReady === false) {
          showUnconfiguredGuide({ toastMessage: '先接上 AI，我才能回答。' });
          return;
        }
        const body = readInputBody().trim();
        const mode = prompt.mode || detectIntent(prompt.text) || state.mode;
        if (!body) {
          if (mode) selectFeature(mode);
          setUserText(prompt.text);
          toast('已填入输入框，可以修改后再发送。', 'ok', 1800);
        } else {
          toast('输入框里已有内容，没有覆盖；清空后可以再用这条示例。', 'warn', 2600);
        }
      }
      return;
    }
    if (target.dataset.azaoFeature) {
      selectFeature(target.dataset.azaoFeature);
      return;
    }
    if (target.dataset.azaoMode) {
      selectFeature(target.dataset.azaoMode);
      return;
    }
    if (target.dataset.azaoSuggestion) {
      send(target.dataset.azaoSuggestion, state.mode);
      return;
    }
    if (target.hasAttribute('data-azao-settings')) {
      event.preventDefault();
      openSettings();
      return;
    }
    if (target.hasAttribute('data-azao-clear')) {
      event.preventDefault();
      clearConversation();
      toast('已经换了一口干净的锅。', 'ok', 1800);
      return;
    }
    if (target.hasAttribute('data-azao-voice')) {
      event.preventDefault();
      startVoice();
      return;
    }
    if (target.hasAttribute('data-azao-stop')) {
      event.preventDefault();
      stopStreaming();
      return;
    }
    if (target.dataset.azaoRetry !== undefined) {
      event.preventDefault();
      retryLast();
      return;
    }
    if (target.matches('a[data-nav]')) {
      close();
    }
  });

  // 菜单之外的点击收起浮层。
  layer.addEventListener('click', (event) => {
    if (!state.menu?.hidden && !event.target.closest('[data-azao-menu], [data-azao-menu-open]')) closeMenus();
    if (!state.plusMenu?.hidden && !event.target.closest('[data-azao-plus-menu], [data-azao-plus-open]')) {
      state.plusMenu.hidden = true;
      qs('[data-azao-plus-open]', layer)?.setAttribute('aria-expanded', 'false');
    }
  });

  state.form?.addEventListener('submit', (event) => {
    event.preventDefault();
    send(readInputBody(), state.mode);
  });
  state.input?.addEventListener('input', () => {
    readInputBody();
    syncInputDisplay();
  });
  state.input?.addEventListener('keydown', (event) => {
    if (event.key === 'Enter' && !event.shiftKey && !event.isComposing) {
      event.preventDefault();
      send(readInputBody(), state.mode);
    }
  });
  state.input?.addEventListener('focus', () => {
    setTimeout(() => {
      applyViewport();
      scheduleThreadScroll();
    }, 180);
  });
  state.input?.addEventListener('blur', () => {
    // 部分机型收起键盘时不触发 visualViewport.resize，用 blur 兜底恢复布局。
    setTimeout(applyViewport, 120);
  });

  window.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && state.open) {
      if (!state.menu?.hidden) {
        closeMenus();
        return;
      }
      close();
    }
  });
  window.addEventListener('fs:azao-close', close);
  window.addEventListener('fs:auth-changed', () => {
    checkAIConfig({ force: true });
  });
  window.visualViewport?.addEventListener('resize', applyViewport);
  window.visualViewport?.addEventListener('scroll', applyViewport);
  window.addEventListener('resize', applyViewport);

  // 先根据本地缓存给一个乐观状态；服务端确认后再纠正，避免每次启动都闪一下“未配置”。
  const cached = aiUsableFromAuth(getAuth());
  if (cached.ready) {
    state.aiReady = true;
    state.aiSource = cached.source;
    state.model = cached.model;
    updateHeader();
  }
  checkAIConfig({ force: true });
  syncComposer();
}

function selectFeature(mode) {
  if (!FEATURES.some((item) => item.id === mode)) return;
  // 先读出当前正文，再只替换功能前缀；绝不把旧引导或旧功能名带进正文。
  const body = readInputBody();
  state.mode = mode;
  state.modePrefix = MODE_PREFIX[mode] || '';
  state.userText = body;
  // 只记录“切到哪个功能”，不把输入框里尚未发送的草稿当成用户需求，
  // 否则语音/草稿的临时文字会污染下一次推荐。
  recordAssistantUse(mode);
  closeMenus();
  refreshPrompts();
  syncInputDisplay();
  syncComposer();
  const feature = currentFeature();
  toast(`已切到「${feature?.label.replace(/^[^\s]+\s/, '') || mode}」，输入内容已保留。`, 'ok', 1500);
}

export function mountAzaoAssistant() {
  mount();
}

export function openAzaoAssistant() {
  mount();
  open();
}

export { azaoAvatarSVG as _azaoAvatarSVG };