// Testa os 9 robôs no Supabase de teste do PC (depois de: instalar.mjs clientes/teste-local.json --local
// e "npx supabase functions serve --env-file supabase/.env.teste --no-verify-jwt" na pasta hub-teste-local).
// Não fala com a Meta de verdade (token falso): confere que cada robô lê a instalação certa e faz a parte dele.
import { execFileSync } from 'node:child_process';
import { createHmac } from 'node:crypto';
import { join, resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { readFileSync } from 'node:fs';

const RAIZ = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const cliente = JSON.parse(readFileSync(join(RAIZ, 'clientes', 'teste-local.json'), 'utf8'));
const st = JSON.parse(execFileSync('npx supabase status -o json', { cwd: join(RAIZ, '..', 'hub-teste-local'), shell: true, encoding: 'utf8' }).replace(/^[^{]*/, ''));
const F = `${st.API_URL}/functions/v1`;
const psql = q => execFileSync('docker', ['exec', '-i', 'supabase_db_hub-teste-local', 'psql', '-U', 'postgres', '-d', 'postgres', '-tA', '-c', q], { encoding: 'utf8' }).trim();
const chaveRobo = psql('select chave from robo_chave limit 1');
const verify = psql("select valor from instancia where chave = 'verify_token'");
let ok = 0, falhas = 0;
const conferir = (cond, nome, extra = '') => { if (cond) { ok++; console.log('  ok   ', nome); } else { falhas++; console.log('  FALHA', nome, extra); } };
const corpo = async r => { const t = await r.text(); try { return JSON.parse(t); } catch { return t; } };

// login do dono (pra robôs que exigem)
const login = await fetch(`${st.API_URL}/auth/v1/token?grant_type=password`, { method: 'POST', headers: { apikey: st.ANON_KEY, 'Content-Type': 'application/json' },
  body: JSON.stringify({ email: cliente.dono.email, password: cliente.dono.senha_inicial }) }).then(r => r.json());
const jwt = login.access_token;
conferir(!!jwt, 'login do dono criado pelo instalador funciona');
const comLogin = { Authorization: `Bearer ${jwt}`, apikey: st.ANON_KEY, 'Content-Type': 'application/json' };

console.log('WhatsApp (webhook)');
let r = await fetch(`${F}/whatsapp-webhook?hub.mode=subscribe&hub.verify_token=${verify}&hub.challenge=12345`);
conferir(r.status === 200 && (await r.text()) === '12345', 'verificação da Meta com o token da instalação');
r = await fetch(`${F}/whatsapp-webhook?hub.mode=subscribe&hub.verify_token=errado&hub.challenge=1`);
conferir(r.status === 403, 'token errado é recusado');
const msgId = 'wamid.teste' + Date.now();
const evento = JSON.stringify({ entry: [{ changes: [{ value: { contacts: [{ wa_id: '5511988887777', profile: { name: 'Carlos Cliente' } }],
  messages: [{ id: msgId, from: '5511988887777', type: 'text', text: { body: 'Quero orçar uma revisão' } }] } }] }] });
const assinatura = 'sha256=' + createHmac('sha256', 'segredo-teste').update(evento).digest('hex');
r = await fetch(`${F}/whatsapp-webhook`, { method: 'POST', headers: { 'x-hub-signature-256': assinatura, 'Content-Type': 'application/json' }, body: evento });
conferir(r.status === 200, 'mensagem assinada é aceita', r.status);
r = await fetch(`${F}/whatsapp-webhook`, { method: 'POST', headers: { 'x-hub-signature-256': 'sha256=00', 'Content-Type': 'application/json' }, body: evento });
conferir(r.status === 401, 'mensagem sem assinatura certa é recusada');
await new Promise(res => setTimeout(res, 1500));
conferir(psql(`select count(*) from whatsapp_mensagens where wa_msg_id = '${msgId}'`) === '1', 'mensagem guardada nas Conversas');
conferir(psql("select nome from clientes where whatsapp like '%98888-7777%' limit 1") === 'Carlos Cliente', 'cliente novo cadastrado sozinho');
conferir(psql(`select count(*) from fichas f join clientes c on c.id = f.cliente_id where c.nome = 'Carlos Cliente' and f.etapa = 'orcamento'`) >= '1', 'orçamento aberto pro cliente novo');

console.log('Pedido do site');
r = await fetch(`${F}/site-pedido`, { method: 'POST', headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ nome: 'Ana Site', whatsapp: '11977776666', itens: [{ c: 'servicos', id: 'rev', nome: 'Revisão completa', qtd: 1, total: 350 }], entrega: { modo: 'retirada' } }) });
const ped = await corpo(r);
conferir(r.status === 200 && ped.numero > 0, 'site cria o pedido no hub do cliente certo', JSON.stringify(ped));

