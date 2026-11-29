import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resumoProdutos } from '../js/resumo.js';

test('a cópia do robô é igual ao arquivo do hub', () => {
  const ler = p => readFileSync(new URL(p, import.meta.url), 'utf8').replace(/\r\n/g, '\n');
  assert.equal(ler('../supabase/functions/posvenda-robo/resumo.js'), ler('../js/resumo.js'));
});

const it = (nome, produto_id = 'x') => ({ nome, produto_id });

test('resumo: produtos do site viram o nome da categoria', () => {
  assert.equal(resumoProdutos([it('Couché 250g — Couché Brilho (Frente e Verso)', 'site:cartoes:p2')]), 'cartões de visita');
  assert.equal(resumoProdutos([it('Banner ou faixa - Lona 480g Brilho — Acabamento em Madeira', 'site:banners:p1')]), 'banner');
  assert.equal(resumoProdutos([it('Placa PS 1mm Fosco', 'site:banners:p6'), it('Lona', 'site:banners:p1')]), 'placa e banner');
  assert.equal(resumoProdutos([it('Etiquetas — Meio-corte', 'site:adesivos:p1')]), 'etiquetas');
});
test('resumo: serviço sai quando tem produto junto; sozinho ele aparece', () => {
  assert.equal(resumoProdutos([it('Lona Ilhós Total — Brilho', 'site:banners:p3'), it('PROJETO')]), 'banner');
  assert.equal(resumoProdutos([it('AJUSTE DE ARTE')]), 'ajuste de arte');
});
test('resumo: produto cadastrado à mão, sem o nome do cliente', () => {
  assert.equal(resumoProdutos([it('2 Mangas longa Mikael')], 'Mikael'), '2 mangas longa');
  assert.equal(resumoProdutos([it('Bolinha de Natal com foto')]), 'bolinha de Natal com foto');
  assert.equal(resumoProdutos([it('Copo termico')]), 'copo termico');
});
test('resumo: repetidos uma vez só e 3 ou mais viram "e outros itens"', () => {
  assert.equal(resumoProdutos([it('Placa PS - laminação brilho'), it('Placa PS - laminação brilho')]), 'placa PS');
  assert.equal(resumoProdutos([it('a', 'site:cartoes:p1'), it('b', 'site:camisetas:p8'), it('c', 'site:canecas:p1')]), 'cartões de visita, camisetas e outros itens');
  assert.equal(resumoProdutos([]), 'personalizados');
});
test('resumo: frete dos Correios não conta como produto', () => {
  assert.equal(resumoProdutos([it('Camiseta', 'site:camisetas:p8'), { nome: 'Frete SEDEX (Correios)', site: { c: 'frete' } }]), 'camisetas');
  assert.equal(resumoProdutos([it('Lona', 'site:banners:p1'), it('Frete PAC (Correios)')]), 'banner');
});
