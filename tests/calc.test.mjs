import { test } from 'node:test';
import assert from 'node:assert/strict';
import { emCentavos, areaPeca, calcularItem, calcularFicha, saldoAberto, validarItem,
  validarPagamento, orcamentoVencido, somarDiasUteis } from '../js/calc.js';

test('emCentavos arredonda', () => {
  assert.equal(emCentavos(1.005), 101);
  assert.equal(emCentavos(45), 4500);
});
test('area de banner 100x60', () => assert.equal(areaPeca(100, 60), 0.6));
test('opção: 2 pacotes de 100 cartões couché 250g', () => {
  assert.equal(calcularItem({ tipo: 'opcoes', quantidade: 2, opcao: { label: '100 un.', preco: 76.5 }, acabamentos: [] }).centavos, 15300);
});
test('opção com caixinha: 2 canecas brancas', () => {
  assert.equal(calcularItem({ tipo: 'opcoes', quantidade: 2, opcao: { label: 'cada', preco: 35 },
    acabamentos: [{ nome: 'Caixinha personalizada', valor: 5, cobranca: 'unidade' }] }).centavos, 8000);
});
test('m²: adesivo pequeno cai no mínimo do total', () => {
  const it = { tipo: 'm2', quantidade: 3, largura_cm: 20, altura_cm: 10, preco: 100, minimo: 85, minimo_por: 'total', acabamentos: [] };
  assert.equal(calcularItem(it).centavos, 8500);
  assert.equal(calcularItem({ ...it, quantidade: 1, largura_cm: 100, altura_cm: 100 }).centavos, 10000);
});
test('m² com acabamentos', () => {
  const r = calcularItem({ tipo: 'm2', quantidade: 2, largura_cm: 100, altura_cm: 60, preco: 45, minimo: 0,
    acabamentos: [{ nome: 'Ilhós', valor: 2, cobranca: 'unidade' },
                  { nome: 'Laminação', valor: 10, cobranca: 'm2' },
                  { nome: 'Arte', valor: 30, cobranca: 'fixo' }] });
  // 0,6 × 2 × 45 = 54 ; ilhós 2×2 = 4 ; laminação 0,6×2×10 = 12 ; arte 30 → 100
  assert.equal(r.area, 0.6);
  assert.equal(r.centavos, 10000);
});
test('banner em outro tamanho: mínimo por peça', () => {
  const it = { tipo: 'opcoes', livre: true, quantidade: 2, largura_cm: 50, altura_cm: 50, m2_livre: 120, minimo: 55, acabamentos: [] };
  assert.equal(calcularItem(it).centavos, 11000);              // 0,25 m² × 120 = 30 → 55 por peça × 2
  assert.equal(calcularItem({ ...it, quantidade: 1, largura_cm: 150, altura_cm: 100 }).centavos, 18000);
});
test('unidade', () => {
  assert.equal(calcularItem({ tipo: 'unidade', quantidade: 3, preco: 12.5, acabamentos: [] }).centavos, 3750);
});
test('ficha com desconto em reais e em %', () => {
  const itens = [{ tipo: 'unidade', quantidade: 1, preco: 100, acabamentos: [] }];
  assert.deepEqual(calcularFicha(itens, { tipo: 'reais', valor: 10 }), { subtotal: 10000, desconto: 1000, total: 9000 });
  assert.deepEqual(calcularFicha(itens, { tipo: 'pct', valor: 15 }), { subtotal: 10000, desconto: 1500, total: 8500 });
  assert.equal(calcularFicha(itens, { tipo: 'reais', valor: 500 }).total, 0);
});
test('saldo', () => {
  assert.equal(saldoAberto(10000, [{ valor_centavos: 3000 }, { valor_centavos: 2000 }]), 5000);
  assert.equal(saldoAberto(10000, []), 10000);
});
test('validações', () => {
  assert.equal(validarItem({ tipo: 'unidade', quantidade: 0, preco: 5, acabamentos: [] }), 'Quantidade precisa ser maior que zero');
  assert.equal(validarItem({ tipo: 'm2', quantidade: 1, largura_cm: 0, altura_cm: 50, preco: 5, acabamentos: [] }), 'Informe largura e altura');
  assert.equal(validarItem({ tipo: 'opcoes', quantidade: 1, acabamentos: [] }), 'Escolha uma opção');
  assert.equal(validarItem({ tipo: 'opcoes', livre: true, quantidade: 1, largura_cm: 50, altura_cm: 0, m2_livre: 120, acabamentos: [] }), 'Informe largura e altura');
  assert.equal(validarItem({ tipo: 'unidade', quantidade: 1, preco: 0, acabamentos: [] }), 'Digite o valor do item');
  // produto sem preço fixo (ex.: troca de tela): vale o valor digitado
  assert.equal(validarItem({ tipo: 'unidade', quantidade: 1, preco: 0, valor_manual: 180, acabamentos: [] }), null);
  assert.equal(validarItem({ tipo: 'm2', quantidade: 1, preco: 0, largura_cm: 10, altura_cm: 10, acabamentos: [] }), 'Preço precisa ser maior que zero');
  assert.equal(validarItem({ tipo: 'unidade', quantidade: 1, preco: 5, acabamentos: [{ nome: 'Lam', valor: 1, cobranca: 'm2' }] }), 'O acabamento Lam é por m² e precisa de medida');
  assert.equal(validarItem({ tipo: 'unidade', quantidade: 1, preco: 5, acabamentos: [] }), null);
  assert.equal(validarPagamento(6000, 5000), 'Valor maior que o que falta receber (R$ 50,00)');
  assert.equal(validarPagamento(0, 5000), 'Valor precisa ser maior que zero');
  assert.equal(validarPagamento(5000, 5000), null);
});
test('orçamento vencido', () => {
  const f = { etapa: 'orcamento', criado_em: '2026-11-01T12:00:00Z' };
  assert.equal(orcamentoVencido(f, 7, new Date('2026-11-08T11:00:00Z')), false);
  assert.equal(orcamentoVencido(f, 7, new Date('2026-11-09T13:00:00Z')), true);
  assert.equal(orcamentoVencido({ ...f, etapa: 'arte' }, 7, new Date('2026-12-01')), false);
});
test('dias úteis pulam sábado e domingo', () => {
  assert.equal(somarDiasUteis('2026-11-06', 1), '2026-11-09');   // sexta + 1 = segunda
  assert.equal(somarDiasUteis('2026-11-02', 5), '2026-11-09');   // segunda + 5 = segunda seguinte
});

