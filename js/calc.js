export const TIPOS = ['opcoes', 'm2', 'unidade'];
export const ETAPAS = ['orcamento','sinal','arte','aprovacao','producao','pronto','entregue'];
export const NOMES_ETAPA = { orcamento:'Orçamento', sinal:'Sinal pago', arte:'Arte', aprovacao:'Aprovação',
  producao:'Produção', pronto:'Pronto', entregue:'Entregue', cancelado:'Cancelado' };

const n = v => Number(v) || 0;

export function emCentavos(reais) {
  return Math.round((n(reais) + Number.EPSILON) * 100);
}

export function areaPeca(larguraCm, alturaCm) {
  return (n(larguraCm) * n(alturaCm)) / 10000;
}

const usaMedida = it => it.tipo === 'm2' || (it.tipo === 'opcoes' && it.livre);

export function calcularItem(item) {
  const q = n(item.quantidade);
  const area = usaMedida(item) ? areaPeca(item.largura_cm, item.altura_cm) : 0;
  let precoAplicado = 0, base = 0;
  if (item.tipo === 'opcoes' && item.livre) {
    // banner em outro tamanho: preço da peça arredondado em centavos, nunca abaixo do mínimo por peça
    precoAplicado = Math.max(n(item.minimo), emCentavos(area * n(item.m2_livre)) / 100);
    base = precoAplicado * q;
  } else if (item.tipo === 'opcoes') {
    precoAplicado = n(item.opcao?.preco);
    base = precoAplicado * q;
  } else if (item.tipo === 'm2') {
    precoAplicado = n(item.preco);
    let peca = area * precoAplicado;
    if (item.minimo_por === 'peca') peca = Math.max(n(item.minimo), peca);
    base = peca * q;
    if (item.minimo_por !== 'peca' && base > 0 && base < n(item.minimo)) base = n(item.minimo);
  } else {
    precoAplicado = n(item.preco);
    base = precoAplicado * q;
    if (item.minimo_por === 'peca') base = Math.max(n(item.minimo), precoAplicado) * q;
    else if (base > 0 && base < n(item.minimo)) base = n(item.minimo);
  }
  let extra = 0;
  for (const a of item.acabamentos || []) {
    if (a.cobranca === 'unidade') extra += n(a.valor) * q;
    else if (a.cobranca === 'm2') extra += n(a.valor) * area * q;
    else extra += n(a.valor);
  }
  const calculado = emCentavos(base + extra);
  // valor ajustado à mão pelo Johen depois do cálculo
  const manual = item.valor_manual === null || item.valor_manual === undefined || item.valor_manual === '' ? NaN : Number(item.valor_manual);
  return { area, precoAplicado, calculado, centavos: Number.isFinite(manual) && manual >= 0 ? emCentavos(manual) : calculado };
}

export function calcularFicha(itens, desconto) {
  const subtotal = (itens || []).reduce((s, it) => s + calcularItem(it).centavos, 0);
  const d = desconto || { tipo: 'reais', valor: 0 };
  let desc = d.tipo === 'pct' ? Math.round(subtotal * n(d.valor) / 100) : emCentavos(d.valor);
  desc = Math.min(Math.max(desc, 0), subtotal);
  return { subtotal, desconto: desc, total: subtotal - desc };
}

export function saldoAberto(totalCentavos, pagamentos) {
  const pago = (pagamentos || []).reduce((s, p) => s + n(p.valor_centavos), 0);
  return Math.max(n(totalCentavos) - pago, 0);
}

export function validarItem(item) {
  if (!TIPOS.includes(item.tipo)) return 'Tipo de cobrança inválido';
  if (!(n(item.quantidade) > 0)) return 'Quantidade precisa ser maior que zero';
  if (usaMedida(item) && !(n(item.largura_cm) > 0 && n(item.altura_cm) > 0)) return 'Informe largura e altura';
  if (item.tipo === 'opcoes' && !item.livre && !(n(item.opcao?.preco) > 0)) return 'Escolha uma opção';
  if (item.tipo === 'opcoes' && item.livre && !(n(item.m2_livre) > 0)) return 'Este produto não aceita outro tamanho';
  // produto sem preço fixo (ex.: troca de tela): vale o valor digitado no item
  if (item.tipo !== 'opcoes' && !(n(item.preco) > 0) && !(n(item.valor_manual) > 0)) return item.tipo === 'unidade' ? 'Digite o valor do item' : 'Preço precisa ser maior que zero';
  for (const a of item.acabamentos || []) {
    if (a.cobranca === 'm2' && !usaMedida(item)) return `O acabamento ${a.nome} é por m² e precisa de medida`;
  }
  return null;
}

export function validarPagamento(valorCentavos, saldoCentavos) {
  if (!(n(valorCentavos) > 0)) return 'Valor precisa ser maior que zero';
  if (n(valorCentavos) > n(saldoCentavos)) {
    const r = (n(saldoCentavos) / 100).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    return `Valor maior que o que falta receber (R$ ${r})`;
  }
  return null;
}

export function orcamentoVencido(ficha, validadeDias, hoje = new Date()) {
  if (ficha.etapa !== 'orcamento') return false;
  const limite = new Date(ficha.criado_em).getTime() + n(validadeDias) * 864e5;
  return hoje.getTime() > limite;
}

export function somarDiasUteis(isoData, dias) {
  const d = new Date(isoData.slice(0, 10) + 'T12:00:00Z');
  let falta = n(dias);
  while (falta > 0) {
    d.setUTCDate(d.getUTCDate() + 1);
    const dia = d.getUTCDay();
    if (dia !== 0 && dia !== 6) falta--;
  }
  return d.toISOString().slice(0, 10);
}

