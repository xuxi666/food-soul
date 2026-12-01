import './styles/app.css';
import { startApp } from './app.js';

startApp().catch((error) => {
  console.error('[food-soul] startup failed', error);
  const root = document.getElementById('app');
  if (root) {
    root.innerHTML = `<div class="startup-error"><div class="brand-mark">食</div><h1>食有灵没有启动</h1><p>${String(
      error?.message || '未知错误'
    ).replace(/[<>&"]/g, '')}</p><button class="btn btn--primary" onclick="location.reload()">重新加载</button></div>`;
  }
  document.getElementById('boot')?.classList.add('is-off');
});