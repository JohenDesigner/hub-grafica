// INSTALADOR do hub para um cliente novo (um projeto Supabase por cliente).
//
//   node instalar/instalar.mjs clientes/padaria-ana.json            → instala/atualiza no Supabase do cliente (internet)
//   node instalar/instalar.mjs clientes/teste-local.json --local    → instala no Supabase de teste do PC (Docker)
//   node instalar/instalar.mjs clientes/padaria-ana.json --so-site  → só gera a pasta do site (app) do cliente
//
// O que ele faz, nesta ordem (pode rodar de novo quantas vezes quiser: nada é duplicado nem apagado):
//   1. banco: tabelas, regras de segurança, funções (supabase/estrutura.sql)
//   2. login do dono (e-mail e senha inicial do arquivo do cliente; se já existe, só confere)
//   3. dados da instalação: dono, WhatsApp oficial, origens do site, cupons, chave dos robôs, chave das notificações
//   4. configurações iniciais do negócio (só os campos que o cliente ainda não preencheu)
//   5. robôs (funções do Supabase) e segredos (token do WhatsApp, OpenAI, Melhor Envio), se informados
//   6. agendamentos dos robôs (pós-venda, rastreio, lembrete)
//   7. pasta do site do cliente em saida/<id>/ (é o que vai pro GitHub Pages dele)
//
// Precisa (modo internet): SUPABASE_ACCESS_TOKEN = token da conta Supabase DO CLIENTE
//   (supabase.com › Account › Access Tokens). Segredos opcionais no ambiente: WHATSAPP_TOKEN, WHATSAPP_APP_SECRET,
//   OPENAI_API_KEY, MELHOR_ENVIO_RASTREIO. Veja instalar/COMO-INSTALAR.md.
import { readFileSync, writeFileSync, mkdirSync, cpSync, rmSync, existsSync, readdirSync } from 'node:fs';
import { join, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';
import { randomBytes, webcrypto } from 'node:crypto';
import { aplicarIcones, estiloCores } from './temas.mjs';

const RAIZ = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const API = 'https://api.supabase.com/v1';
// robôs e se exigem login do Supabase na chamada (os públicos fazem a própria checagem)
export const ROBOS = {
  'whatsapp-webhook': false, 'whatsapp-enviar': true, 'whatsapp-ia': true, 'whatsapp-teste': true,
  'site-pedido': false, 'site-comprovante': false, 'posvenda-robo': false, 'rastreio-robo': false, 'lembrete-robo': false
};
// agendamentos: [nome, cron, robô, tempo máximo em ms]
export const AGENDA = [
  ['posvenda-robo', '*/15 * * * *', 'posvenda-robo', 30000],
  ['rastreio-robo', '7 */2 * * *', 'rastreio-robo', 60000],
  ['lembrete-robo', '0 * * * *', 'lembrete-robo', 30000]
];
// arquivos do app que vão pro site do cliente
const ARQ_SITE = ['index.html', 'manifest.json', 'sw.js', 'css', 'js', 'img', 'icons', 'vendor'];

const sql = s => `'${String(s).replace(/'/g, "''")}'`;
const passo = (n, t) => console.log(`\n[${n}] ${t}`);

export function lerCliente(caminho) {
  const c = JSON.parse(readFileSync(caminho, 'utf8'));
  const faltam = ['id', 'dono.email', 'negocio.nome'].filter(k => !k.split('.').reduce((o, p) => o?.[p], c));
  if (faltam.length) throw new Error('Faltam no arquivo do cliente: ' + faltam.join(', '));
  if (!/^[a-z0-9-]{2,40}$/.test(c.id)) throw new Error('id do cliente: só letras minúsculas, números e hífen (ex.: padaria-ana)');
  c.app = { nome: `Hub ${c.negocio.nome}`, chaveSessao: `hub-${c.id}-auth`, ...(c.app || {}) };
  c.whatsapp = c.whatsapp || {};
  return c;
}

// ---------- onde o banco está: Supabase de teste no PC (Docker) ou o do cliente (API da Supabase) ----------
function alvoLocal(c) {
  const container = c.local?.container || 'supabase_db_hub-teste-local';
  const status = JSON.parse(execFileSync('npx', ['supabase', 'status', '-o', 'json'], { cwd: c.local?.pasta || join(RAIZ, '..', 'hub-teste-local'), shell: true, encoding: 'utf8' }).replace(/^[^{]*/, ''));
  return {
    nome: 'Supabase de teste do PC',
    url: status.API_URL, chavePublica: status.PUBLISHABLE_KEY || status.ANON_KEY, chaveServico: status.SERVICE_ROLE_KEY,
    urlInterna: 'http://kong:8000', // como o banco (dentro do Docker) chama os robôs
    async sql(texto) {
      return execFileSync('docker', ['exec', '-i', container, 'psql', '-U', 'postgres', '-d', 'postgres', '-v', 'ON_ERROR_STOP=1', '-q', '-tA'],
        { input: texto, encoding: 'utf8', stdio: ['pipe', 'pipe', 'pipe'] });
    },
    async publicarRobos() { console.log('   (no PC os robôs rodam com: npx supabase functions serve, na pasta hub-teste-local)'); },
    async segredos() {}
  };
}

async function alvoRemoto(c) {
  const token = process.env.SUPABASE_ACCESS_TOKEN;
  if (!token) throw new Error('Falta SUPABASE_ACCESS_TOKEN (token da conta Supabase do cliente). Veja instalar/COMO-INSTALAR.md');
  const ref = c.supabase?.ref;
  if (!ref) throw new Error('Falta supabase.ref no arquivo do cliente (o código do projeto, ex.: abcdxyz…)');
  const api = async (caminho, init = {}) => {
    const r = await fetch(`${API}/projects/${ref}${caminho}`, { ...init, headers: { Authorization: `Bearer ${token}`, ...(init.body && !(init.body instanceof FormData) ? { 'Content-Type': 'application/json' } : {}), ...(init.headers || {}) } });
    const txt = await r.text();
    if (!r.ok) throw new Error(`Supabase ${caminho.split('?')[0]}: ${r.status} ${txt.slice(0, 300)}`);
    try { return JSON.parse(txt); } catch { return txt; }
  };
  const chaves = await api('/api-keys?reveal=true');
  const achar = (...nomes) => chaves.find(k => nomes.includes(k.name) || nomes.includes(k.type))?.api_key;
  const url = `https://${ref}.supabase.co`;
  return {
    nome: `Supabase do cliente (${ref})`, url, urlInterna: url,
    chavePublica: achar('publishable', 'anon'), chaveServico: achar('service_role', 'secret'),
    async sql(texto) { const r = await api('/database/query', { method: 'POST', body: JSON.stringify({ query: texto }) }); return Array.isArray(r) ? r.map(l => Object.values(l).join('|')).join('\n') : ''; },
    async publicarRobos() {
      for (const [robo, exigeLogin] of Object.entries(ROBOS)) {
        const pasta = join(RAIZ, 'supabase', 'functions', robo);
        const form = new FormData();
        form.append('metadata', JSON.stringify({ name: robo, entrypoint_path: 'index.ts', verify_jwt: exigeLogin }));
        for (const f of readdirSync(pasta)) form.append('file', new Blob([readFileSync(join(pasta, f))]), f);
        await api(`/functions/deploy?slug=${robo}`, { method: 'POST', body: form });
        console.log('   robô publicado:', robo);
      }
    },
    async segredos(lista) {
      const itens = Object.entries(lista).filter(([, v]) => v).map(([name, value]) => ({ name, value }));
      if (itens.length) { await api('/secrets', { method: 'POST', body: JSON.stringify(itens) }); console.log('   segredos gravados:', itens.map(i => i.name).join(', ')); }
      else console.log('   nenhum segredo informado (WhatsApp/IA/Melhor Envio ficam desligados até configurar)');
    }
  };
}

// chave das notificações (VAPID): par de chaves P-256; a privada fica só no banco (robo_segredos)
export async function gerarVapid() {
  const { subtle } = webcrypto;
  const k = await subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
  const publica = Buffer.from(await subtle.exportKey('raw', k.publicKey)).toString('base64url');
  const jwk = JSON.stringify({ publicKey: await subtle.exportKey('jwk', k.publicKey), privateKey: await subtle.exportKey('jwk', k.privateKey) });
  return { publica, jwk };
}

async function criarDono(alvo, c) {
  const h = { apikey: alvo.chaveServico, Authorization: `Bearer ${alvo.chaveServico}`, 'Content-Type': 'application/json' };
  const r = await fetch(`${alvo.url}/auth/v1/admin/users`, { method: 'POST', headers: h,
    body: JSON.stringify({ email: c.dono.email, password: c.dono.senha_inicial || randomBytes(9).toString('base64url'), email_confirm: true }) });
  const d = await r.json().catch(() => ({}));
  if (r.ok) return { id: d.id, novo: true };
  // já existe: procura pelo e-mail
  const l = await fetch(`${alvo.url}/auth/v1/admin/users?per_page=1000`, { headers: h }).then(x => x.json());
  const u = (l.users || []).find(x => x.email?.toLowerCase() === c.dono.email.toLowerCase());
  if (!u) throw new Error('Não deu pra criar o login do dono: ' + JSON.stringify(d).slice(0, 200));
  return { id: u.id, novo: false };
}

// pasta do site do cliente: o app igual pra todos + config.js e nome do app dele
export function gerarSite(c, chavePublica, urlSupabase, vapidPublica) {
  const saida = join(RAIZ, 'saida', c.id);
  rmSync(saida, { recursive: true, force: true });
  mkdirSync(saida, { recursive: true });
  for (const a of ARQ_SITE) cpSync(join(RAIZ, a), join(saida, a), { recursive: true });
  // logo/ícones próprios do cliente (opcional): pasta clientes/<id>/ com img/ e icons/
  const proprios = join(RAIZ, 'clientes', c.id);
  for (const d of ['img', 'icons']) if (existsSync(join(proprios, d))) cpSync(join(proprios, d), join(saida, d), { recursive: true });
  if (!existsSync(join(proprios, 'img'))) console.log(`   ATENÇÃO: sem logo própria. Coloque em clientes/${c.id}/img/ (logo-icone.webp e logo-wordmark.webp) e clientes/${c.id}/icons/ (icon-192.png e icon-512.png) e rode de novo; por enquanto ficou a logo padrão.`);
  const cfg = `// ARQUIVO DESTA INSTALAÇÃO (gerado pelo instalador em ${new Date().toISOString().slice(0, 10)} para "${c.id}"). Não edite à mão: mude clientes/${c.id}.json e rode o instalador.
export const SUPABASE_URL = ${JSON.stringify(urlSupabase)};
export const SUPABASE_ANON_KEY = ${JSON.stringify(chavePublica)};
export const APP = ${JSON.stringify(c.app)};
export const NEGOCIO_PADRAO = ${JSON.stringify({ ramo: 'grafica', ...c.negocio }, null, 2)};
`;
  writeFileSync(join(saida, 'js', 'config.js'), cfg);
  if (vapidPublica) {
    const p = join(saida, 'js', 'lembrete.js');
    writeFileSync(p, readFileSync(p, 'utf8').replace(/const CHAVE_PUBLICA = '[^']*';/, `const CHAVE_PUBLICA = '${vapidPublica}';`));
  }
  const man = JSON.parse(readFileSync(join(RAIZ, 'manifest.json'), 'utf8'));
  man.name = c.app.nome; man.short_name = c.app.nome.slice(0, 20); man.description = `Orçamentos, pedidos, clientes e valores a receber — ${c.negocio.nome}.`;
  if (c.app.cor) man.theme_color = c.app.cor;
  writeFileSync(join(saida, 'manifest.json'), JSON.stringify(man, null, 2));
  let html = readFileSync(join(RAIZ, 'index.html'), 'utf8')
    .replace(/<title>[^<]*<\/title>/, `<title>${c.app.nome}</title>`)
    .replace(/<h1 id="titulo">[^<]*<\/h1>/, `<h1 id="titulo">${c.app.nome}</h1>`)
    .replace(/<h2 id="login-titulo">[^<]*<\/h2>/, `<h2 id="login-titulo">${c.app.nome}</h2>`)
    .replace(/alt="[^"]*" class="login-logo"/, `alt="${c.negocio.nome}" class="login-logo"`);
  if (c.app.cor) html = html.replace(/<meta name="theme-color" content="[^"]*">/, `<meta name="theme-color" content="${c.app.cor}">`);
  // cor principal do cliente no app inteiro (botões, menu, destaques)
  // logo própria colorida: não inverte as cores no modo escuro (só a logo padrão, preta, precisa)
  const estilo = estiloCores(c.app) + (existsSync(join(proprios, 'img')) ? '@media (prefers-color-scheme:dark){.login-logo{filter:none}}' : '');
  if (estilo) html = html.replace('</head>', `<style>${estilo}</style>
</head>`);
  // desenhos do menu (ex.: app.icones = "clinica" → instrumentos médicos)
  html = aplicarIcones(html, c.app.icones);
  // sem WhatsApp oficial não chega conversa nenhuma: tira a aba Conversas do menu
  if (!c.whatsapp.phone_id) {
    html = html.replace(/\s*<a href="#conversas" data-rota="conversas">[\s\S]*?<\/a>/, '')
      .replace('</head>', '<style>@media (max-width:899px){.nav{grid-template-columns:repeat(6,1fr)}}</style>\n</head>');
  }
  writeFileSync(join(saida, 'index.html'), html);
  // cache do app separado por cliente
  const sw = join(saida, 'sw.js');
  writeFileSync(sw, readFileSync(sw, 'utf8').replace(/const VERSAO = '([^']*)';/, (_, v) => `const VERSAO = '${v}-${c.id}';`));
  return saida;
}

export async function instalar(caminho, { local = false, soSite = false } = {}) {
  const c = lerCliente(caminho);
  console.log(`Instalando o hub de "${c.negocio.nome}" (${c.id})`);
  if (soSite) {
    if (!c.supabase?.chave_publica || !(c.supabase?.url || c.supabase?.ref)) throw new Error('Pra gerar só o site, o arquivo do cliente precisa de supabase.ref (ou supabase.url) e supabase.chave_publica. Ou rode a instalação completa.');
    const s = gerarSite(c, c.supabase?.chave_publica || '', c.supabase?.url || `https://${c.supabase?.ref}.supabase.co`, c.vapid_publica);
    console.log('Site gerado em', s); return;
  }
  const alvo = local ? alvoLocal(c) : await alvoRemoto(c);
  console.log('Destino:', alvo.nome);

  passo(1, 'Banco: tabelas, segurança e funções');
  await alvo.sql(readFileSync(join(RAIZ, 'supabase', 'estrutura.sql'), 'utf8'));

  passo(2, 'Login do dono');
  const dono = await criarDono(alvo, c);
  console.log(dono.novo ? `   criado: ${c.dono.email}${c.dono.senha_inicial ? ' (senha inicial do arquivo do cliente)' : ' (senha aleatória: use "Esqueci a senha")'}` : `   já existia: ${c.dono.email}`);

  passo(3, 'Dados da instalação');
  const atual = Object.fromEntries((await alvo.sql('select chave, valor from instancia;')).trim().split('\n').filter(Boolean).map(l => l.split('|')));
  const vapid = atual._vapid_publica ? { publica: atual._vapid_publica } : await gerarVapid();
  const verify = c.whatsapp.verify_token || atual.verify_token || randomBytes(12).toString('hex');
  const valores = {
    dono: dono.id, phone_id: c.whatsapp.phone_id || '', waba_id: c.whatsapp.waba_id || '', verify_token: verify,
    site_origens: JSON.stringify(c.site_origens || []), cupons: JSON.stringify(c.cupons || {}), hub_url: c.hub_url || '',
    email: c.negocio.email || c.dono.email, _vapid_publica: vapid.publica
  };
  await alvo.sql(Object.entries(valores).map(([k, v]) => `insert into instancia (chave, valor) values (${sql(k)}, ${sql(v)}) on conflict (chave) do update set valor = excluded.valor;`).join('\n') +
    `\ninsert into robo_chave (chave) select ${sql(randomBytes(24).toString('hex'))} where not exists (select 1 from robo_chave);` +
    (vapid.jwk ? `\ninsert into robo_segredos (nome, valor) values ('vapid', ${sql(vapid.jwk)}) on conflict (nome) do nothing;` : ''));
  console.log('   ok (token de verificação do webhook do WhatsApp:', verify + ')');

  passo(4, 'Configurações iniciais do negócio (o que o cliente já salvou não muda)');
  await alvo.sql(`insert into configuracoes (user_id, dados) values (${sql(dono.id)}, ${sql(JSON.stringify({ ramo: 'grafica', ...c.negocio }))}::jsonb)
    on conflict (user_id) do update set dados = excluded.dados || configuracoes.dados;`);

  passo(5, 'Robôs e segredos');
  await alvo.publicarRobos();
  await alvo.segredos({ WHATSAPP_TOKEN: process.env.WHATSAPP_TOKEN, WHATSAPP_APP_SECRET: process.env.WHATSAPP_APP_SECRET, OPENAI_API_KEY: process.env.OPENAI_API_KEY, MELHOR_ENVIO_RASTREIO: process.env.MELHOR_ENVIO_RASTREIO });

  passo(6, 'Agendamentos dos robôs');
  await alvo.sql(AGENDA.map(([nome, quando, robo, ms]) => `select cron.schedule(${sql(nome)}, ${sql(quando)}, $cron$
  select net.http_post(url := ${sql(`${alvo.urlInterna}/functions/v1/${robo}`)},
    headers := jsonb_build_object('x-robo-chave', (select chave from public.robo_chave limit 1), 'Content-Type', 'application/json'),
    body := '{}'::jsonb, timeout_milliseconds := ${ms});
$cron$);`).join('\n'));
  console.log('   ' + AGENDA.map(a => a[0]).join(', '));

  passo(7, 'Site do cliente');
  const saida = gerarSite(c, alvo.chavePublica, alvo.url, vapid.publica);
  console.log('   pasta pronta:', saida);
  console.log(`\nPronto. Próximo: publicar a pasta no GitHub Pages do cliente (veja instalar/COMO-INSTALAR.md).`);
  if (c.whatsapp.phone_id) console.log(`WhatsApp: na Meta, o webhook é ${alvo.url}/functions/v1/whatsapp-webhook com o token ${verify}`);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [arquivo, ...op] = process.argv.slice(2);
  if (!arquivo) { console.log('Uso: node instalar/instalar.mjs clientes/<cliente>.json [--local] [--so-site]'); process.exit(1); }
  instalar(arquivo, { local: op.includes('--local'), soSite: op.includes('--so-site') })
    .catch(e => { console.error('\nERRO:', e.message); process.exit(1); });
}
