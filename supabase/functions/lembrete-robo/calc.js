// cópia reduzida para o robô: só o que pendencias.js usa (o original completo está em js/calc.js)
const n = v => Number(v) || 0;

export function saldoAberto(totalCentavos, pagamentos) {
  const pago = (pagamentos || []).reduce((s, p) => s + n(p.valor_centavos), 0);
  return Math.max(n(totalCentavos) - pago, 0);
}

export const DIAS_ADESIVO = 3;
export const temAdesivo = f => (f.itens || []).some(it => String(it.produto_id || '').startsWith('site:adesivos:') || /adesiv/i.test(it.nome || ''));
export function adesivoParaProducao(f, dias = DIAS_ADESIVO, agora = Date.now()) {
  if (!['sinal', 'arte', 'aprovacao'].includes(f.etapa) || !temAdesivo(f)) return false;
  const desde = Date.parse(f.pedido_em || f.etapa_em || f.criado_em);
  return !isNaN(desde) && agora - desde >= (Number(dias) || DIAS_ADESIVO) * 864e5;
}

export function entregaCorreios(f) {
  const t = String(f?.observacoes || '');
  const m = t.match(/^Entrega: Correios(.*)$/m);
  if (!m) return null;
  const e = t.match(/^Endereço: (.+)$/m);
  const linha = e ? e[1].trim() : '';
  return {
    servico: (m[1].match(/^\s*(PAC|SEDEX)\b/i) || [])[1]?.toUpperCase() || '',
    detalhe: m[1].replace(/^[\s,]+/, '').trim(),
    endereco: linha.replace(/\s*\(CEP [^)]*\)\s*$/, ''),
    cep: (linha.match(/CEP (\d{5}-?\d{3})/) || [])[1] || ''
  };
}
export const paraDespachar = f => f.etapa === 'pronto' && !f.excluido_em && !f.rastreio && !!entregaCorreios(f);

export function chaveFreteVencendo(validade, hoje = new Date().toISOString().slice(0, 10), antes = 30) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(validade || '')) return null;
  const dias = Math.round((Date.parse(validade + 'T12:00:00Z') - Date.parse(hoje + 'T12:00:00Z')) / 864e5);
  return dias <= antes ? dias : null;
}
