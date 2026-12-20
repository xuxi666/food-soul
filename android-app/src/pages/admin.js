import { openAuthSheet } from '../components/auth.js';
import { api } from '../lib/api.js';
import { currentUser, isAdmin } from '../lib/store.js';
import { formatTime, html, icon, openConfirm, openSheet, pageHeader, qs, toast } from '../lib/ui.js';

const SECTIONS = [
  { id: 'overview', label: '概览' },
  { id: 'posts', label: '帖子' },
  { id: 'reports', label: '举报' },
  { id: 'dishes', label: '菜品' },
  { id: 'site-ai', label: '站点 AI' }
];

export default {
  title: '管理 · 食有灵',
  tab: 'profile',
  async mount(root, ctx) {
    const state = {
      section: SECTIONS.some((x) => x.id === ctx.params.section) ? ctx.params.section : 'overview',
      data: null,
      loading: true,
      error: '',
      status: 'all',
      reportGroup: 'pending',
      reportPage: 1
    };

    if (!currentUser() || !isAdmin()) {
      root.innerHTML = html`
        ${pageHeader({ title: '管理后台', back: true })}
        <div class="state-block"><div class="state-block__icon">${icon('shield')}</div><h3>${currentUser() ? '当前账号不是管理员' : '请先登录管理员账号'}</h3><p>管理员身份由服务端根据会话与环境变量判定；APP 不内置管理员邮箱或口令。</p>${currentUser() ? html`<a class="btn btn--ghost btn--sm" href="/profile" data-nav>回到我的</a>` : html`<button class="btn btn--primary btn--sm" type="button" data-login>去登录</button>`}</div>
      `;
      qs('[data-login]', root)?.addEventListener('click', () => openAuthSheet({ message: '登录管理员账号后进入。' }));
      return;
    }

    const shell = (body) => html`
      ${pageHeader({ title: '管理后台', sub: '与网页端共用同一套管理员权限', back: true })}
      <div class="admin-tabs">${SECTIONS.map((section) => html`<a class="chip ${state.section === section.id ? 'is-on' : ''}" href="/admin/${section.id}" data-nav>${section.label}</a>`)}</div>
      ${state.loading ? html`<div class="skeleton skeleton--text"><div class="skeleton-line"></div><div class="skeleton-line"></div><div class="skeleton-line is-short"></div></div>` : body}
    `;

    const paint = () => {
      root.innerHTML = shell(
        state.error
          ? html`<div class="state-block state-block--error"><div class="state-block__icon">${icon('alert')}</div><h3>管理数据没有加载</h3><p>${state.error}</p><button class="btn btn--ghost btn--sm" type="button" data-retry>再试一次</button></div>`
          : state.section === 'overview'
            ? renderOverview(state.data)
            : state.section === 'posts'
              ? renderPosts(state.data)
              : state.section === 'reports'
                ? renderReports(state.data)
                : state.section === 'dishes'
                  ? renderDishes(state.data)
                  : renderSiteAI(state.data)
      );
      qs('[data-retry]', root)?.addEventListener('click', load);
      bind();
    };

    function renderOverview(data) {
      const stats = data?.stats || {};
      return html`
        <div class="admin-stats">
          <div><strong>${stats.users?.total ?? '—'}</strong><span>用户</span></div>
          <div><strong>${stats.posts?.total ?? stats.posts?.visible ?? '—'}</strong><span>帖子</span></div>
          <div><strong>${stats.reports?.pending ?? 0}</strong><span>待处理举报</span></div>
          <div><strong>${stats.dishes?.total ?? '—'}</strong><span>菜品</span></div>
        </div>
        <section class="section"><div class="section-title"><div><h2>服务状态</h2><p>来自服务端真实摘要，不是前端写死</p></div></div>
          <div class="admin-services">
            <div><span>AI</span><b>${data?.services?.ai?.enabled ? '开启' : '关闭'}</b><em>${data?.services?.ai?.activeName || data?.services?.ai?.model || '未配置'}</em></div>
            <div><span>Epicure</span><b>${data?.services?.epicure?.ok ? '可用' : '不可用'}</b><em>${data?.services?.epicure?.category || data?.services?.epicure?.label || '无摘要'}</em></div>
          </div>
          <button class="btn btn--soft btn--sm" type="button" data-probe>${icon('network')} 立即探测 Epicure</button>
          <div data-probe-result></div>
        </section>
        <section class="section"><div class="section-title"><div><h2>最近审计</h2><p>只读</p></div></div>
          <div class="admin-audit">${(data?.recentAudit || []).length ? data.recentAudit.map((item) => html`<div><span>${item.action || item.type || '操作'}</span><em>${item.actorName || item.by || ''} · ${formatTime(item.at || item.createdAt)}</em></div>`) : html`<p class="page-footnote">暂无审计记录。</p>`}</div>
        </section>
      `;
    }

    function renderPosts(data) {
      const items = data?.items || [];
      return html`
        <div class="list-toolbar"><span>${data?.total ?? items.length} 条</span><select class="select" data-post-status><option value="all" ${state.status === 'all' ? 'selected' : ''}>全部</option><option value="visible" ${state.status === 'visible' ? 'selected' : ''}>正常</option><option value="deleted" ${state.status === 'deleted' ? 'selected' : ''}>已隐藏</option></select></div>
        <div class="admin-posts">
          ${items.length
            ? items.map(
                (post) => html`
                  <article class="admin-post">
                    <header><strong>${post.author?.name || '未知作者'}</strong><span>${formatTime(post.createdAt)} · ${post.kind || '讨论'}${post.deletedAt ? ' · 已隐藏' : ''}</span></header>
                    <p>${(post.content || '').slice(0, 180)}</p>
                    <footer>
                      <a href="/community/${encodeURIComponent(post.id)}" data-nav>查看</a>
                      ${post.deletedAt ? html`<button type="button" data-restore="${post.id}">恢复</button>` : html`<button type="button" data-delete-post="${post.id}">隐藏</button>`}
                    </footer>
                  </article>
                `
              )
            : html`<div class="state-block"><div class="state-block__icon">${icon('chat')}</div><h3>没有符合条件的帖子</h3></div>`}
        </div>
      `;
    }

    const REPORT_STATUS = {
      pending: '待处理',
      processing: '处理中',
      resolved: '已处理',
      rejected: '已驳回'
    };
    const REPORT_GROUPS = [
      { id: 'pending', label: '待处理' },
      { id: 'handled', label: '已处理' },
      { id: '', label: '全部' }
    ];

    function reportStatusLabel(status) {
      return REPORT_STATUS[status] || status || '待处理';
    }

    function reportStatusTag(status) {
      if (status === 'resolved') return 'tag--sage';
      if (status === 'rejected') return 'tag--gold';
      if (status === 'processing') return 'tag';
      return 'tag--brand';
    }

    const REPORT_ACTION = {
      resolve: '标记已处理',
      reject: '驳回举报',
      'delete-post': '删除帖子',
      'mark-processing': '标记处理中'
    };

    function reportActionLabel(action) {
      return REPORT_ACTION[action] || action || '';
    }

    function reportTargetSummary(report) {
      if (!report.post) return '举报对象已不存在';
      const author = report.post.author?.name || '未知作者';
      const content = String(report.post.content || '').replace(/\s+/g, ' ').slice(0, 100);
      return `${author} · ${content || '（无正文）'}`;
    }

    function renderReports(data) {
      const items = data?.items || [];
      const stats = data?.stats || {};
      const group = state.reportGroup;
      const emptyText = group === 'pending'
        ? '当前没有待处理举报。'
        : group === 'handled'
          ? '还没有已处理举报。'
          : '还没有举报记录。';
      return html`
        <div class="admin-stats admin-stats--small">
          <div><strong>${stats.open ?? 0}</strong><span>待处理</span></div>
          <div><strong>${stats.handled ?? 0}</strong><span>已处理</span></div>
          <div><strong>${stats.total ?? 0}</strong><span>全部举报</span></div>
        </div>
        <div class="admin-tabs admin-tabs--sub" role="tablist" aria-label="举报状态筛选">
          ${REPORT_GROUPS.map((item) => html`
            <button class="chip ${group === item.id ? 'is-on' : ''}" type="button" data-report-group="${item.id}" role="tab" aria-selected="${group === item.id ? 'true' : 'false'}">
              ${item.label}${item.id === 'pending' && stats.open ? ` ${stats.open}` : ''}${item.id === 'handled' && stats.handled ? ` ${stats.handled}` : ''}
            </button>
          `)}
        </div>
        <div class="list-toolbar"><span>${data?.total ?? items.length} 条${group === 'pending' ? ' · 优先处理未结案' : ''}</span></div>
        ${items.length
          ? html`<div class="admin-reports">${items.map(
              (report) => html`
                <article class="admin-report">
                  <header>
                    <span class="tag ${reportStatusTag(report.status)}">${reportStatusLabel(report.status)}</span>
                    <strong>${report.reason || '未填写原因'}</strong>
                    <em>${formatTime(report.created_at || report.createdAt)}</em>
                  </header>
                  <p>${reportTargetSummary(report)}</p>
                  ${report.note ? html`<p class="admin-report__note">补充：${report.note}</p>` : ''}
                  <footer>
                    <span>举报人：${report.reporter_name || '匿名'}</span>
                    ${report.relatedCount > 1 ? html`<span>同帖 ${report.relatedCount} 条</span>` : ''}
                    <button type="button" data-report-open="${report.id}">查看详情与处理</button>
                  </footer>
                </article>
              `
            )}</div>`
          : html`<div class="state-block"><div class="state-block__icon">${icon('shield')}</div><h3>没有举报</h3><p>${emptyText}</p></div>`}
        ${(data?.page > 1 || data?.hasMore)
          ? html`<div class="admin-pager">
              <button class="btn btn--ghost btn--sm" type="button" data-report-prev ${data?.page > 1 ? '' : 'disabled'}>上一页</button>
              <span>第 ${data?.page || 1} 页</span>
              <button class="btn btn--ghost btn--sm" type="button" data-report-next ${data?.hasMore ? '' : 'disabled'}>下一页</button>
            </div>`
          : ''}
      `;
    }

    async function openReport(reportId) {
      let detail;
      try {
        detail = await api.admin.report(reportId);
      } catch (error) {
        toast(error.message || '举报详情加载失败', 'err');
        return;
      }
      const report = detail.report || {};
      const post = report.post;
      const open = report.status === 'pending' || report.status === 'processing';
      const handled = !open;
      openSheet({
        title: '举报详情',
        sub: `${reportStatusLabel(report.status)} · ${formatTime(report.created_at)}`,
        content: html`
          <section class="admin-report-detail">
            <div class="admin-report-detail__head">
              <span class="tag ${reportStatusTag(report.status)}">${reportStatusLabel(report.status)}</span>
              <strong>${report.reason || '未填写原因'}</strong>
            </div>
            <dl class="admin-report-detail__facts">
              <div><dt>举报时间</dt><dd>${formatTime(report.created_at)}</dd></div>
              <div><dt>举报人</dt><dd>${report.reporter?.name || report.reporter_name || '匿名'}</dd></div>
              <div><dt>举报对象</dt><dd>${post ? `${post.author?.name || '未知作者'} 的帖子` : '内容已不存在'}</dd></div>
              ${report.note ? html`<div><dt>补充说明</dt><dd>${report.note}</dd></div>` : ''}
            </dl>
            ${post
              ? html`<div class="admin-report-detail__post">
                  <p class="admin-report-detail__label">被举报内容${post.deletedAt ? ' · 已删除' : ''}</p>
                  <p>${post.content || '（无正文）'}</p>
                  ${post.images?.length ? html`<div class="admin-report-detail__images">${post.images.slice(0, 3).map((src) => html`<img src="${src}" alt="被举报帖子图片" loading="lazy" />`)}</div>` : ''}
                  <small>${post.kind || '讨论'} · ${formatTime(post.createdAt)} · ${post.commentsCount || 0} 条评论</small>
                </div>`
              : html`<p class="page-footnote">原帖不存在，可能已被删除。</p>`}
            ${handled
              ? html`<div class="admin-report-detail__handled">
                  <p class="admin-report-detail__label">处理结果</p>
                  <p><b>${reportStatusLabel(report.status)}</b> · ${formatTime(report.handled_at)}</p>
                  <p>处理人：${report.handledByName || report.handled_by_name || report.handled_by || '未记录'}</p>
                  ${report.handle_action ? html`<p>动作：${reportActionLabel(report.handle_action)}</p>` : ''}
                  ${report.handle_note ? html`<p>说明：${report.handle_note}</p>` : ''}
                </div>`
              : html`<div class="admin-report-detail__handled">
                  <p class="admin-report-detail__label">处理说明</p>
                  <textarea class="textarea" data-report-detail-note maxlength="200" rows="2" placeholder="可选，会写入举报记录并显示在已处理列表"></textarea>
                  <div class="sheet-actions admin-report-detail__actions">
                    ${report.status === 'pending' ? html`<button class="btn btn--soft btn--sm" type="button" data-report-detail-action="processing">标记处理中</button>` : ''}
                    <button class="btn btn--ghost btn--sm" type="button" data-report-detail-action="resolve">标记已处理</button>
                    <button class="btn btn--ghost btn--sm" type="button" data-report-detail-action="reject">驳回举报</button>
                    <button class="btn btn--danger btn--sm" type="button" data-report-detail-action="delete-post">删除帖子并结案</button>
                  </div>
                </div>`}
          </section>
        `,
        onMount(body, close) {
          const note = qs('[data-report-detail-note]', body);
          const buttons = [...body.querySelectorAll('[data-report-detail-action]')];
          let pending = false;
          let armed = '';
          let disarmTimer = 0;
          buttons.forEach((button) => {
            const originalLabel = button.textContent;
            button.addEventListener('click', async () => {
              if (pending) return;
              const action = button.dataset.reportDetailAction;
              const risky = action === 'delete-post' || action === 'reject';
              if (risky && armed !== action) {
                armed = action;
                clearTimeout(disarmTimer);
                button.textContent = action === 'delete-post' ? '再点一次确认删除' : '再点一次确认驳回';
                disarmTimer = setTimeout(() => {
                  armed = '';
                  button.textContent = originalLabel;
                }, 4000);
                return;
              }
              clearTimeout(disarmTimer);
              pending = true;
              buttons.forEach((item) => { item.disabled = true; });
              try {
                const res = await api.admin.handleReport(report.id, { action, note: note?.value.trim() || '' });
                toast(res.already ? '状态已是最新' : action === 'delete-post' ? '已删除并结案' : '处理成功', 'ok');
                close();
                await load();
              } catch (error) {
                const conflict = error?.code === 'report_already_handled' || error?.code === 'report_state_conflict' || error?.status === 409;
                toast(error.message || '处理失败，举报仍保留原状态', conflict ? 'warn' : 'err');
                if (conflict) {
                  close();
                  await load();
                } else {
                  pending = false;
                  buttons.forEach((item) => { item.disabled = false; });
                }
              }
            });
          });
        }
      });
    }

    function renderDishes(data) {
      const items = data?.items || [];
      return html`
        <div class="list-toolbar"><span>${data?.total ?? items.length} 道菜</span><a class="btn btn--ghost btn--sm" href="/atlas" data-nav>去图鉴</a></div>
        <div class="admin-dishes">
          ${items.map(
            (dish) => html`
              <div class="admin-dish">
                <span><strong>${dish.name}</strong><em>${dish.id} · ${dish.cuisine || ''}${dish.overridden ? ' · 已自定义封面' : ''}</em></span>
                <div><button type="button" data-dish-image="${dish.id}">设封面</button>${dish.overridden ? html`<button type="button" data-dish-reset="${dish.id}">恢复</button>` : ''}</div>
              </div>
            `
          )}
        </div>
        ${data?.hasMore ? html`<p class="page-footnote">当前只显示第一页；更多请在网页端管理。</p>` : ''}
      `;
    }

    function renderSiteAI(data) {
      return html`
        <div class="state-block">
          <div class="state-block__icon">${icon('sparkles')}</div>
          <h3>站点 AI：只读状态</h3>
          <p>站点级 AI 的创建、密钥测试、启用与删除涉及全站配置，APP 端先只展示状态，避免在小屏上误操作。需要修改请使用网页端管理页。</p>
        </div>
        <div class="admin-services">
          <div><span>总开关</span><b>${data?.enabled ? '开启' : '关闭'}</b></div>
          <div><span>当前配置</span><b>${data?.activeName || data?.model || '未配置'}</b></div>
          <div><span>可用配置</span><b>${data?.total ?? '—'}</b></div>
        </div>
      `;
    }

    function bind() {
      qs('[data-probe]', root)?.addEventListener('click', async (event) => {
        const button = event.currentTarget;
        button.disabled = true;
        const host = qs('[data-probe-result]', root);
        host.innerHTML = html`<div class="notice notice--soft">${icon('refresh')}<span>正在探测 Epicure，最慢约 12 秒…</span></div>`.toString();
        try {
          const res = await api.admin.serviceHealth({ probe: true });
          host.innerHTML = html`<div class="notice ${res.epicure?.ok ? 'notice--ok' : 'notice--warn'}">${icon(res.epicure?.ok ? 'check' : 'alert')}<span>${res.epicure?.ok ? `Epicure 可用${res.epicure?.ms ? `，${res.epicure.ms} ms` : ''}` : res.epicure?.label || res.epicure?.category || 'Epicure 不可用'}</span></div>`.toString();
        } catch (error) {
          host.innerHTML = html`<div class="notice notice--warn">${icon('alert')}<span>${error.message || '探测失败'}</span></div>`.toString();
        } finally {
          button.disabled = false;
        }
      });

      qs('[data-post-status]', root)?.addEventListener('change', (event) => {
        state.status = event.target.value;
        load();
      });

      root.querySelectorAll('[data-delete-post]').forEach((button) => {
        button.addEventListener('click', async () => {
          const ok = await openConfirm({ title: '隐藏这条帖子', message: '内容会从广场列表移除，可在“已隐藏”里恢复。', confirmText: '隐藏', danger: true });
          if (!ok) return;
          try {
            await api.admin.deletePost(button.dataset.deletePost, 'APP 管理端隐藏');
            toast('已隐藏', 'ok');
            load();
          } catch (error) {
            toast(error.message || '操作失败', 'err');
          }
        });
      });
      root.querySelectorAll('[data-restore]').forEach((button) => {
        button.addEventListener('click', async () => {
          try {
            await api.admin.restorePost(button.dataset.restore);
            toast('已恢复', 'ok');
            load();
          } catch (error) {
            toast(error.message || '恢复失败', 'err');
          }
        });
      });
      root.querySelectorAll('[data-report-group]').forEach((button) => {
        button.addEventListener('click', () => {
          const group = button.dataset.reportGroup;
          if (group === state.reportGroup) return;
          state.reportGroup = group;
          state.reportPage = 1;
          load();
        });
      });
      root.querySelectorAll('[data-report-open]').forEach((button) => {
        button.addEventListener('click', () => {
          void openReport(button.dataset.reportOpen);
        });
      });
      qs('[data-report-prev]', root)?.addEventListener('click', () => {
        if (state.reportPage <= 1) return;
        state.reportPage -= 1;
        load();
      });
      qs('[data-report-next]', root)?.addEventListener('click', () => {
        if (!state.data?.hasMore) return;
        state.reportPage += 1;
        load();
      });
      root.querySelectorAll('[data-dish-image]').forEach((button) => {
        button.addEventListener('click', () => {
          openSheet({
            title: '设置菜品封面',
            sub: '只接受站内 /uploads/ 或 http(s) 图片地址',
            content: html`<div class="form"><label class="field"><span class="field__label">图片 URL</span><input class="input" data-dish-url placeholder="/uploads/xxx.jpg 或 https://…" /></label><button class="btn btn--primary btn--wide" type="button" data-dish-save>保存封面</button></div>`,
            onMount(body, close) {
              qs('[data-dish-save]', body).addEventListener('click', async () => {
                const url = qs('[data-dish-url]', body).value.trim();
                if (!url) return toast('先填图片地址', 'warn');
                try {
                  await api.admin.saveDish({ id: button.dataset.dishImage, url });
                  toast('封面已更新', 'ok');
                  close();
                  load();
                } catch (error) {
                  toast(error.message || '保存失败', 'err');
                }
              });
            }
          });
        });
      });
      root.querySelectorAll('[data-dish-reset]').forEach((button) => {
        button.addEventListener('click', async () => {
          try {
            await api.admin.resetDish(button.dataset.dishReset);
            toast('已恢复默认封面', 'ok');
            load();
          } catch (error) {
            toast(error.message || '恢复失败', 'err');
          }
        });
      });
    }

    async function load() {
      state.loading = true;
      state.error = '';
      paint();
      try {
        if (state.section === 'overview') state.data = await api.admin.overview();
        else if (state.section === 'posts') state.data = await api.admin.posts({ page: 1, pageSize: 10, status: state.status });
        else if (state.section === 'reports') state.data = await api.admin.reports({ group: state.reportGroup, page: state.reportPage, pageSize: 10 });
        else if (state.section === 'dishes') state.data = await api.admin.dishes({ page: 1, pageSize: 10 });
        else state.data = await api.admin.siteAi();
      } catch (error) {
        state.error = error.message || '管理数据加载失败';
      } finally {
        state.loading = false;
        paint();
      }
    }

    await load();
  }
};