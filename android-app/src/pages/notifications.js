import { html, icon, pageHeader } from '../lib/ui.js';

export default {
  title: '通知 · 食有灵',
  tab: 'profile',
  mount(root) {
    root.innerHTML = html`
      ${pageHeader({ title: '通知', sub: '站内通知尚未开放', back: true })}
      <div class="state-block">
        <div class="state-block__icon">${icon('bell')}</div>
        <h3>没有通知中心</h3>
        <p>后端目前没有通知、@ 提醒或回复提醒接口，APP 不会用本地假数据假装“有 3 条未读”。需要时应在服务端新增通知表与接口，而不是在客户端拼出来。</p>
        <a class="btn btn--primary btn--sm" href="/community" data-nav>去社区看看</a>
      </div>
      <section class="section">
        <div class="section-title"><div><h2>现在能收到的提醒</h2><p>只描述真实存在的机制</p></div></div>
        <div class="explain-list">
          <div><strong>系统权限</strong><p>APP 没有申请通知权限，也不会在后台推送。</p></div>
          <div><strong>账号动态</strong><p>点赞、评论、回复目前只写入帖子或菜品评论，不生成个人通知。</p></div>
          <div><strong>管理端</strong><p>管理员在“管理后台”查看举报与内容，不走通知中心。</p></div>
        </div>
      </section>
    `;
  }
};