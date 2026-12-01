import { api } from '../lib/api.js';
import { currentUser } from '../lib/store.js';
import { openAuthSheet } from './auth.js';
import { avatar, errorState, formatTime, html, icon, loadingBlock, qs, toast } from '../lib/ui.js';

function commentNode(comment, dishId, onChange) {
  const user = currentUser();
  const mine = user && comment.author?.id === user.id;
  return html`
    <article class="comment" data-comment="${comment.id}">
      <header class="comment__head">
        ${avatar(comment.author?.name || '食客', 'sm', comment.author?.avatar)}
        <div><strong>${comment.author?.name || '食客'}</strong><span>${formatTime(comment.createdAt)}${comment.isAI ? ' · AI' : ''}</span></div>
        ${mine ? html`<button class="comment__more" type="button" data-comment-delete aria-label="删除评论">${icon('trash')}</button>` : ''}
      </header>
      <p class="comment__text">${comment.content}</p>
      <footer class="comment__actions">
        <button type="button" data-comment-like aria-pressed="${Boolean(comment.liked)}" class="${comment.liked ? 'is-on' : ''}">${icon('heart')} ${Number(comment.likes) || 0}</button>
        <button type="button" data-comment-reply>${icon('chat')} 回复</button>
      </footer>
      ${(comment.replies || []).length
        ? html`<div class="comment__replies">
            ${comment.replies.map((reply) => html`
              <div class="comment comment--reply">
                <header class="comment__head">${avatar(reply.author?.name || '食客', 'sm', reply.author?.avatar)}<div><strong>${reply.author?.name || '食客'}</strong><span>${formatTime(reply.createdAt)}</span></div></header>
                <p class="comment__text">${reply.content}</p>
              </div>
            `)}
          </div>`
        : ''}
    </article>
  `;
}

export function createDishComments(dishId, { onCount } = {}) {
  const root = document.createElement('section');
  root.className = 'comments-section';
  const state = { items: [], total: 0, page: 1, hasMore: false, loading: true, error: '', replyTo: null, busy: false };

  function formHtml() {
    const user = currentUser();
    return html`
      <form class="comment-form" data-comment-form>
        ${user
          ? html`<div class="comment-form__who">${avatar(user.name || user.email, 'sm', user.avatar)}<span>以 <b>${user.name || user.email}</b> 的身份评论</span></div>`
          : html`<div class="comment-form__guest">${icon('lock')} <button type="button" data-comment-login>登录</button> 后可以评论、点赞和回复。</div>`}
        ${state.replyTo ? html`<div class="comment-form__reply">正在回复一条评论 <button type="button" data-cancel-reply>取消</button></div>` : ''}
        <textarea class="textarea" name="content" maxlength="300" rows="3" placeholder="说说这道菜的做法、味道或记忆…" ${user ? '' : 'disabled'}></textarea>
        <div class="comment-form__foot"><span data-comment-hint>最多 300 字</span><button class="btn btn--primary btn--sm" type="submit" ${user ? '' : 'disabled'}>发表</button></div>
      </form>
    `;
  }

  function paint() {
    if (state.loading) {
      root.innerHTML = html`<div class="section-title"><div><h2>食客讨论</h2></div></div>${loadingBlock(2)}`.toString();
      return;
    }
    if (state.error) {
      root.innerHTML = html`<div class="section-title"><div><h2>食客讨论</h2></div></div>${errorState(state.error)}`.toString();
      root.querySelector('[data-retry]')?.addEventListener('click', () => load(1));
      return;
    }
    root.innerHTML = html`
      <div class="section-title"><div><h2>食客讨论 <span class="section-count">${state.total}</span></h2><p>只展示真实账号发布的内容</p></div></div>
      ${formHtml()}
      <div class="comment-list">
        ${state.items.length
          ? state.items.map((c) => commentNode(c, dishId, onChange))
          : html`<div class="comment-empty">${icon('chat')}<span>还没有人讨论这道菜，来做第一个。</span></div>`}
      </div>
      ${state.hasMore ? html`<button class="btn btn--ghost btn--sm btn--wide" type="button" data-comment-more>加载更多讨论</button>` : ''}
    `.toString();

    qs('[data-comment-login]', root)?.addEventListener('click', () => openAuthSheet({ message: '登录后即可评论、点赞和回复。' }));
    qs('[data-cancel-reply]', root)?.addEventListener('click', () => {
      state.replyTo = null;
      paint();
    });
    qs('[data-comment-form]', root)?.addEventListener('submit', submit);
    qs('[data-comment-more]', root)?.addEventListener('click', () => load(state.page + 1, true));

    root.querySelectorAll('[data-comment]').forEach((node) => {
      const id = node.dataset.comment;
      node.querySelector('[data-comment-like]')?.addEventListener('click', async (event) => {
        if (!currentUser()) {
          openAuthSheet({ message: '登录后即可点赞。' });
          return;
        }
        const button = event.currentTarget;
        button.disabled = true;
        try {
          const result = await api.comments.like(id);
          button.classList.toggle('is-on', Boolean(result.liked));
          button.innerHTML = `${icon('heart')} ${Number(result.likes) || 0}`;
        } catch (error) {
          toast(error.message || '点赞失败', 'err');
        } finally {
          button.disabled = false;
        }
      });
      node.querySelector('[data-comment-reply]')?.addEventListener('click', () => {
        if (!currentUser()) {
          openAuthSheet({ message: '登录后即可回复。' });
          return;
        }
        state.replyTo = id;
        paint();
        qs('.comment-form textarea', root)?.focus();
      });
      node.querySelector('[data-comment-delete]')?.addEventListener('click', async () => {
        const ok = await import('../lib/ui.js').then((m) => m.openConfirm({ title: '删除评论', message: '删除后不可恢复，这条评论下的回复也会一起删除。', confirmText: '删除', danger: true }));
        if (!ok) return;
        try {
          await api.comments.remove(id);
          toast('评论已删除', 'ok');
          load(1);
        } catch (error) {
          toast(error.message || '删除失败', 'err');
        }
      });
    });
  }

  async function submit(event) {
    event.preventDefault();
    if (!currentUser()) {
      openAuthSheet({ message: '登录后即可评论。' });
      return;
    }
    const textarea = qs('.comment-form textarea', root);
    const content = String(textarea?.value || '').trim();
    if (content.length < 2) {
      toast('至少写 2 个字', 'err');
      textarea?.focus();
      return;
    }
    if (state.busy) return;
    state.busy = true;
    const submitButton = qs('.comment-form [type="submit"]', root);
    if (submitButton) submitButton.disabled = true;
    try {
      await api.comments.add({ dishId, content, parentId: state.replyTo || undefined });
      toast('已发表', 'ok');
      state.replyTo = null;
      await load(1);
      onCount?.(state.total);
    } catch (error) {
      toast(error.message || '评论失败', 'err');
    } finally {
      state.busy = false;
      if (submitButton) submitButton.disabled = false;
    }
  }

  async function load(page = 1, append = false) {
    state.loading = !append;
    state.error = '';
    paint();
    try {
      const res = await api.comments.list(dishId, page, 8);
      state.items = append ? [...state.items, ...(res.items || [])] : res.items || [];
      state.total = Number(res.total) || 0;
      state.page = page;
      state.hasMore = Boolean(res.hasMore);
    } catch (error) {
      state.error = error.message || '讨论加载失败';
    } finally {
      state.loading = false;
      paint();
    }
  }

  void onChange;
  load(1);
  return root;
}

function onChange() {
  /* 评论变化时由页面自行决定是否刷新其它区域 */
}