// Guarda os arquivos do app para abrir sem internet. Dados (Supabase) e catálogo do site não passam por aqui.
const VERSAO = 'hub-v44';
const ARQUIVOS = [
  './', 'index.html', 'manifest.json', 'css/app.css',
  'img/logo-icone.webp', 'img/logo-wordmark.webp', 'icons/icon-192.png', 'icons/icon-512.png',
  'vendor/supabase.js', 'vendor/jspdf.umd.min.js', 'vendor/xlsx.full.min.js',
  'js/app.js', 'js/calc.js', 'js/catalogo.js', 'js/cnpj.js', 'js/config.js', 'js/conflito.js', 'js/db.js', 'js/exportar.js',
  'js/formato.js', 'js/grafico.js', 'js/lembrete.js', 'js/pdf.js', 'js/pendencias.js', 'js/registros.js', 'js/resumo.js', 'js/rotas.js', 'js/ui.js', 'js/whatsapp.js',
  'js/telas/clientes.js', 'js/telas/historico.js', 'js/telas/conversas.js', 'js/telas/desempenho.js', 'js/telas/balcao.js', 'js/telas/configuracoes.js', 'js/telas/inicio.js', 'js/telas/orcamento.js',
  'js/telas/pedidos.js', 'js/telas/produtos.js', 'js/telas/receber.js'
];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(VERSAO).then(c => c.addAll(ARQUIVOS)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== VERSAO).map(k => caches.delete(k)))).then(() => self.clients.claim()));
});

self.addEventListener('fetch', e => {
  const req = e.request;
  const url = new URL(req.url);
  if (req.method !== 'GET' || url.origin !== location.origin) return;   // Supabase, catálogo e fontes vão direto
  // rede primeiro (pega versão nova), cache se estiver sem internet
  e.respondWith(
    fetch(req).then(r => {
      if (r.ok) { const copia = r.clone(); caches.open(VERSAO).then(c => c.put(req, copia)); }
      return r;
    }).catch(() => caches.match(req, { ignoreSearch: true }).then(r => r || (req.mode === 'navigate' ? caches.match('index.html') : undefined)))
  );
});

// Lembrete do hub (robô lembrete-robo, 9h e 15h): mostra a notificação e, ao tocar, abre o hub na tela certa.
self.addEventListener('push', e => {
  let d = {};
  try { d = e.data ? e.data.json() : {}; } catch { d = { body: e.data?.text() }; }
  e.waitUntil(self.registration.showNotification(d.title || 'Hub Johen', {
    body: d.body || '', icon: 'icons/icon-192.png', badge: 'icons/icon-192.png', tag: 'lembrete-hub', renotify: true,
    data: { url: d.url || './#inicio' }
  }));
});

self.addEventListener('notificationclick', e => {
  e.notification.close();
  const url = new URL(e.notification.data?.url || './#inicio', self.registration.scope).href;
  e.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(janelas => {
    const aberta = janelas.find(j => j.url.startsWith(self.registration.scope));
    if (aberta) return aberta.focus().then(j => j.navigate ? j.navigate(url) : j);
    return self.clients.openWindow(url);
  }));
});
