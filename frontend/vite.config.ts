import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import tailwind from '@tailwindcss/vite'
import { createHash } from 'node:crypto'

export default defineConfig({
  plugins: [react(), tailwind(), {
    name: 'noted-offline-shell',
    generateBundle(_options, bundle) {
      this.emitFile({ type: 'asset', fileName: '.gitkeep', source: '' })
      const files = Object.keys(bundle).filter(name => name.startsWith('assets/'))
      const version = createHash('sha256').update(files.sort().join('\n')).digest('hex').slice(0, 12)
      this.emitFile({ type: 'asset', fileName: 'sw.js', source: `
const cacheName = 'noted-shell-${version}';
const files = ${JSON.stringify(['/app', '/icon.svg', ...files.map(name => '/' + name)])};
self.addEventListener('install', event => event.waitUntil(caches.open(cacheName).then(cache => cache.addAll(files))));
self.addEventListener('activate', event => event.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(key => key.startsWith('noted-shell-') && key !== cacheName).map(key => caches.delete(key))))));
self.addEventListener('fetch', event => {
  const url = new URL(event.request.url);
  if (event.request.method !== 'GET' || url.origin !== self.location.origin) return;
  if (event.request.mode === 'navigate' && url.pathname === '/app') {
    event.respondWith(fetch(event.request).catch(() => caches.open(cacheName).then(cache => cache.match('/app'))));
  } else if (url.pathname.startsWith('/assets/')) {
    event.respondWith(caches.open(cacheName).then(cache => cache.match(event.request)).then(response => response || fetch(event.request)));
  }
});` })
    },
  }],
  build: { outDir: '../webui/dist', emptyOutDir: true },
  server: { proxy: { '/api': 'http://localhost:8080' } },
})
