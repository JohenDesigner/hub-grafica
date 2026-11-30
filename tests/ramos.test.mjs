import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ETAPAS, NOMES_ETAPA } from '../js/calc.js';
import { aplicarRamo, nomesEtapas, etapasUsadas, etapaAoVirarPedido, textoAprovacao, RAMOS, TODAS_ETAPAS } from '../js/ramos.js';

test('gráfica sem mudanças fica igual ao hub de sempre', () => {
  aplicarRamo({});
  assert.deepEqual(ETAPAS, TODAS_ETAPAS);
  assert.equal(NOMES_ETAPA.arte, 'Arte');
  assert.equal(etapaAoVirarPedido(false), 'arte');
  assert.equal(etapaAoVirarPedido(true), 'sinal');
  assert.equal(textoAprovacao({}), 'Pedir aprovação da arte');
});

test('oficina troca os nomes; nome escrito pelo cliente vale mais', () => {
  const cfg = { ramo: 'oficina', etapas_nomes: { producao: 'No elevador' } };
  const n = nomesEtapas(cfg);
  assert.equal(n.arte, 'Diagnóstico');
  assert.equal(n.producao, 'No elevador');
  aplicarRamo(cfg);
  assert.equal(NOMES_ETAPA.arte, 'Diagnóstico');
  assert.equal(textoAprovacao(cfg), 'Avisar o diagnóstico');
});

test('etapas escondidas saem da lista e o pedido novo pula pra próxima usada', () => {
  const cfg = { ramo: 'confeitaria', etapas_ocultas: ['arte', 'aprovacao', 'pronto'] }; // pronto não pode ser escondido
  assert.deepEqual(etapasUsadas(cfg), ['orcamento', 'sinal', 'producao', 'pronto', 'entregue']);
  aplicarRamo(cfg);
  assert.equal(etapaAoVirarPedido(false), 'producao');
  aplicarRamo({ etapas_ocultas: ['sinal'] });
  assert.equal(etapaAoVirarPedido(true), 'arte');
  aplicarRamo({}); // volta ao padrão pros outros testes
});

test('todo ramo tem nome e texto do botão de aprovação', () => {
  for (const [k, r] of Object.entries(RAMOS)) { assert.ok(r.nome, k); assert.ok(r.aprovacao, k); }
});
