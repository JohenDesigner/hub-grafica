// Abre o app gerado para o cliente de teste (saida/oficina-teste) ligado ao Supabase do PC e confere, como uma pessoa:
// login do dono, nome do app, etapas do ramo (oficina), pedido do site aparecendo, criar cliente e orçamento, virar pedido.
import { chromium } from 'playwright';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';

const RAIZ = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const cliente = JSON.parse(fs.readFileSync(path.join(RAIZ, 'clientes', 'teste-local.json'), 'utf8'));
const PASTA = path.join(RAIZ, 'saida', cliente.id);
const TIPOS = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.webp': 'image/webp', '.png': 'image/png', '.svg': 'image/svg+xml' };
const servidor = http.createServer((req, res) => {
  const p = path.join(PASTA, decodeURIComponent(new URL(req.url, 'http://x').pathname.replace(/\/$/, '/index.html')));
  fs.readFile(p, (e, d) => { if (e) { res.writeHead(404); res.end(); return; } res.writeHead(200, { 'Content-Type': TIPOS[path.extname(p)] || 'application/octet-stream' }); res.end(d); });
}).listen(0);
const BASE = `http://localhost:${servidor.address().port}/`;
// cada rodada: etapas voltam ao padrão do ramo e entra um pedido novo do site
const psql = q => execFileSync('docker', ['exec', '-i', 'supabase_db_hub-teste-local', 'psql', '-U', 'postgres', '-d', 'postgres', '-tA', '-c', q], { encoding: 'utf8' }).trim();
psql("update configuracoes set dados = dados - 'etapas_ocultas' - 'etapas_nomes'");
const NOME = 'Ana Site ' + Date.now().toString().slice(-5);
const ped = await fetch('http://127.0.0.1:54321/functions/v1/site-pedido', { method: 'POST', headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ nome: NOME, whatsapp: '119' + Date.now().toString().slice(-8), itens: [{ c: 'servicos', id: 'rev', nome: 'Revisão completa', qtd: 1, total: 350 }] }) }).then(r => r.json());
if (!ped.numero) throw new Error('site-pedido não respondeu (os robôs estão rodando? npx supabase functions serve)');
let ok = 0, falhas = 0;
const conferir = (c, n, extra = '') => { if (c) { ok++; console.log('  ok   ', n); } else { falhas++; console.log('  FALHA', n, extra); } };

const nav = await chromium.launch({ executablePath: process.env.CHROME || undefined });
const pg = await nav.newPage({ viewport: { width: 420, height: 900 } });
const erros = [];
pg.on('pageerror', e => erros.push(e.message));
try {
  await pg.goto(BASE);
  await pg.fill('#form-login [name=email]', cliente.dono.email);
  await pg.fill('#form-login [name=senha]', cliente.dono.senha_inicial);
  await pg.click('#form-login [type=submit]');
  await pg.waitForSelector('#nav:not([hidden])', { timeout: 20000 });
  conferir(true, 'dono entra no hub dele');
  conferir((await pg.title()).includes('Hub Oficina do Zé'), 'nome do app é o do cliente', await pg.title());

  await pg.goto(BASE + '#pedidos/orcamento'); await pg.waitForSelector('#pd-lista');
  await pg.waitForTimeout(800);
  const lista = await pg.textContent('#pd-lista');
  conferir(lista.includes(NOME) && /Carlos Cliente/.test(lista), 'pedido do site e conversa do WhatsApp aparecem nos orçamentos', lista.slice(0, 200));

  // abre o pedido do site e vira pedido sem sinal: na oficina vai pra "Diagnóstico"
  await pg.click(`#pd-lista .lista-item:has-text("${NOME}")`);
  await pg.waitForSelector('.trilha');
  const trilha = await pg.textContent('.cartao .sub:has-text("›")');
  conferir(/Diagnóstico/.test(trilha) && /Aguardando peça/.test(trilha) && /Em serviço/.test(trilha), 'etapas com os nomes da oficina', trilha);
  await pg.click('button:has-text("Avançar para")');
  await pg.waitForTimeout(800);
  const etapa = await pg.textContent('.cartao .etapa');
  conferir(/Aprovado pelo cliente|Diagnóstico/.test(etapa), 'avançar etapa grava e mostra o nome do ramo', etapa);

  await pg.goto(BASE + '#configuracoes'); await pg.waitForSelector('#cfg-ramo');
  conferir(await pg.inputValue('#cfg-ramo') === 'oficina', 'Configurações mostram o ramo oficina');
  conferir(await pg.inputValue('[name=nome]') === 'Oficina do Zé', 'dados do negócio vieram do instalador');
  // esconde "Aguardando peça" e confere que some da trilha
  await pg.uncheck('[name=usa_aprovacao]');
  await pg.click('#f-cfg [type=submit]');
  await pg.waitForTimeout(800);
  await pg.goto(BASE + '#pedidos/pedidos'); await pg.waitForSelector('#pd-lista');
  await pg.click(`#pd-lista .lista-item:has-text("${NOME}")`); await pg.waitForSelector('.trilha');
  const trilha2 = await pg.textContent('.cartao .sub:has-text("›")');
  conferir(!/Aguardando peça/.test(trilha2), 'etapa desmarcada some do pedido', trilha2);
  await pg.screenshot({ path: path.join(RAIZ, 'tests', 'prints', 'cliente-oficina-pedido.png'), fullPage: true });
  conferir(!erros.length, 'sem erros na página', erros.join(' | '));
} catch (e) { falhas++; console.log('ERRO', e.message); await pg.screenshot({ path: path.join(RAIZ, 'tests', 'prints', 'cliente-oficina-erro.png'), fullPage: true }).catch(() => {}); }
await nav.close(); servidor.close();
console.log(`\n${ok}/${ok + falhas} verificações passaram`);
process.exit(falhas ? 1 : 0);
