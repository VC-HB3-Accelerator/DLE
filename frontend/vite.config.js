import { defineConfig } from 'vite';
import vue from '@vitejs/plugin-vue';
import Components from 'unplugin-vue-components/vite';
import { ElementPlusResolver } from 'unplugin-vue-components/resolvers';
import polyfillNode from 'rollup-plugin-polyfill-node';
import { fileURLToPath } from 'url';
import path, { dirname } from 'path';
import fs from 'fs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

// Служебные разделы ru не нужны публичным страницам — уходят в отдельный чанк (?locale-part=extra).
// keep — пути, которые публичные страницы всё же читают из ленивых разделов.
// Сами JSON не делим: их читают и пишут скрипты в frontend/scripts и тесты backend.
const LOCALE_SPLIT = {
  'ru.json': {
    lazy: ['smartcontracts', 'vds', 'dleContract', 'deployment', 'contacts'],
    keep: ['contacts.details.nav.chat', 'contacts.details.nav.profile'],
  },
  'settings.ru.json': { lazy: '*', keep: ['sidebarNotice.privacyLink'] },
  'deploy.ru.json': { lazy: '*', keep: [] },
};

function splitLocale(data, { lazy, keep }) {
  const lazyKeys = lazy === '*' ? Object.keys(data) : lazy;
  const core = { ...data };
  const extra = {};
  for (const key of lazyKeys) {
    if (!(key in data)) throw new Error(`[locale-split] нет раздела «${key}»`);
    extra[key] = data[key];
    delete core[key];
  }
  for (const keyPath of keep) {
    const parts = keyPath.split('.');
    let src = data;
    let dst = core;
    parts.forEach((part, i) => {
      if (src == null || !(part in src)) throw new Error(`[locale-split] нет ключа «${keyPath}»`);
      src = src[part];
      if (i === parts.length - 1) dst[part] = src;
      else dst = dst[part] ||= {};
    });
  }
  return { core, extra };
}

function localeSplitPlugin() {
  return {
    name: 'locale-split',
    enforce: 'pre',
    load(id) {
      const match = /^(.*\.json)\?locale-part=(core|extra)$/.exec(id);
      if (!match) return null;
      const [, file, part] = match;
      const spec = LOCALE_SPLIT[path.basename(file)];
      if (!spec) throw new Error(`[locale-split] нет правил для ${file}`);
      this.addWatchFile(file);
      const data = JSON.parse(fs.readFileSync(file, 'utf8'));
      // Возвращаем JSON-текст: в ESM его превращает штатный vite:json.
      return JSON.stringify(splitLocale(data, spec)[part]);
    },
  };
}

// Host `yarn dev`: имя dapp-backend не резолвится. По умолчанию — nginx :9000 (compose).
// Прямо в backend: VITE_API_PROXY=http://172.x.x.x:8000 или http://dapp-backend:8000 (из сети Docker).
const apiProxyTarget = process.env.VITE_API_PROXY || 'http://127.0.0.1:9000';

export default defineConfig(({ command }) => ({
  plugins: [
    localeSplitPlugin(),
    vue(),
    // Element Plus по требованию: в бандл попадают только используемые <el-*> и v-loading.
    // dirs: [] — свои компоненты не авто-регистрируем (импортируются явно).
    // Стили — целиком из element-plus/dist/index.css в main.js (ElMessage и др. импортируются вручную).
    Components({
      dirs: [],
      dts: false,
      resolvers: [ElementPlusResolver({ importStyle: false })],
    }),
    polyfillNode({
      include: ['buffer', 'process', 'util'],
    }),
  ],
  resolve: {
    alias: {
      '@': path.resolve(__dirname, 'src'),
      '@shared': path.resolve(__dirname, '../shared'),
      buffer: 'buffer/',
    },
  },
  define: {
    global: 'globalThis',
    'process.env': {},
  },
  esbuild: command === 'build'
    ? { drop: ['console', 'debugger'] }
    : {},
  build: {
    // Не печатать сотни gzip-строк — на VDS это рвёт SSH mid-build.
    reportCompressedSize: false,
    // shared/*.js — CommonJS (module.exports). Без этого Rollup не видит именные экспорты.
    commonjsOptions: {
      include: [/shared\//, /node_modules/],
    },
    rollupOptions: {
      plugins: [polyfillNode()],
      // Вход без хеша: готовые HTML карточек (1,5 млн+) ссылаются на /assets/app.js|app.css
      // и не переписываются после каждой сборки. nginx отдаёт эти два файла с no-cache.
      input: { app: path.resolve(__dirname, 'index.html') },
      output: {
        manualChunks: undefined,
        chunkFileNames: 'assets/[name]-[hash].js',
        entryFileNames: 'assets/[name].js',
        assetFileNames: (info) => ((info.names || [info.name]).includes('app.css')
          ? 'assets/app.css'
          : 'assets/[name]-[hash].[ext]'),
      },
    },
    chunkSizeWarningLimit: 1000,
  },
  optimizeDeps: {
    esbuildOptions: {
      loader: {
        '.js': 'jsx',
      },
    },
  },
  server: {
    port: 5173,
    host: '0.0.0.0',
    allowedHosts: ['dapp-frontend', 'localhost', '127.0.0.1', 'hb3-accelerator.com'],
    force: true,
    proxy: {
      '/webssh-agent': {
        target: 'http://127.0.0.1:3000',
        changeOrigin: true,
        ws: true,
        rewrite: (path) => path.replace(/^\/webssh-agent/, '') || '/',
      },
      '/api': {
        target: apiProxyTarget,
        changeOrigin: true,
        secure: false,
        credentials: true,
        rewrite: (path) => path,
        ws: true,
      },
      '/compile-contracts': {
        target: apiProxyTarget,
        changeOrigin: true,
        secure: false,
        credentials: true,
        rewrite: (path) => path,
      },
      '/v': {
        target: apiProxyTarget,
        changeOrigin: true,
        secure: false,
      },
      '/ws': {
        target: apiProxyTarget,
        ws: true,
        changeOrigin: true,
        secure: false,
        credentials: true,
        rewrite: (path) => path,
        configure: (proxy, options) => {
          proxy.on('error', (err, req, res) => {
            // Игнорируем ошибки ECONNREFUSED при старте сервера - это нормально
            if (err.code === 'ECONNREFUSED' || err.message.includes('ECONNREFUSED')) {
              // Не логируем как ошибку - это нормальное поведение при рестарте сервера
              // Фронтенд автоматически переподключится
              return;
            }
            console.log('WebSocket proxy error:', err.message);
          });
          proxy.on('proxyReqWs', (proxyReq, req, socket) => {
            // Убираем избыточное логирование - это происходит слишком часто
            // console.log('WebSocket proxy request to:', req.url);
          });
          proxy.on('proxyResWs', (proxyRes, req, socket) => {
            // Убираем избыточное логирование
            // console.log('WebSocket proxy response:', proxyRes.statusCode);
          });
        }
      },
    },
    watch: {
      usePolling: true,
      interval: 1000,
      ignored: ['**/node_modules/**', '**/.git/**', '**/dist/**', '**/.idea/**', '**/.vscode/**']
    },
    hmr: false
  },
}));
