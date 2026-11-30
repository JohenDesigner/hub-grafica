// O que precisa de atenção agora: usado nos alertas do Início e no robô de lembrete (WhatsApp + notificação, 9h e 15h).
// A cópia em supabase/functions/lembrete-robo/pendencias.js (e calc.js ao lado) tem que ser IGUAL a este arquivo
// (o teste confere) — mudou aqui, copie lá e publique o robô.
import { saldoAberto, adesivoParaProducao, paraDespachar, chaveFreteVencendo } from './calc.js';

const DIA = 864e5;
const plural = (n, um, varios) => `${n} ${n === 1 ? um : varios}`;
const um = (lista, unico, varios) => lista.length === 1 ? unico(lista[0]) : varios;

// fichas: sem as excluídas. pagamentos: todos. naoLidas: mensagens do WhatsApp sem ler.
// hoje: 'AAAA-MM-DD' no fuso de Brasília. Cada item: { chave, nivel, n, texto, curto, href, soLembrete? }
export function pendencias({ fichas = [], pagamentos = [], cfg = {}, naoLidas = 0, hoje, agora = Date.now() }) {
  const pagosPor = new Map();
  pagamentos.forEach(p => pagosPor.set(p.ficha_id, [...(pagosPor.get(p.ficha_id) || []), p]));
  const saldo = f => saldoAberto(f.total_centavos, pagosPor.get(f.id));
  const pedidos = fichas.filter(f => !['orcamento', 'cancelado'].includes(f.etapa));
  const emAndamento = pedidos.filter(f => f.etapa !== 'entregue');
  const orcamentos = fichas.filter(f => f.etapa === 'orcamento');
  // pedido pronto já cumpriu o prazo: só falta o cliente retirar, então não conta como atrasado
  const comPrazo = emAndamento.filter(f => f.etapa !== 'pronto' && f.prazo);
  const atrasados = comPrazo.filter(f => f.prazo < hoje);
  const venceHoje = comPrazo.filter(f => f.prazo === hoje);
  const despachar = pedidos.filter(paraDespachar);
  const chaveDias = chaveFreteVencendo(cfg.validade_chave_frete, hoje);
  const prontosParados = pedidos.filter(f => f.etapa === 'pronto' && !paraDespachar(f) && agora - Date.parse(f.etapa_em || f.criado_em) > 3 * DIA);
  const orcParados = orcamentos.filter(f => f.total_centavos > 0 && agora - Date.parse(f.atualizado_em || f.criado_em) > 2 * DIA);
  const orcSemValor = orcamentos.filter(f => !f.total_centavos);
  const doSite = orcamentos.filter(f => /^\[Site /.test(f.observacoes || ''));
  const comComprovante = fichas.filter(f => /enviou comprovante/i.test(f.observacoes || '') && f.etapa !== 'cancelado' && saldo(f) > 0);
  const diasAdesivo = cfg.dias_adesivo ?? 3;
  const adesivos = pedidos.filter(f => adesivoParaProducao(f, diasAdesivo, agora));

  return [
    naoLidas && { chave: 'naoLidas', nivel: 'wpp', n: naoLidas, texto: `${plural(naoLidas, 'mensagem não lida', 'mensagens não lidas')} no WhatsApp`, curto: plural(naoLidas, 'mensagem sem ler', 'mensagens sem ler'), href: '#conversas' },
    doSite.length && { chave: 'doSite', nivel: 'wpp', n: doSite.length, texto: `${plural(doSite.length, 'pedido novo do site', 'pedidos novos do site')} para conferir`, curto: plural(doSite.length, 'pedido novo do site', 'pedidos novos do site'), href: um(doSite, f => `#pedido/${f.id}`, '#pedidos/orcamento') },
    comComprovante.length && { chave: 'comprovantes', nivel: 'alerta', n: comComprovante.length, texto: `${plural(comComprovante.length, 'comprovante de pagamento', 'comprovantes de pagamento')} para conferir`, curto: `${plural(comComprovante.length, 'comprovante', 'comprovantes')} pra conferir`, href: um(comComprovante, f => `#pedido/${f.id}`, '#receber') },
    adesivos.length && { chave: 'adesivos', nivel: 'erro', n: adesivos.length, texto: `${plural(adesivos.length, 'adesivo', 'adesivos')} para mandar pra produção (${plural(diasAdesivo, 'dia', 'dias')}, pula a aprovação da arte)`, curto: `${plural(adesivos.length, 'adesivo', 'adesivos')} pra mandar pra produção`, href: um(adesivos, f => `#pedido/${f.id}`, '#pedidos/adesivos') },
    chaveDias !== null && { chave: 'chaveFrete', nivel: 'erro', n: 1, texto: chaveDias < 0 ? 'A chave do frete do site (Melhor Envio) venceu: o site não calcula mais o frete. Gere uma nova.' : `A chave do frete do site (Melhor Envio) vence em ${plural(chaveDias, 'dia', 'dias')}. Gere uma nova.`, curto: chaveDias < 0 ? 'chave do frete do site vencida' : `chave do frete do site vence em ${plural(chaveDias, 'dia', 'dias')}`, href: '#configuracoes' },
    despachar.length && { chave: 'despachar', nivel: 'alerta', n: despachar.length, texto: `📦 ${plural(despachar.length, 'pedido pronto', 'pedidos prontos')} para despachar pelos Correios`, curto: `${plural(despachar.length, 'pedido', 'pedidos')} pra despachar nos Correios`, href: um(despachar, f => `#pedido/${f.id}`, '#pedidos/correios') },
    atrasados.length && { chave: 'atrasados', nivel: 'erro', n: atrasados.length, texto: plural(atrasados.length, 'pedido atrasado', 'pedidos atrasados'), curto: plural(atrasados.length, 'pedido atrasado', 'pedidos atrasados'), href: um(atrasados, f => `#pedido/${f.id}`, '#pedidos/atrasados') },
    venceHoje.length && { chave: 'venceHoje', nivel: 'alerta', n: venceHoje.length, soLembrete: true, texto: `${plural(venceHoje.length, 'pedido vence', 'pedidos vencem')} hoje`, curto: `${plural(venceHoje.length, 'pedido vence', 'pedidos vencem')} hoje`, href: um(venceHoje, f => `#pedido/${f.id}`, '#pedidos/pedidos') },
    orcSemValor.length && { chave: 'orcSemValor', nivel: 'alerta', n: orcSemValor.length, texto: `${plural(orcSemValor.length, 'orçamento esperando', 'orçamentos esperando')} você montar`, curto: `${plural(orcSemValor.length, 'orçamento', 'orçamentos')} pra montar`, href: um(orcSemValor, f => `#orcamento/${f.id}`, '#pedidos/orcamento') },
    prontosParados.length && { chave: 'prontosParados', nivel: 'alerta', n: prontosParados.length, texto: `${plural(prontosParados.length, 'pedido pronto', 'pedidos prontos')} há mais de 3 dias sem retirada`, curto: `${plural(prontosParados.length, 'pronto', 'prontos')} há mais de 3 dias sem retirada`, href: '#pedidos/pronto' },
    orcParados.length && { chave: 'orcParados', nivel: 'info', n: orcParados.length, texto: `${plural(orcParados.length, 'orçamento enviado', 'orçamentos enviados')} há mais de 2 dias sem resposta`, curto: `${plural(orcParados.length, 'orçamento', 'orçamentos')} sem resposta há mais de 2 dias`, href: '#pedidos/orcamento' }
  ].filter(Boolean);
}

// "2 adesivos pra mandar pra produção, 1 pedido atrasado e 3 orçamentos pra montar" (uma linha só: a Meta não aceita quebra de linha na variável)
export function frasePendencias(lista) {
  const p = lista.map(x => x.curto);
  return p.length <= 1 ? (p[0] || '') : `${p.slice(0, -1).join(', ')} e ${p[p.length - 1]}`;
}