console.log('Comprovante do site');
const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
const form = new FormData();
form.append('numero', String(ped.numero)); form.append('whatsapp', '11977776666');
form.append('arquivo', new Blob([Buffer.concat([png, Buffer.alloc(200)])], { type: 'image/png' }), 'comp.png');
r = await fetch(`${F}/site-comprovante`, { method: 'POST', body: form });
conferir(r.status === 200, 'comprovante guardado', JSON.stringify(await corpo(r)));

console.log('Robôs do agendador');
const robo = (nome, q = '') => fetch(`${F}/${nome}${q}`, { method: 'POST', headers: { 'x-robo-chave': chaveRobo, 'Content-Type': 'application/json' }, body: '{}' });
r = await robo('posvenda-robo'); let d = await corpo(r);
conferir(r.status === 200 && !d.erro, 'pós-venda roda', JSON.stringify(d).slice(0, 200));
r = await fetch(`${F}/posvenda-robo`, { method: 'POST', body: '{}' });
conferir(r.status === 403, 'pós-venda sem a chave dos robôs é recusado');
r = await robo('rastreio-robo'); d = await corpo(r);
conferir(r.status === 200 && /sem chave/.test(d.pulou || ''), 'rastreio sem chave do Melhor Envio só pula', JSON.stringify(d));
r = await robo('lembrete-robo', '?acao=forcar'); d = await corpo(r);
conferir(r.status === 200 && (d.pendencias > 0 || d.pulou), 'lembrete monta as pendências desta instalação', JSON.stringify(d).slice(0, 250));

console.log('Robôs que exigem login do dono');
r = await fetch(`${F}/whatsapp-ia`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
conferir(r.status === 403, 'IA sem login é recusada');
const cli = psql("select id from clientes where nome = 'Carlos Cliente' limit 1");
r = await fetch(`${F}/whatsapp-ia`, { method: 'POST', headers: comLogin, body: JSON.stringify({ cliente_id: cli }) }); d = await corpo(r);
conferir(d.erro === 'sem_chave', 'IA com login do dono chega até a OpenAI (sem chave no teste)', JSON.stringify(d));
r = await fetch(`${F}/whatsapp-enviar`, { method: 'POST', headers: comLogin, body: JSON.stringify({ cliente_id: cli, texto: 'oi' }) }); d = await corpo(r);
conferir(r.status === 502 && d.erro === 'meta', 'enviar mensagem chega até a Meta (token falso no teste)', JSON.stringify(d).slice(0, 150));
r = await fetch(`${F}/whatsapp-teste`, { headers: comLogin }); d = await corpo(r);
conferir(r.status === 200 && 'numero' in d, 'ferramenta do número oficial responde ao dono');
r = await fetch(`${F}/lembrete-robo?acao=teste`, { method: 'POST', headers: comLogin, body: '{}' }); d = await corpo(r);
conferir(r.status === 200 && 'push' in d, 'botão "mandar lembrete agora" do app funciona', JSON.stringify(d).slice(0, 200));

console.log(`\n${ok}/${ok + falhas} verificações passaram`);
process.exit(falhas ? 1 : 0);
