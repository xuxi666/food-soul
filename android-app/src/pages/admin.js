import { openAuthSheet, refreshAuth } from '../components/auth.js';
import { api } from '../lib/api.js';
import { currentUser, isAdmin } from '../lib/store.js';
import { formatTime, html, icon, openConfirm, openSheet, pageHeader, qs, toast } from '../lib/ui.js';
import { addBackInterceptor, getCurrentPath, removeBackInterceptor } from '../router.js';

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

    /**
     * 管理后台是「我的」下的独立工作区，不参与管理标签自身的返回历史。
     * 顶栏返回、Android 返回键和侧滑都先经过 router 的 back interceptor，
     * 这里统一清空管理后台的栈并回到「我的」根页面。
     */
    const adminBackInterceptor = () => {
      // 用路由当前路径而不是 location：Android 侧滑已经先改了 history.location，
      // 但路由栈顶仍停在管理后台，必须继续由这里统一返回「我的」。
      // 同时，被取消的 mount 若残留监听器，也不会误伤普通页面。
      if (!String(getCurrentPath() || '').startsWith('/admin')) return false;
      ctx.navigate('/profile');
      return true;
    };
    addBackInterceptor(adminBackInterceptor);
    const adminLifecycle = {
      onShow() {
        // 页面被路由缓存后重新展示时，重新挂上本次页面实例的返回拦截器。
        addBackInterceptor(adminBackInterceptor);
      },
      onLeave() {
        removeBackInterceptor(adminBackInterceptor);
      }
    };

    if (!currentUser() || !isAdmin()) {
      root.innerHTML = html`
        ${pageHeader({ title: '管理后台', back: true })}
        <div class="state-block"><div class="state-block__icon">${icon('shield')}</div><h3>${currentUser() ? '当前账号不是管理员' : '请先登录管理员账号'}</h3><p>管理员身份由服务端根据会话与环境变量判定；APP 不内置管理员邮箱或口令。</p>${currentUser() ? html`<a class="btn btn--ghost btn--sm" href="/profile" data-nav>回到我的</a>` : html`<button class="btn btn--primary btn--sm" type="button" data-login>去登录</button>`}</div>
      `;
      qs('[data-login]', root)?.addEventListener('click', () => openAuthSheet({ message: '登录管理员账号后进入。' }));
      return adminLifecycle;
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

    const AI_PROVIDER_FALLBACK = [
      { id: 'deepseek', label: 'DeepSeek', baseUrl: 'https://api.deepseek.com/v1', hint: '例如 deepseek-v4-flash' },
      { id: 'zhipu', label: '智谱 AI', baseUrl: 'https://open.bigmodel.cn/api/paas/v4', hint: '例如 glm-4-flash' },
      {
        id: 'volcengine',
        label: '火山引擎（豆包）',
        baseUrl: 'https://ark.cn-beijing.volces.com/api/v3',
        hint: '方舟接入点 ID / 模型 ID'
      },
      { id: 'custom', label: '自定义（OpenAI 兼容）', baseUrl: '', hint: '服务商文档中的模型 ID' }
    ];

    function aiProviderMeta(providers, id) {
      const list = Array.isArray(providers) && providers.length ? providers : AI_PROVIDER_FALLBACK;
      return list.find((item) => item.id === id) || AI_PROVIDER_FALLBACK[AI_PROVIDER_FALLBACK.length - 1];
    }

    function aiHealth(profiles, master, active) {
      if (!master?.encryptionReady) return { label: '配置异常', tone: 'brand' };
      if (!profiles.length) return { label: '未配置', tone: 'gold' };
      if (!active) return { label: '未配置', tone: 'gold' };
      if (active.status === 'error' || !active.verified) return { label: '连接异常', tone: 'brand' };
      return { label: '正常', tone: 'sage' };
    }

    function aiProfileStatus(profile) {
      if (profile.status === 'error') return { label: '连接失败', tone: 'brand' };
      if (profile.verified) return { label: '已验证', tone: 'sage' };
      return { label: '未验证', tone: 'gold' };
    }

    function renderSiteAI(data) {
      const master = data?.master || {};
      const profiles = Array.isArray(data?.profiles) ? data.profiles : [];
      const active = profiles.find((profile) => profile.enabled) || profiles.find((profile) => profile.id === data?.activeId) || null;
      const health = aiHealth(profiles, master, active);
      const masterOn = Boolean(master.enabled);
      const canCreate = data?.canCreate !== false && profiles.length < (Number(data?.max) || 3);
      return html`
        <section class="admin-ai-hero ${masterOn ? 'is-on' : 'is-off'}">
          <div class="admin-ai-hero__top">
            <span class="tag ${masterOn ? 'tag--sage' : 'tag--gold'}">${masterOn ? '内置 AI 已启用' : '内置 AI 已关闭'}</span>
            <span class="tag tag--${health.tone}">${health.label}</span>
          </div>
          <div class="admin-ai-hero__title">
            <div>
              <p class="admin-ai-hero__eyebrow">SITE AI · 全站服务</p>
              <h2>${active?.name || '尚未选择 AI 配置'}</h2>
              <p>${active ? `${active.providerLabel || aiProviderMeta(data?.providers, active.provider).label} · ${active.model}` : '从下方配置中启用一套服务，即可为全站用户提供 AI 能力。'}</p>
            </div>
            <button class="admin-ai-master ${masterOn ? 'is-on' : ''}" type="button" role="switch" aria-checked="${masterOn ? 'true' : 'false'}" data-ai-master>
              <span>${masterOn ? '已开启' : '已关闭'}</span><i aria-hidden="true"></i>
            </button>
          </div>
          <div class="admin-ai-hero__facts">
            <div><span>当前模型</span><b>${active?.model || '—'}</b></div>
            <div><span>服务商</span><b>${active ? active.providerLabel || aiProviderMeta(data?.providers, active.provider).label : '—'}</b></div>
            <div><span>配置状态</span><b>${health.label}</b></div>
            <div><span>已有配置</span><b>${data?.count ?? profiles.length} / ${data?.max ?? 3}</b></div>
          </div>
          ${masterOn && !active
            ? html`<div class="notice notice--warn">${icon('alert')}<span>总开关已开启，但没有启用任何配置。请启用一套配置，或先关闭内置 AI。</span></div>`
            : ''}
          ${!master.encryptionReady
            ? html`<div class="notice notice--warn">${icon('lock')}<span>服务端缺少 AI_CONFIG_SECRET，当前无法保存或启用密钥。</span></div>`
            : ''}
        </section>

        <section class="section admin-ai-section">
          <div class="section-title">
            <div>
              <h2>AI 配置管理</h2>
              <p>新增、测试、切换和删除都会写入服务端；同一时间只启用一套全站配置。</p>
            </div>
            <button class="btn btn--gold btn--sm" type="button" data-ai-add ${canCreate ? '' : 'disabled'}>${icon('plus')} 新增 AI</button>
          </div>
          ${!canCreate
            ? html`<p class="page-footnote">最多保存 ${data?.max || 3} 套配置，请先删除不再使用的配置。</p>`
            : ''}
          ${profiles.length
            ? html`<div class="admin-ai-list">${profiles.map((profile) => {
                const provider = aiProviderMeta(data?.providers, profile.provider);
                const status = aiProfileStatus(profile);
                return html`
                  <article class="admin-ai-profile ${profile.enabled ? 'is-active' : ''}">
                    <header>
                      <div class="admin-ai-profile__title">
                        <strong>${profile.name}</strong>
                        <span>${profile.providerLabel || provider.label}</span>
                      </div>
                      <div class="admin-ai-profile__badges">
                        ${profile.enabled ? html`<span class="tag tag--sage">当前使用中</span>` : html`<span class="tag">未启用</span>`}
                        <span class="tag tag--${status.tone}">${status.label}</span>
                      </div>
                    </header>
                    <dl class="admin-ai-profile__meta">
                      <div><dt>模型 ID</dt><dd>${profile.model || '—'}</dd></div>
                      <div><dt>API 地址</dt><dd>${profile.baseUrl || '—'}</dd></div>
                      <div><dt>API Key</dt><dd>${profile.hasKey ? '已加密保存，不会回显' : '未保存'}</dd></div>
                      <div><dt>最近测试</dt><dd>${profile.lastTestedAt ? formatTime(profile.lastTestedAt) : profile.lastError ? '测试失败' : '尚未测试'}</dd></div>
                    </dl>
                    ${profile.lastError
                      ? html`<p class="admin-ai-profile__error">${icon('alert')}<span>${profile.lastError}</span></p>`
                      : ''}
                    ${profile.enabled && !masterOn
                      ? html`<p class="admin-ai-profile__hint">这套配置已选中，但全站总开关关闭，当前不会对外提供 AI 服务。</p>`
                      : ''}
                    <footer class="admin-ai-profile__actions">
                      <button class="btn btn--soft btn--sm" type="button" data-ai-test="${profile.id}">${icon('network')} 测试连接</button>
                      ${profile.enabled
                        ? ''
                        : html`<button class="btn btn--gold btn--sm" type="button" data-ai-enable="${profile.id}">${icon('check')} 切换到此配置</button>`}
                      <button class="btn btn--ghost btn--sm" type="button" data-ai-edit="${profile.id}">${icon('edit')} 编辑</button>
                      <button class="btn btn--danger btn--sm" type="button" data-ai-delete="${profile.id}">${icon('trash')} 删除</button>
                    </footer>
                  </article>
                `;
              })}</div>`
            : html`<div class="state-block"><div class="state-block__icon">${icon('sparkles')}</div><h3>还没有 AI 配置</h3><p>新增一套 DeepSeek、智谱、火山引擎或兼容 OpenAI 的服务，测试通过后即可启用。</p></div>`}
        </section>
      `;
    }

    function openSiteAiForm(profile = null) {
      const data = state.data || {};
      const providers = Array.isArray(data.providers) && data.providers.length ? data.providers : AI_PROVIDER_FALLBACK;
      const initial = profile || {};
      const initialProvider = providers.some((item) => item.id === initial.provider)
        ? initial.provider
        : providers[0]?.id || 'custom';
      const initialMeta = aiProviderMeta(providers, initialProvider);
      const isEdit = Boolean(profile);
      openSheet({
        title: isEdit ? '编辑 AI 配置' : '新增 AI 配置',
        sub: isEdit ? '留空 API Key 会保留原密钥' : '保存前会先真实连接测试一次',
        content: html`
          <form class="form admin-ai-form" data-ai-form novalidate>
            <label class="field">
              <span class="field__label">配置名称</span>
              <input class="input" data-ai-name maxlength="40" value="${initial.name || ''}" placeholder="例如 智谱主模型" autocomplete="off" />
            </label>
            <label class="field">
              <span class="field__label">服务商</span>
              <select class="select" data-ai-provider>
                ${providers.map((item) => html`<option value="${item.id}" ${item.id === initialProvider ? 'selected' : ''}>${item.label}</option>`)}
              </select>
            </label>
            <label class="field">
              <span class="field__label">API 地址</span>
              <input class="input" data-ai-base-url type="url" inputmode="url" value="${initial.baseUrl || (!isEdit ? initialMeta.baseUrl : '')}" placeholder="https://api.example.com/v1" autocomplete="off" />
            </label>
            <label class="field">
              <span class="field__label">模型名称</span>
              <input class="input" data-ai-model maxlength="120" value="${initial.model || ''}" placeholder="${initialMeta.hint || '服务商文档中的模型 ID'}" autocomplete="off" />
            </label>
            <label class="field">
              <span class="field__label">API Key</span>
              <input class="input" data-ai-key type="password" autocomplete="new-password" value="" placeholder="${isEdit && initial.hasKey ? '已保存，留空保持不变' : 'sk-…'}" />
            </label>
            <p class="admin-ai-form__result" data-ai-form-result></p>
            <div class="admin-ai-form__actions">
              <button class="btn btn--soft btn--sm" type="button" data-ai-form-test>${icon('network')} 测试连接</button>
              <button class="btn btn--primary btn--sm" type="button" data-ai-form-save>${icon('check')} 保存配置</button>
              <button class="btn btn--ghost btn--sm" type="button" data-ai-form-cancel>取消</button>
            </div>
          </form>
        `,
        onMount(body, close) {
          const form = qs('[data-ai-form]', body);
          const name = qs('[data-ai-name]', body);
          const provider = qs('[data-ai-provider]', body);
          const baseUrl = qs('[data-ai-base-url]', body);
          const model = qs('[data-ai-model]', body);
          const apiKey = qs('[data-ai-key]', body);
          const result = qs('[data-ai-form-result]', body);
          const testButton = qs('[data-ai-form-test]', body);
          const saveButton = qs('[data-ai-form-save]', body);
          const defaults = new Set(providers.map((item) => item.baseUrl).filter(Boolean));
          let busy = false;
          form.addEventListener('submit', (event) => event.preventDefault());

          const setResult = (message = '', tone = '') => {
            result.textContent = message;
            result.className = `admin-ai-form__result${tone ? ` is-${tone}` : ''}`;
          };
          const read = () => ({
            name: name.value.trim(),
            provider: provider.value,
            baseUrl: baseUrl.value.trim(),
            model: model.value.trim(),
            apiKey: apiKey.value.trim()
          });
          const validate = () => {
            const value = read();
            if (!value.name) return { error: '请填写配置名称' };
            if (!value.baseUrl) return { error: '请填写 API 地址' };
            if (!value.model) return { error: '请填写模型名称' };
            if (!value.apiKey && !isEdit) return { error: '请填写 API Key' };
            return { value };
          };
          const setBusy = (next) => {
            busy = next;
            testButton.disabled = next;
            saveButton.disabled = next;
            testButton.textContent = next ? '处理中…' : '测试连接';
            saveButton.textContent = next ? '处理中…' : '保存配置';
          };
          const applyProvider = (force = false) => {
            const meta = aiProviderMeta(providers, provider.value);
            if (force || !baseUrl.value.trim() || defaults.has(baseUrl.value.trim())) baseUrl.value = meta.baseUrl;
            model.placeholder = meta.hint || '服务商文档中的模型 ID';
          };
          provider.addEventListener('change', () => applyProvider(false));

          testButton.addEventListener('click', async () => {
            if (busy) return;
            const checked = validate();
            if (checked.error) {
              setResult(checked.error, 'err');
              return;
            }
            setBusy(true);
            setResult('正在真实连接并等待模型响应…');
            try {
              const payload = { ...checked.value };
              const res = isEdit
                ? await api.admin.testSiteAiProfile(profile.id, { ...payload, preview: true })
                : await api.admin.testSiteAiDraft(payload);
              setResult(`连接成功${res?.latency ? ` · ${res.latency} ms` : ''}`, 'ok');
              toast('连接测试通过', 'ok');
            } catch (error) {
              setResult(error.message || '连接失败，请检查地址、密钥和模型', 'err');
              toast(error.message || '连接失败', 'err');
            } finally {
              setBusy(false);
            }
          });

          saveButton.addEventListener('click', async () => {
            if (busy) return;
            const checked = validate();
            if (checked.error) {
              setResult(checked.error, 'err');
              return;
            }
            setBusy(true);
            setResult('正在保存配置…');
            try {
              const res = isEdit
                ? await api.admin.updateSiteAiProfile(profile.id, checked.value)
                : await api.admin.createSiteAiProfile(checked.value);
              const tested = res?.tested;
              if (tested && tested.ok === false) {
                toast(`已保存，但连接测试未通过：${tested.error || '请检查配置'}`, 'warn', 4200);
              } else {
                toast(isEdit ? 'AI 配置已保存' : 'AI 配置已新增', 'ok');
              }
              close();
              await refreshAuth();
              await load();
            } catch (error) {
              setResult(error.message || '保存失败', 'err');
            } finally {
              setBusy(false);
            }
          });

          qs('[data-ai-form-cancel]', body).addEventListener('click', () => close());
        }
      });
    }

    function bind() {
      qs('[data-ai-master]', root)?.addEventListener('click', async () => {
        const master = state.data?.master || {};
        const want = !master.enabled;
        const ok = await openConfirm({
          title: want ? '开启全站内置 AI' : '关闭全站内置 AI',
          message: want
            ? '开启后全站用户会使用当前启用的配置；服务端会先真实连接测试一次。已保存的其他配置不会受影响。'
            : '关闭后全站内置 AI 立即停止服务，已保存的配置和 API Key 会保留；重新开启即可恢复。',
          confirmText: want ? '确认开启' : '确认关闭',
          danger: !want
        });
        if (!ok) return;
        const button = qs('[data-ai-master]', root);
        if (button) button.disabled = true;
        try {
          await api.admin.setSiteAiMaster(want);
          toast(want ? '全站内置 AI 已开启' : '全站内置 AI 已关闭', 'ok');
          await refreshAuth();
          await load();
        } catch (error) {
          toast(error.message || '操作失败，AI 状态未改变', 'err', 3800);
          if (button) button.disabled = false;
        }
      });

      qs('[data-ai-add]', root)?.addEventListener('click', () => {
        const count = state.data?.count ?? 0;
        const max = state.data?.max ?? 3;
        if (count >= max) return toast(`最多保存 ${max} 套配置，请先删除不再使用的配置`, 'warn');
        openSiteAiForm();
      });

      root.querySelectorAll('[data-ai-edit]').forEach((button) => {
        button.addEventListener('click', () => {
          const profile = (state.data?.profiles || []).find((item) => item.id === button.dataset.aiEdit);
          if (profile) openSiteAiForm(profile);
        });
      });

      root.querySelectorAll('[data-ai-test]').forEach((button) => {
        button.addEventListener('click', async () => {
          if (button.disabled) return;
          button.disabled = true;
          button.textContent = '连接中…';
          try {
            const res = await api.admin.testSiteAiProfile(button.dataset.aiTest);
            toast(res?.latency ? `连接成功 · ${res.latency} ms` : '连接成功', 'ok');
          } catch (error) {
            toast(error.message || '连接失败', 'err', 3800);
          } finally {
            await load();
          }
        });
      });

      root.querySelectorAll('[data-ai-enable]').forEach((button) => {
        button.addEventListener('click', async () => {
          const profile = (state.data?.profiles || []).find((item) => item.id === button.dataset.aiEnable);
          if (!profile) return;
          const ok = await openConfirm({
            title: '切换全站 AI 配置',
            message: `将「${profile.name}」设为当前配置？服务端会先真实测试连接；成功后全站 AI 立即使用新配置，其他配置会保留。`,
            confirmText: '切换配置'
          });
          if (!ok) return;
          button.disabled = true;
          try {
            await api.admin.enableSiteAiProfile(profile.id);
            toast(state.data?.master?.enabled ? '已切换，当前 AI 立即使用新配置' : '已切换配置，总开关仍为关闭', 'ok');
            await refreshAuth();
            await load();
          } catch (error) {
            toast(error.message || '切换失败，仍使用原配置', 'err', 3800);
            button.disabled = false;
          }
        });
      });

      root.querySelectorAll('[data-ai-delete]').forEach((button) => {
        button.addEventListener('click', async () => {
          const profile = (state.data?.profiles || []).find((item) => item.id === button.dataset.aiDelete);
          if (!profile) return;
          const ok = await openConfirm({
            title: profile.enabled ? '删除当前使用的配置' : '删除 AI 配置',
            message: profile.enabled
              ? `「${profile.name}」正在被全站使用。删除前需要再次确认：配置会被移除，内置 AI 总开关会自动关闭，不会自动启用其他配置。`
              : `删除配置「${profile.name}」？此操作不可撤销，API Key 会一起删除。`,
            confirmText: '确认删除',
            danger: true
          });
          if (!ok) return;
          button.disabled = true;
          try {
            const res = await api.admin.deleteSiteAiProfile(profile.id);
            toast(res?.wasEnabled ? '配置已删除，内置 AI 已关闭' : 'AI 配置已删除', 'ok');
            await refreshAuth();
            await load();
          } catch (error) {
            toast(error.message || '删除失败，配置仍保留', 'err', 3800);
            button.disabled = false;
          }
        });
      });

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
    // 页面加载期间用户可能已经切到别的页面；此时 mount 不会再成为 currentModule，
    // 必须主动摘掉本次实例的拦截器，避免返回事件累积。
    if (!ctx.isCurrent()) removeBackInterceptor(adminBackInterceptor);
    return adminLifecycle;
  }
};