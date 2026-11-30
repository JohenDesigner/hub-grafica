import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, existsSync } from 'node:fs';

const ler = p => readFileSync(new URL(p, import.meta.url), 'utf8').replace(/\r\n/g, '\n');
const robos = readdirSync(new URL('../supabase/functions/', import.meta.url), { withFileTypes: true })
  .filter(d => d.isDirectory() && !d.name.startsWith('_')).map(d => d.name);

test('cada robô tem a cópia igual de instancia.ts (rode node instalar/copiar-compartilhado.mjs)', () => {
  const original = ler('../supabase/functions/_compartilhado/instancia.ts');
  for (const r of robos) {
    const usa = ['index.ts', 'ia.ts'].some(f => existsSync(new URL(`../supabase/functions/${r}/${f}`, import.meta.url)) && ler(`../supabase/functions/${r}/${f}`).includes('./instancia.ts'));
    if (usa) assert.equal(ler(`../supabase/functions/${r}/instancia.ts`), original, r);
  }
});

test('nenhum robô tem dados de cliente escritos no código', () => {
  for (const r of robos) for (const f of ['index.ts', 'ia.ts']) {
    const url = new URL(`../supabase/functions/${r}/${f}`, import.meta.url);
    if (!existsSync(url)) continue;
    const s = ler(`../supabase/functions/${r}/${f}`).split('\n').filter(l => !l.trim().startsWith('//')).join('\n');
    assert.doesNotMatch(s, /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/, `${r}/${f}: id de usuário`);
    assert.doesNotMatch(s, /\b\d{15,16}\b/, `${r}/${f}: id do WhatsApp`);
    assert.doesNotMatch(s, /johen/i, `${r}/${f}: nome do cliente`);
  }
});

test('estrutura do banco tem todas as tabelas que o hub usa', () => {
  const sql = ler('../supabase/estrutura.sql');
  for (const t of ['clientes', 'configuracoes', 'fichas', 'pagamentos', 'produtos', 'vendas_balcao', 'whatsapp_mensagens', 'push_inscricoes', 'robo_chave', 'robo_segredos', 'lembrete_envios', 'instancia'])
    assert.ok(sql.includes(`create table if not exists public.${t} (`), t);
  for (const f of ['wa_receber', 'site_pedido', 'site_ficha_para_comprovante', 'site_anotar_comprovante', 'checa_pagamento', 'marca_pedido', 'eh_dono'])
    assert.ok(sql.toLowerCase().includes(`function public.${f}(`), f);
  assert.doesNotMatch(sql, /50410c1d/, 'id da Johen não pode estar na estrutura');
});
