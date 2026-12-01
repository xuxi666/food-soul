import { APP_NAME, APP_VERSION, API_BASE } from '../config.js';
import { html, icon, pageHeader } from '../lib/ui.js';

export default {
  title: '关于 · 食有灵',
  tab: 'profile',
  mount(root) {
    root.innerHTML = html`
      ${pageHeader({ title: '关于', sub: '食有灵 FOOD SOUL', back: true })}
      <section class="about-hero">
        <span class="about-seal">食</span>
        <span class="eyebrow">FOOD SOUL · ANDROID</span>
        <h1>${APP_NAME}</h1>
        <p>东方美学 × 现代科技。把中国菜的图鉴、风味、做法和人的讨论，放在一个能随身打开的入口里。</p>
        <small>v${APP_VERSION}${API_BASE ? ` · ${API_BASE}` : ' · 同源接口'}</small>
      </section>

      <section class="section">
        <div class="section-title"><div><h2>这是什么</h2><p>一个独立 APP，不是网页套壳</p></div></div>
        <div class="explain-list">
          <div><strong>独立前端</strong><p>APP 有自己的入口、路由、导航、样式、组件和构建目录；网页端的翻书、书签和桌面双页交互不被改动。</p></div>
          <div><strong>共用后端</strong><p>账号、菜品、菜系、味型、社区、评论、AI、Epicure 与上传都调用同一套服务端接口；不建立第二份用户数据库。</p></div>
          <div><strong>本机能力</strong><p>收藏、浏览历史和搜索记录保存在本机，界面明确标注未云同步。需要跨设备时应由后端补接口，而不是在客户端伪装。</p></div>
        </div>
      </section>

      <section class="section">
        <div class="section-title"><div><h2>内容与来源</h2><p>哪些是资料，哪些是生成</p></div></div>
        <div class="explain-list">
          <div><strong>菜品图鉴</strong><p>来自站内数据库，包含菜系、味型、食材、技法、历史与风味档案。</p></div>
          <div><strong>AI 推荐 / 菜谱 / 厨房</strong><p>使用账号自己配置的 OpenAI 兼容模型生成；页面会标注生成性质，不把估算当成确定事实。</p></div>
          <div><strong>Epicure 风味数据</strong><p>来自服务端连接的风味工具；不可用时明确报错，不用随机分数代替。</p></div>
          <div><strong>做菜视频</strong><p>只做公开平台检索与跳转，不下载、不转存、不绕过平台风控。</p></div>
        </div>
      </section>

      <section class="section">
        <div class="section-title"><div><h2>边界说明</h2><p>这些能力目前没有，就不写“有”</p></div></div>
        <div class="explain-list">
          <div><strong>账号资料编辑</strong><p>后端没有头像、简介和改昵称接口，APP 不提供假保存。</p></div>
          <div><strong>收藏 / 历史云同步</strong><p>后端没有对应数据表，APP 先做本机版本。</p></div>
          <div><strong>通知与全局用户搜索</strong><p>暂无服务端接口。</p></div>
          <div><strong>正式发布</strong><p>当前是调试包；正式包需要 HTTPS 接口与签名证书，不使用明文 HTTP。</p></div>
        </div>
      </section>

      <section class="about-foot">
        <span>${icon('leaf')} 好好吃饭，慢慢生活。</span>
        <p>菜品图片、音乐与视频版权归各自权利人；AI 生成内容仅供参考。</p>
      </section>
    `;
  }
};