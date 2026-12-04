// Cache each deployed revision as a complete, project-scoped app shell.
const scope = self.registration.scope;
const prefix = 'weekly-planner:' + scope + ':';
const cacheName = prefix + 'REVISION';
const files = ['index.html', 'app.js', 'styles.css', 'accounts.js', 'sync-config.js', 'workspace.css','workspace.js','domino.css','domino.js','community.js','about.js','assets/domino.png','assets/domino.ico','assets/brand.ttf'];
const assets = new Set(files.map(file => new URL(file, scope).href));
self.addEventListener('install', event => {
  event.waitUntil(caches.open(cacheName).then(cache => cache.addAll(files.map(file =>
    new Request(new URL(file, scope), {cache: 'reload'})
  ))));
});
self.addEventListener('activate', event => {
  event.waitUntil(caches.keys().then(keys => Promise.all(keys
    .filter(key => key.startsWith(prefix) && key !== cacheName)
    .map(key => caches.delete(key)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', event => {
  const url = new URL(event.request.url);
  url.search = '';
  const target = url.href === scope ? new URL('index.html', scope).href : url.href;
  if (event.request.method === 'GET' && assets.has(target)) {
    event.respondWith(caches.open(cacheName).then(async cache =>
      (await cache.match(target)) || fetch(event.request)));
  }
});
