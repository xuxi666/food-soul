import { api } from '../lib/api.js';
import { currentUser, getAuth, getMessagesSeen, setMessagesSeen } from '../lib/store.js';
import { avatar, emptyState, formatTime, html, icon, qs, skeletonCards } from '../lib/ui.js';

function aiReadyOf(auth) {
  return Boolean(auth?.ai?.configured || auth?.siteAi?.enabled);
}

function commentRows(posts, userId) {
  const rows = [];
  for (const post of posts) {
    for (const comment of Array.isArray(post.comments) ? post.comments : []) {
      if (!comment?.content) continue;
      if (comment.author?.id && comment.author.id === userId) continue;
      rows.push({
        id: comment.id || `${post.id}-${rows.length}`,
        content: String(comment.content).slice(0, 240),
        author: comment.author || { name: '食客' },
        createdAt: Number(comment.createdAt) || Number(post.createdAt) || Date.now(),
        postId: post.id,
        postTitle: post.title || String(post.content || '').slice(0, 28) || '一条食客记录'
      });
    }
  }
  return rows.sort((a, b) => b.createdAt - a.createdAt);
}

export default {
  title: '消息 · 食有灵',
  tab: 'home',
  async mount(root) {
    root.classList.add('hv2-msg-page');
    const user = currentUser();
    root.innerHTML = html`
      <header class="hv2-subpage-head">
        <button class="icon-button" type="button" data-back aria-label="返回">${icon('arrowLeft')}</button>
        <div><span class="eyebrow">领域消息</span><h1>消息</h1></div>
        <span class="hv2-subpage-head__seal">${icon('mail')}</span>
      </header>
      <div data-msg-body>${skeletonCards(2)}</div>
    `.toString();
    const host = qs('[data-msg-body]', root);

    if (!user) {
      host.innerHTML = html`
        <div class="hv2-empty-card">
          <span class="hv2-empty-card__icon">${icon('mail')}</span>
          <h2>登录后查看消息</h2>
          <p>食友的评论、回复和账号动态只对本人展示；当前是游客状态。</p>
          <button class="btn btn--primary" type="button" data-msg-login>${icon('user')} 去登录</button>
        </div>
      `.toString();
      qs('[data-msg-login]', host)?.addEventListener('click', async () => {
        const { openAuthSheet } = await import('../components/auth.js');
        openAuthSheet({ message: '登录后查看食友给你的回应。' });
      });
      return;
    }

    let posts = [];
    let error = '';
    let health = null;
    try {
      const [postRes, healthRes] = await Promise.allSettled([
        api.posts.list({ authorId: user.id, pageSize: 12, sort: 'latest' }),
        api.health()
      ]);
      if (postRes.status === 'fulfilled') posts = postRes.value.items || [];
      else error = postRes.reason?.message || '消息加载失败';
      health = healthRes.status === 'fulfilled' ? healthRes.value : null;
    } catch (err) {
      error = err?.message || '消息加载失败';
    }

    const auth = getAuth();
    const rows = commentRows(posts, user.id);
    const latestAt = rows[0]?.createdAt || 0;
    const seenAt = getMessagesSeen();
    const unread = rows.filter((row) => row.createdAt > seenAt).length;

    host.innerHTML = html`
      <section class="hv2-msg-summary">
        <div>
          <span class="eyebrow">${unread ? `${unread} 条新回应` : '消息已读'}</span>
          <h2>${rows.length ? '食友回应' : '还没有新消息'}</h2>
          <p>${rows.length ? `最近一条来自 ${rows[0].author?.name || '食客'} · ${formatTime(latestAt)}` : '发布一条真实的做菜记录，食友的评论会出现在这里。'}</p>
        </div>
        <span class="hv2-msg-summary__seal">${icon('chat')}</span>
      </section>

      ${error ? html`<div class="notice notice--warn">${icon('alert')}<span>${error}</span></div>` : ''}

      ${rows.length
        ? html`<div class="hv2-msg-list">
            ${rows.map(
              (row) => html`
                <a class="hv2-msg-item" href="/community/${encodeURIComponent(row.postId)}" data-nav>
                  ${avatar(row.author?.name || '食客', 'sm', row.author?.avatar)}
                  <span class="hv2-msg-item__body">
                    <span class="hv2-msg-item__head"><strong>${row.author?.name || '食客'}</strong><em>${formatTime(row.createdAt)}</em></span>
                    <span class="hv2-msg-item__text">${row.content}</span>
                    <span class="hv2-msg-item__post">${icon('book')} ${row.postTitle}</span>
                  </span>
                  ${row.createdAt > seenAt ? html`<i class="hv2-msg-item__dot" aria-label="未读"></i>` : ''}
                </a>
              `
            )}
          </div>`
        : emptyState({
            iconName: 'chat',
            title: '你的记录还很安静',
            text: '在食友社区发布做菜记录后，别人在这里的评论和回复会按时间出现。',
            action: html`<a class="btn btn--primary btn--sm" href="/community/new" data-nav>${icon('plus')} 发布一条记录</a>`
          })}

      <section class="hv2-msg-system">
        <h3>账号与服务</h3>
        <div class="hv2-msg-system__row">
          <span>${icon('sparkles')} AI 配置</span>
          <b class="${aiReadyOf(auth) ? 'is-ok' : ''}">${aiReadyOf(auth) ? '已就绪' : '未接入模型'}</b>
        </div>
        <div class="hv2-msg-system__row">
          <span>${icon('network')} 服务端</span>
          <b class="${health?.ok ? 'is-ok' : ''}">${health?.ok ? '在线' : '暂时未连上'}</b>
        </div>
        <div class="hv2-msg-system__row">
          <span>${icon('book')} 站内菜品</span>
          <b>${health?.dishes ? `${health.dishes} 道` : '—'}</b>
        </div>
        <p>这里只汇总真实的评论、账号与服务状态，不生成虚构通知。</p>
      </section>
    `.toString();

    // 打开页面即视为读过当前回应；之后的新评论仍会重新点亮首页信封红点。
    if (latestAt) setMessagesSeen(Math.max(seenAt, latestAt));
  }
};