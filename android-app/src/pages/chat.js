import { dishCard } from '../components/dish-card.js';
import { CUISINE_BY_ID } from '../data/taxonomy.js';
import { api, chatStream } from '../lib/api.js';
import { currentUser } from '../lib/store.js';
import { avatar, html, icon, image, pageHeader, qs, toast } from '../lib/ui.js';

const SUGGESTIONS = ['它的关键火候是什么？', '在家做最难的是哪一步？', '这道菜配什么茶或酒？', '它的来历和名字有什么故事？'];

export default {
  title: '',
  tab: 'recommend',
  async mount(root, ctx) {
    const dishId = ctx.params.id || '';
    let aiDish = null;
    try {
      aiDish = ctx.query.aiDish ? JSON.parse(String(ctx.query.aiDish)) : null;
    } catch {
      aiDish = null;
    }
    if (!aiDish || typeof aiDish !== 'object' || String(aiDish.name || '').trim().length < 2) aiDish = null;
    if (!dishId && !aiDish) {
      root.innerHTML = html`
        ${pageHeader({ title: '与食物对话', sub: '先选一道菜作为话题', back: true })}
        <div class="chat-picker-intro">
          <span class="eyebrow">TABLE TALK</span>
          <h1>和一道菜，<br /><em>慢慢聊。</em></h1>
          <p>站内对话以具体菜品为话题，这样 AI 才能带着真实的食材、技法和文化背景回答。先挑一道今天想了解的菜。</p>
          <a class="btn btn--ghost btn--sm" href="/search" data-nav>${icon('search')} 搜索一道菜</a>
        </div>
        <div data-chat-picker>${html`<div class="skeleton skeleton--card"></div>`}</div>
      `;
      try {
        const res = await api.dishes({ limit: 8 });
        const items = res.items || [];
        qs('[data-chat-picker]', root).innerHTML = html`
          <div class="section-title"><div><h2>从这些菜开始</h2><p>也可以从菜品详情页进入对话</p></div></div>
          <div class="dish-grid">${items.map((dish) => dishCard(dish, { showFavorite: false }))}</div>
        `.toString();
      } catch (error) {
        qs('[data-chat-picker]', root).innerHTML = html`<div class="notice notice--warn">${error.message || '菜品没有加载出来。'}</div>`.toString();
      }
      return;
    }

    const state = {
      dish: null,
      aiDish,
      messages: [],
      streaming: false,
      controller: null,
      mode: null,
      started: false,
      autoSent: false
    };

    root.innerHTML = html`
      ${pageHeader({ title: '正在打开话题', sub: '连接菜品与味道', back: true })}
      <div class="chat-loading"><div class="skeleton skeleton--media"></div><div class="skeleton-line"></div></div>
    `;

    if (aiDish) {
      // AI 推荐菜不在站内图鉴里，用服务端已支持的 ai_dish 话题模式，
      // 不伪造 dishId，也不把推荐结果写进菜品库。
      state.dish = {
        id: '',
        name: aiDish.name,
        cuisine: '',
        signature: '独立构思',
        intro: aiDish.description || '',
        oneLiner: aiDish.description || '',
        image: ''
      };
      if (ctx.isCurrent?.() !== false) document.title = `与${aiDish.name}对话 · 食有灵`;
      paint();
      if (ctx.query.prompt) {
        const input = qs('[data-chat-input]', root);
        if (input) input.value = String(ctx.query.prompt).slice(0, 600);
        setTimeout(() => send(), 500);
      }
      return;
    }

    try {
      const res = await api.dish(dishId);
      state.dish = res.dish;
      if (!state.dish) throw new Error('菜品不存在');
      if (ctx.isCurrent?.() !== false) document.title = `与${state.dish.name}对话 · 食有灵`;
      paint();
      if (ctx.query.prompt) {
        const input = qs('[data-chat-input]', root);
        if (input) input.value = String(ctx.query.prompt).slice(0, 600);
        setTimeout(() => send(), 500);
      }
    } catch (error) {
      root.innerHTML = html`
        ${pageHeader({ title: '对话', back: true })}
        <div class="state-block"><div class="state-block__icon">${icon('alert')}</div><h3>这个话题没有打开</h3><p>${error.message || '菜品不存在。'}</p><a class="btn btn--primary" href="/atlas" data-nav>回到图鉴</a></div>
      `;
    }

    function paint() {
      const dish = state.dish;
      const cuisine = CUISINE_BY_ID[dish.cuisine];
      root.innerHTML = html`
        ${pageHeader({
          title: dish.name,
          sub: '和这道菜聊聊',
          back: true,
          actions: dish.id
            ? html`<a class="icon-button" href="/dishes/${encodeURIComponent(dish.id)}" data-nav aria-label="菜品详情">${icon('info')}</a>`
            : html`<a class="icon-button" href="/recipe?name=${encodeURIComponent(dish.name)}&source=ai-recommendation" data-nav aria-label="生成菜谱">${icon('book')}</a>`
        })}
        <section class="chat-topic">
          ${dish.image ? html`<div class="chat-topic__photo">${image(dish.image, dish.name, { name: dish.name, eager: true })}</div>` : ''}
          <div class="chat-topic__copy">
            <span class="eyebrow">${cuisine?.name || (state.aiDish ? 'AI 推荐' : '中国菜')} · ${dish.signature || '餐桌话题'}</span>
            <h1>${dish.name}</h1>
            <p>${dish.oneLiner || dish.intro || '这道菜在等你发问。'}</p>
          </div>
        </section>
        <div class="chat-thread" data-chat-thread role="log" aria-live="polite"></div>
        <div class="chat-suggest" data-chat-suggest></div>
        <div class="chat-composer">
          <form data-chat-form>
            <textarea class="chat-composer__input" data-chat-input rows="1" maxlength="600" placeholder="问它一个问题…" aria-label="输入消息"></textarea>
            <button class="chat-composer__stop" type="button" data-chat-stop hidden aria-label="停止生成">${icon('pause')}</button>
            <button class="chat-composer__send" type="submit" data-chat-send aria-label="发送">${icon('send')}</button>
          </form>
          <p class="chat-composer__note">${currentUser() ? '当前对话使用你的模型配置；回答可能不准确，请结合实际情况判断。' : '未登录也可以用；若站点要求用户模型，请先登录并在「我的 → AI 设置」配置。'}</p>
        </div>
      `;
      renderThread();
      bindComposer();
      paintSuggestions();
      scrollToEnd();
    }

    function paintSuggestions() {
      const host = qs('[data-chat-suggest]', root);
      if (!host) return;
      host.innerHTML = html`
        <div class="chat-suggest__row">
          ${SUGGESTIONS.map((text) => html`<button class="chip" type="button" data-suggest="${text}">${text}</button>`)}
        </div>
      `.toString();
      host.querySelectorAll('[data-suggest]').forEach((button) => {
        button.addEventListener('click', () => {
          const input = qs('[data-chat-input]', root);
          if (!input) return;
          input.value = button.dataset.suggest;
          input.focus();
        });
      });
    }

    function renderThread() {
      const thread = qs('[data-chat-thread]', root);
      if (!thread) return;
      if (!state.messages.length) {
        thread.innerHTML = html`
          <div class="chat-empty">
            <div class="chat-empty__avatar">${avatar(state.dish.name.slice(0, 1), 'lg')}</div>
            <h2>「${state.dish.name}」在这里</h2>
            <p>${state.dish.intro || state.dish.oneLiner || '可以从做法、火候、食材或来历开始问。'}</p>
            <span>${state.mode?.model ? `模型：${state.mode.model}` : '它不会替你做决定，但会把味道讲清楚。'}</span>
          </div>
        `.toString();
        return;
      }
      thread.innerHTML = state.messages
        .map((message) => {
          if (message.role === 'user') {
            return html`<div class="chat-msg chat-msg--user"><div class="chat-msg__bubble">${message.content}</div></div>`.toString();
          }
          return html`
            <div class="chat-msg chat-msg--ai ${message.error ? 'is-error' : ''}">
              <div class="chat-msg__who">${avatar(state.dish.name.slice(0, 1), 'sm')}<span>${state.dish.name}</span>${message.streaming ? html`<i class="chat-msg__typing">正在想…</i>` : ''}</div>
              <div class="chat-msg__bubble">${message.content || (message.streaming ? '…' : '')}${message.streaming ? html`<span class="chat-cursor"></span>` : ''}</div>
              ${message.error ? html`<button class="btn btn--ghost btn--xs" type="button" data-chat-retry>再问一次</button>` : ''}
            </div>
          `.toString();
        })
        .join('');
      qs('[data-chat-retry]', thread)?.addEventListener('click', () => {
        const lastUser = [...state.messages].reverse().find((x) => x.role === 'user');
        if (!lastUser) return;
        state.messages = state.messages.filter((x) => x !== lastUser);
        send(lastUser.content);
      });
      scrollToEnd();
    }

    function bindComposer() {
      const form = qs('[data-chat-form]', root);
      const input = qs('[data-chat-input]', root);
      form?.addEventListener('submit', (event) => {
        event.preventDefault();
        send();
      });
      input?.addEventListener('input', () => {
        input.style.height = 'auto';
        input.style.height = `${Math.min(140, input.scrollHeight)}px`;
      });
      input?.addEventListener('keydown', (event) => {
        if (event.key === 'Enter' && !event.shiftKey) {
          event.preventDefault();
          send();
        }
      });
      qs('[data-chat-stop]', root)?.addEventListener('click', () => {
        state.controller?.abort();
      });
    }

    function setStreaming(value) {
      state.streaming = value;
      const sendButton = qs('[data-chat-send]', root);
      const stopButton = qs('[data-chat-stop]', root);
      if (sendButton) sendButton.disabled = value;
      if (stopButton) stopButton.hidden = !value;
    }

    function scrollToEnd() {
      requestAnimationFrame(() => {
        const thread = qs('[data-chat-thread]', root);
        if (!thread) return;
        const nearBottom = window.innerHeight + window.scrollY >= document.body.scrollHeight - 180;
        if (nearBottom || state.streaming) window.scrollTo({ top: document.body.scrollHeight, behavior: 'smooth' });
      });
    }

    async function send(forcedText) {
      if (state.streaming) return;
      const input = qs('[data-chat-input]', root);
      const text = String(forcedText ?? input?.value ?? '').trim();
      if (!text) return;
      if (text.length > 600) {
        toast('一次最多 600 字', 'err');
        return;
      }
      if (input && forcedText === undefined) {
        input.value = '';
        input.style.height = 'auto';
      }
      state.messages.push({ role: 'user', content: text });
      const assistant = { role: 'assistant', content: '', streaming: true };
      state.messages.push(assistant);
      setStreaming(true);
      renderThread();
      state.controller = new AbortController();
      let buffer = '';
      try {
        const messages = state.messages.filter((m) => !m.streaming).slice(-12);
        const payload = state.aiDish
          ? {
              mode: 'ai_dish',
              aiDish: state.aiDish,
              userNeeds: String(ctx.query.needs || '').slice(0, 300),
              messages
            }
          : { dishId: state.dish.id, messages };
        await chatStream(
          payload,
          {
            signal: state.controller.signal,
            onMeta(meta) {
              state.mode = meta;
              if (meta?.aiConfigured === false) toast(meta.aiMessage || '当前没有可用的模型配置', 'warn', 3600);
            },
            onDelta(delta) {
              buffer += delta;
              assistant.content = buffer;
              const bubble = qs('.chat-msg--ai:last-child .chat-msg__bubble', root);
              if (bubble) bubble.innerHTML = `${escapeChat(buffer)}<span class="chat-cursor"></span>`;
              scrollToEnd();
            },
            onDone() {
              assistant.content = buffer;
              assistant.streaming = false;
            },
            onError(error) {
              assistant.streaming = false;
              assistant.error = true;
              assistant.content = `生成失败：${error.message || '模型暂时不可用'}。`;
            }
          }
        );
      } catch (error) {
        assistant.streaming = false;
        assistant.error = true;
        assistant.content =
          error.code === 'aborted'
            ? buffer || '（已停止生成）'
            : `生成失败：${error.message || '网络或模型暂时不可用'}。`;
      } finally {
        state.controller = null;
        setStreaming(false);
        assistant.streaming = false;
        if (assistant.content && !state.messages.some((m) => m !== assistant && m.role === 'assistant' && m.content === assistant.content && m !== assistant)) {
          // 保留本轮回答
        }
        renderThread();
        const inputNow = qs('[data-chat-input]', root);
        inputNow?.focus();
      }
    }

    function escapeChat(value) {
      return String(value)
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;')
        .replace(/\n/g, '<br>');
    }
  },

  onLeave() {
    // 页面缓存期间停止正在进行的流，避免离开后仍写 DOM。
    const stop = document.querySelector('[data-chat-stop]');
    if (stop && !stop.hidden) stop.click();
  }
};