// Adesivos: vão para a produção 3 dias depois de virar pedido, mesmo sem a aprovação da arte.
export const DIAS_ADESIVO = 3;
export const temAdesivo = f => (f.itens || []).some(it => String(it.produto_id || '').startsWith('site:adesivos:') || /adesiv/i.test(it.nome || ''));
export function adesivoParaProducao(f, dias = DIAS_ADESIVO, agora = Date.now()) {
  if (!['sinal', 'arte', 'aprovacao'].includes(f.etapa) || !temAdesivo(f)) return false;
  const desde = Date.parse(f.pedido_em || f.etapa_em || f.criado_em);
  return !isNaN(desde) && agora - desde >= (Number(dias) || DIAS_ADESIVO) * 864e5;
}

// Robô de pós-venda (supabase/functions/posvenda-robo): o que mostrar no pedido Entregue.
// Devolve { tipo: 'agendado' | 'enviado' | 'falhou', quando?, motivo? } ou null quando não há o que mostrar.
export function posvendaSituacao(f, cfg = {}) {
  if (!f || f.etapa !== 'entregue' || f.excluido_em) return null;
  const st = f.posvenda_status || '';
  if (st === 'enviado') return { tipo: 'enviado', quando: f.posvenda_em };
  if (st === 'sem_whatsapp') return { tipo: 'falhou', motivo: 'cliente sem WhatsApp no cadastro' };
  if (st.startsWith('erro')) return { tipo: 'falhou', motivo: st.replace(/^erro:\s*/, '') || 'o WhatsApp recusou' };
  if (st || cfg.posvenda_ativo === false) return null; // antes_do_robo, manual, enviando
  const horas = Math.min(72, Math.max(1, Number(cfg.horas_posvenda) || 3));
  const desde = Date.parse(f.etapa_em);
  return { tipo: 'agendado', quando: Number.isNaN(desde) ? null : new Date(desde + horas * 3600e3).toISOString(), horas };
}

// Entrega pelos Correios: o pedido do site grava nas observações "Entrega: Correios …" e "Endereço: … (CEP 00000-000)".
// Pedido feito no hub também vale, se Johen escrever essas duas linhas. Devolve null quando é retirada na loja.
export function entregaCorreios(f) {
  const t = String(f?.observacoes || '');
  const m = t.match(/^Entrega: Correios(.*)$/m);
  if (!m) return null;
  const e = t.match(/^Endereço: (.+)$/m);
  const linha = e ? e[1].trim() : '';
  return {
    servico: (m[1].match(/^\s*(PAC|SEDEX)\b/i) || [])[1]?.toUpperCase() || '',
    detalhe: m[1].replace(/^[\s,]+/, '').trim(),            // "SEDEX (R$ 28,85, 3 dias úteis…)" ou "frete a combinar no WhatsApp"
    endereco: linha.replace(/\s*\(CEP [^)]*\)\s*$/, ''),
    cep: (linha.match(/CEP (\d{5}-?\d{3})/) || [])[1] || ''
  };
}
// pedido pronto que vai pelos Correios: falta despachar (não é "esperando retirada")
export const paraDespachar = f => f.etapa === 'pronto' && !f.excluido_em && !f.rastreio && !!entregaCorreios(f);

// Código de rastreio: Correios (AB123456789BR) ou de transportadora do Melhor Envio (letras e números).
export function limparRastreio(v) {
  const t = String(v || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
  return t.length >= 8 && t.length <= 30 ? t : '';
}
export const ehCodigoCorreios = t => /^[A-Z]{2}\d{9}[A-Z]{2}$/.test(String(t || ''));
// página onde o cliente acompanha a entrega (o Melhor Rastreio é do Melhor Envio e aceita Correios e transportadoras)
export const linkRastreio = t => t ? `https://www.melhorrastreio.com.br/rastreio/${encodeURIComponent(t)}` : '';

// Chave do Melhor Envio (frete automático do site): avisa a partir de 30 dias antes de vencer.
// Devolve quantos dias faltam (negativo = já venceu) ou null quando ainda está longe / sem data.
export function chaveFreteVencendo(validade, hoje = new Date().toISOString().slice(0, 10), antes = 30) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(validade || '')) return null;
  const dias = Math.round((Date.parse(validade + 'T12:00:00Z') - Date.parse(hoje + 'T12:00:00Z')) / 864e5);
  return dias <= antes ? dias : null;
}

// Robô do aviso de "pedido pronto" (supabase/functions/posvenda-robo): sai ~10 min depois de virar Pronto, das 9h às 20h.
export function prontoAvisoSituacao(f, cfg = {}) {
  if (!f || f.etapa !== 'pronto' || f.excluido_em) return null;
  const st = f.pronto_aviso_status || '';
  if (st === 'enviado') return { tipo: 'enviado', quando: f.pronto_aviso_em };
  if (st === 'sem_whatsapp') return { tipo: 'falhou', motivo: 'cliente sem WhatsApp no cadastro' };
  if (st.startsWith('erro')) return { tipo: 'falhou', motivo: st.replace(/^erro:\s*/, '') || 'o WhatsApp recusou' };
  if (st || cfg.pronto_auto === false) return null; // antes_do_robo, manual, enviando
  const desde = Date.parse(f.etapa_em);
  return { tipo: 'agendado', quando: Number.isNaN(desde) ? null : new Date(desde + 10 * 60e3).toISOString() };
}