// lembrete dos adesivos
import { adesivoParaProducao } from '../js/calc.js';
{
  const D = 864e5, agora = Date.parse('2026-11-26T12:00:00Z');
  const ades = { produto_id: 'site:adesivos:vinil', nome: 'Adesivo vinil' };
  const f = (etapa, dias, itens = [ades]) => ({ etapa, itens, pedido_em: new Date(agora - dias * D).toISOString() });
  assert.equal(adesivoParaProducao(f('arte', 3), 3, agora), true);
  assert.equal(adesivoParaProducao(f('aprovacao', 5), 3, agora), true);
  assert.equal(adesivoParaProducao(f('aprovacao', 5), 7, agora), false);
  assert.equal(adesivoParaProducao(f('arte', 1), 1, agora), true);
  assert.equal(adesivoParaProducao(f('sinal', 2.9), 3, agora), false);
  assert.equal(adesivoParaProducao(f('producao', 10), 3, agora), false);
  assert.equal(adesivoParaProducao(f('orcamento', 10), 3, agora), false);
  assert.equal(adesivoParaProducao(f('arte', 10, [{ nome: 'Cartão de visita' }]), 3, agora), false);
  assert.equal(adesivoParaProducao(f('arte', 4, [{ nome: 'ADESIVO redondo' }]), 3, agora), true);
}

// robô de pós-venda
import { posvendaSituacao } from '../js/calc.js';
test('pós-venda: agendado X horas depois do Entregue', () => {
  const s = posvendaSituacao({ etapa: 'entregue', etapa_em: '2026-11-28T13:00:00Z' }, { horas_posvenda: 3 });
  assert.equal(s.tipo, 'agendado');
  assert.equal(s.quando, '2026-11-28T16:00:00.000Z');
});
test('pós-venda: enviado, falhou, antigo, desligado e fora do Entregue', () => {
  assert.equal(posvendaSituacao({ etapa: 'entregue', posvenda_status: 'enviado', posvenda_em: 'x' }).tipo, 'enviado');
  assert.equal(posvendaSituacao({ etapa: 'entregue', posvenda_status: 'sem_whatsapp' }).tipo, 'falhou');
  assert.equal(posvendaSituacao({ etapa: 'entregue', posvenda_status: 'erro: número inválido' }).motivo, 'número inválido');
  assert.equal(posvendaSituacao({ etapa: 'entregue', posvenda_status: 'antes_do_robo' }), null);
  assert.equal(posvendaSituacao({ etapa: 'entregue', posvenda_status: 'manual' }), null);
  assert.equal(posvendaSituacao({ etapa: 'entregue', etapa_em: '2026-11-28T13:00:00Z' }, { posvenda_ativo: false }), null);
  assert.equal(posvendaSituacao({ etapa: 'pronto' }), null);
});

