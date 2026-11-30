import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { pendencias, frasePendencias } from '../js/pendencias.js';
import * as calc from '../js/calc.js';
import * as calcRobo from '../supabase/functions/lembrete-robo/calc.js';

const ler = c => readFileSync(new URL(c, import.meta.url), 'utf8').replace(/\r\n/g, '\n');

test('robô de lembrete usa cópia igual de pendencias.js', () => {
  assert.equal(ler('../supabase/functions/lembrete-robo/pendencias.js'), ler('../js/pendencias.js'));
});

test('calc.js reduzido do robô tem as mesmas funções do hub', () => {
  const limpo = f => String(f).replace(/\/\/.*$/gm, '').replace(/\s+/g, ' ');
  for (const [nome, f] of Object.entries(calcRobo)) assert.equal(limpo(f), limpo(calc[nome]), nome);
});

test('pendências: atrasado, vence hoje, adesivo e orçamento sem valor', () => {
  const agora = Date.parse('2026-11-30T12:00:00Z'), hoje = '2026-11-30';
  const fichas = [
    { id: 'a', etapa: 'producao', prazo: '2026-11-28', itens: [], total_centavos: 100 },
    { id: 'b', etapa: 'arte', prazo: '2026-11-30', itens: [], total_centavos: 100 },
    { id: 'c', etapa: 'arte', itens: [{ nome: 'Adesivo vinil' }], pedido_em: '2026-11-20T12:00:00Z', total_centavos: 100 },
    { id: 'd', etapa: 'orcamento', total_centavos: 0 },
    { id: 'e', etapa: 'pronto', prazo: '2026-11-01', etapa_em: '2026-11-29T12:00:00Z', total_centavos: 100 }
  ];
  const l = pendencias({ fichas, cfg: { dias_adesivo: 3 }, naoLidas: 2, hoje, agora });
  assert.deepEqual(l.map(p => p.chave), ['naoLidas', 'adesivos', 'atrasados', 'venceHoje', 'orcSemValor']);
  assert.equal(l.find(p => p.chave === 'atrasados').href, '#pedido/a');
  assert.equal(frasePendencias(l), '2 mensagens sem ler, 1 adesivo pra mandar pra produção, 1 pedido atrasado, 1 pedido vence hoje e 1 orçamento pra montar');
  assert.ok(!frasePendencias(l).includes('\n'));
  assert.equal(pendencias({ fichas: [], hoje, agora }).length, 0);
});
