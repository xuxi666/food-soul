// 生产模式：静态托管 dist + /api（无需 express）
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { handleApi } from './api.mjs';
import { sendAppApk } from './app-release.mjs';
import { SERVER_CONFIG } from './config.mjs';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const dist = path.join(root, 'dist');
const publicDir = path.join(root, 'public');
const port = SERVER_CONFIG.port;

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.svg': 'image/svg+xml',
  '.woff2': 'font/woff2',
  '.mp4': 'video/mp4',
  '.mp3': 'audio/mpeg',
  '.m4a': 'audio/mp4',
  '.ogg': 'audio/ogg',
  '.wav': 'audio/wav',
};

/**
 * 静态资源处理。
 * 注意：decodeURIComponent 遇到畸形百分号编码会抛 URIError，
 * 之前未捕获会直接杀掉进程（表现为整站 502），这里改为 400。
 */
function handleStatic(req, res) {
  // APK 是二进制响应，不走 JSON 的 handleApi；更新清单仍由 /api/app/version 提供。
  let urlPath = '';
  try {
    urlPath = new URL(req.url, 'http://localhost').pathname;
  } catch {
    /* 交给下面的 400 处理 */
  }
  if (urlPath === '/api/app/download' && (req.method === 'GET' || req.method === 'HEAD')) {
    return sendAppApk(req, res);
  }

  if (req.url.startsWith('/api/')) return handleApi(req, res);

  let decoded;
  try {
    decoded = decodeURIComponent(new URL(req.url, 'http://localhost').pathname);
  } catch {
    res.statusCode = 400;
    res.setHeader('Content-Type', 'text/plain; charset=utf-8');
    return res.end('Bad Request');
  }

  // 运行时写入 public/ 的资源：上传图、AI 补全菜品图、菜谱配图
  // 这些目录在构建之后才会产生文件，dist 里没有，必须直接读 public/
  // 只有带扩展名的 /dishes/xxx.jpg 才当静态资源；/dishes/mapo-tofu 是页面路由，要交给 SPA 回退
  const RUNTIME_PREFIXES = ['/uploads/'];
  const isDishAsset = decoded.startsWith('/dishes/') && /\.[a-z0-9]{2,5}$/i.test(decoded);
  if (RUNTIME_PREFIXES.some((p) => decoded.startsWith(p)) || isDishAsset) {
    const up = path.resolve(publicDir, '.' + decoded);
    if (up !== publicDir && !up.startsWith(publicDir + path.sep)) {
      res.statusCode = 403;
      return res.end('Forbidden');
    }
    if (fs.existsSync(up) && fs.statSync(up).isFile()) {
      res.setHeader('Content-Type', MIME[path.extname(up)] || 'application/octet-stream');
      res.setHeader('Cache-Control', 'public, max-age=86400');
      return fs.createReadStream(up).pipe(res);
    }
    res.statusCode = 404;
    return res.end('Not found');
  }

  // 静态资源：路径必须落在 dist 内，防目录穿越
  const filePath = path.resolve(dist, '.' + decoded);
  if (filePath !== dist && !filePath.startsWith(dist + path.sep)) {
    res.statusCode = 403;
    return res.end('Forbidden');
  }

  // SPA 路由回退
  if (!fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
    const fallback = path.join(dist, 'index.html');
    if (fs.existsSync(fallback)) {
      res.setHeader('Content-Type', MIME['.html']);
      res.setHeader('Cache-Control', 'no-store');
      return fs.createReadStream(fallback).pipe(res);
    }
    res.statusCode = 404;
    return res.end('Not found. Run `npm run build` first.');
  }
  res.setHeader('Content-Type', MIME[path.extname(filePath)] || 'application/octet-stream');
  res.setHeader('Cache-Control', path.extname(filePath) === '.html' ? 'no-store' : 'public, max-age=31536000, immutable');
  fs.createReadStream(filePath).pipe(res);
}

// 任何未捕获异常都不允许打挂进程：回 500 并记录，Nginx 不会因此变成 502
const server = http.createServer((req, res) => {
  const fail = (err) => {
    console.error('[server] %s %s -> 500 | %s', req.method, req.url, String(err?.stack || err).split('\n')[0]);
    if (!res.headersSent) {
      res.statusCode = 500;
      res.setHeader('Content-Type', 'text/plain; charset=utf-8');
      res.end('Internal Server Error');
    } else {
      try { res.end(); } catch { /* noop */ }
    }
  };
  try {
    const out = handleStatic(req, res);
    if (out && typeof out.catch === 'function') out.catch(fail);
  } catch (err) {
    fail(err);
  }
});

server.listen(port, '127.0.0.1', () => {
  console.log(`食有灵 · FOOD SOUL → http://127.0.0.1:${port}`);
  console.log('AI: 用户级配置（每个账号使用自己的 Base URL / 模型 / API Key）');
  console.log('DB: data/foodsoul.db（用户、会话、加密后的 AI 配置）');
});