// entrega pelos Correios (lida das observações do pedido do site)
import { entregaCorreios, paraDespachar } from '../js/calc.js';
test('Correios: lê serviço, endereço e CEP das observações', () => {
  const obs = '[Site 29/11 01:27] Pedido feito pelo site. Confira os valores.\nEntrega: Correios SEDEX (R$ 28,85, 3 dias úteis depois de postado)\nEndereço: Praça Pio X, 10, Centro, Rio de Janeiro/RJ (CEP 20040-020)\nObservação do cliente: oi';
  const e = entregaCorreios({ observacoes: obs });
  assert.equal(e.servico, 'SEDEX');
  assert.equal(e.endereco, 'Praça Pio X, 10, Centro, Rio de Janeiro/RJ');
  assert.equal(e.cep, '20040-020');
  assert.match(e.detalhe, /^SEDEX \(R\$ 28,85/);
});
test('Correios: frete a combinar, retirada e pedido pronto pra despachar', () => {
  const e = entregaCorreios({ observacoes: 'x\nEntrega: Correios, frete a combinar no WhatsApp\nEndereço: Rua A, 1 (CEP 01310-100)' });
  assert.equal(e.servico, ''); assert.equal(e.detalhe, 'frete a combinar no WhatsApp');
  assert.equal(entregaCorreios({ observacoes: 'x\nEntrega: retirada na loja.' }), null);
  assert.equal(entregaCorreios({}), null);
  const obs = 'Entrega: Correios PAC\nEndereço: Rua A, 1 (CEP 01310-100)';
  assert.equal(paraDespachar({ etapa: 'pronto', observacoes: obs }), true);
  assert.equal(paraDespachar({ etapa: 'producao', observacoes: obs }), false);
  assert.equal(paraDespachar({ etapa: 'pronto', observacoes: 'Entrega: retirada na loja.' }), false);
});

// código de rastreio
import { limparRastreio, ehCodigoCorreios, linkRastreio } from '../js/calc.js';
test('rastreio: limpa, reconhece Correios e monta o link', () => {
  assert.equal(limparRastreio(' ab 123.456.789 br '), 'AB123456789BR');
  assert.equal(ehCodigoCorreios('AB123456789BR'), true);
  assert.equal(ehCodigoCorreios('JD1234567890'), false);
  assert.equal(limparRastreio('123'), '');
  assert.equal(linkRastreio('AB123456789BR'), 'https://www.melhorrastreio.com.br/rastreio/AB123456789BR');
  assert.equal(linkRastreio(''), '');
});
test('pedido postado (com rastreio) sai do "para despachar"', () => {
  const obs = 'Entrega: Correios PAC\nEndereço: Rua A, 1 (CEP 01310-100)';
  assert.equal(paraDespachar({ etapa: 'pronto', observacoes: obs, rastreio: 'AB123456789BR' }), false);
});

// aviso da chave do Melhor Envio
import { chaveFreteVencendo } from '../js/calc.js';
test('chave do frete: avisa 30 dias antes e depois de vencida', () => {
  assert.equal(chaveFreteVencendo('2027-11-29', '2027-09-01'), null);
  assert.equal(chaveFreteVencendo('2027-11-29', '2027-10-30'), 30);
  assert.equal(chaveFreteVencendo('2027-11-29', '2027-11-28'), 1);
  assert.equal(chaveFreteVencendo('2027-11-29', '2027-12-01'), -2);
  assert.equal(chaveFreteVencendo('', '2027-12-01'), null);
});

// robô do aviso de pronto
import { prontoAvisoSituacao } from '../js/calc.js';
test('aviso de pronto: agendado 10 min depois, enviado, manual, desligado e fora do Pronto', () => {
  const s = prontoAvisoSituacao({ etapa: 'pronto', etapa_em: '2026-11-29T13:00:00Z' });
  assert.equal(s.tipo, 'agendado'); assert.equal(s.quando, '2026-11-29T13:10:00.000Z');
  assert.equal(prontoAvisoSituacao({ etapa: 'pronto', pronto_aviso_status: 'enviado', pronto_aviso_em: 'x' }).tipo, 'enviado');
  assert.equal(prontoAvisoSituacao({ etapa: 'pronto', pronto_aviso_status: 'erro: número inválido' }).motivo, 'número inválido');
  assert.equal(prontoAvisoSituacao({ etapa: 'pronto', pronto_aviso_status: 'manual' }), null);
  assert.equal(prontoAvisoSituacao({ etapa: 'pronto', etapa_em: 'x' }, { pronto_auto: false }), null);
  assert.equal(prontoAvisoSituacao({ etapa: 'producao' }), null);
});
