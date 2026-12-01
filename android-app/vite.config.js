import { defineConfig, loadEnv } from 'vite';

/**
 * APP 独立构建配置。
 * 与根目录网页 Vite 配置完全分离：不读取网页入口，不输出到网页 dist。
 */
export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), '');
  const target = String(env.VITE_PROXY_TARGET || 'http://115.29.162.117').replace(/\/$/, '');

  // /dishes 与 /community 既是静态资源目录，又是 APP 页面路由。
  // 浏览器直接打开页面时 Accept 含 text/html，应交给 Vite 的 SPA fallback；
  // <img>/<audio> 请求不带 text/html，才走正式站代理。
  const pageBypass = (req) => (String(req.headers.accept || '').includes('text/html') ? req.url : undefined);

  // 开发代理会把 Host 改写成正式站，但 Origin 仍是 127.0.0.1:5173，
  // 正式站的 sameOrigin() 会拒绝写请求。开发时移除 Origin/Referer；
  // 原生包本身不带 Origin，网页正式部署则保持同源校验。
  const stripDevOrigin = (proxy) => {
    proxy.on('proxyReq', (proxyReq) => {
      proxyReq.removeHeader('origin');
      proxyReq.removeHeader('referer');
    });
  };

  return {
    // Capacitor 通过 https://localhost 的本地服务器加载，不是 file://。
    // 用绝对 /assets 路径，WebView 在 /community/new 等深路径重载时不会把
    // 相对路径解析成 /community/assets/... 而白屏。
    base: '/',
    root: process.cwd(),
    publicDir: 'public',
    server: {
      host: '0.0.0.0',
      port: 5173,
      strictPort: true,
      // Windows 上编辑器原子写入会生成瞬时 tmpdir，默认 fs.watch 可能 EBUSY 崩溃。
      watch: { usePolling: true, interval: 500 },
      proxy: {
        // 浏览器开发/预览时，避免跨源；原生包内由 API_BASE 指向正式域名。
        '/api': { target, changeOrigin: true, secure: false, configure: stripDevOrigin },
        '/dishes': { target, changeOrigin: true, secure: false, bypass: pageBypass },
        '/photos': { target, changeOrigin: true, secure: false },
        '/uploads': { target, changeOrigin: true, secure: false },
        '/community': { target, changeOrigin: true, secure: false, bypass: pageBypass },
        '/music': { target, changeOrigin: true, secure: false },
        '/fonts': { target, changeOrigin: true, secure: false }
      }
    },
    preview: {
      host: '0.0.0.0',
      port: 4173,
      strictPort: true,
      proxy: {
        '/api': { target, changeOrigin: true, secure: false, configure: stripDevOrigin },
        '/dishes': { target, changeOrigin: true, secure: false, bypass: pageBypass },
        '/photos': { target, changeOrigin: true, secure: false },
        '/uploads': { target, changeOrigin: true, secure: false },
        '/community': { target, changeOrigin: true, secure: false, bypass: pageBypass },
        '/music': { target, changeOrigin: true, secure: false },
        '/fonts': { target, changeOrigin: true, secure: false }
      }
    },
    build: {
      outDir: 'dist',
      emptyOutDir: true,
      target: 'es2020',
      sourcemap: false,
      cssCodeSplit: true,
      chunkSizeWarningLimit: 900
    }
  };
});