// Resume os itens de um pedido num texto curto pra mensagem de pós-venda.
// Ex.: "cartões de visita", "banner e placa", "camisetas, canecas e outros itens".
// Usado no hub (mensagens de WhatsApp) e no robô de pós-venda. A cópia em supabase/functions/posvenda-robo/resumo.js
// tem que ser IGUAL a este arquivo (o teste confere) — mudou aqui, copie lá e publique o robô.

const CATEGORIA = {
  cartoes: 'cartões de visita', panfletos: 'panfletos', camisetas: 'camisetas',
  canecas: 'canecas', adesivos: 'adesivos', balcao: 'impressões',
};
// serviços que só entram no resumo quando o pedido não tem nenhum produto
const SERVICO = /ajuste de arte|projeto|altera[çc][ãa]o|modifica[çc][ãa]o|edi[çc][ãa]o|cria[çc][ãa]o de arte/i;

function nomeCurto(it, cliente) {
  const id = String(it.produto_id || '');
  const nome = String(it.nome || '').trim();
  const cat = id.startsWith('site:') ? id.split(':')[1] : '';
  if (cat === 'banners') return /placa/i.test(nome) ? 'placa' : 'banner';
  if (cat === 'adesivos' && /etiqueta/i.test(nome)) return 'etiquetas';
  if (CATEGORIA[cat]) return CATEGORIA[cat];
  // produto cadastrado à mão: fica só a parte antes do " — " / " - " e sem o nome do cliente
  let n = nome.split(/\s[—–-]\s/)[0].trim();
  const primeiro = String(cliente || '').trim().split(/\s+/)[0];
  if (primeiro.length > 2) n = n.replace(new RegExp(`\\s*\\b${primeiro.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'gi'), '').trim();
  if (!n) return '';
  // TUDO MAIÚSCULO vira minúsculo; senão só a primeira letra
  return /\b[A-ZÀ-Ý]{3,}\b/.test(n) ? n.toLowerCase() : n.replace(/\p{L}/u, c => c.toLowerCase());
}

export function resumoProdutos(itens, cliente = '') {
  // frete dos Correios entra como item no pedido do site, mas não é produto
  const lista = (Array.isArray(itens) ? itens : []).filter(it => it?.site?.c !== 'frete' && !/^frete\b/i.test(String(it?.nome || '')));
  const produtos = lista.filter(it => !SERVICO.test(String(it.nome || '')));
  const usar = produtos.length ? produtos : lista;
  const nomes = [...new Set(usar.map(it => nomeCurto(it, cliente)).filter(Boolean))];
  if (!nomes.length) return 'personalizados';
  if (nomes.length === 1) return nomes[0];
  if (nomes.length === 2) return `${nomes[0]} e ${nomes[1]}`;
  return `${nomes[0]}, ${nomes[1]} e outros itens`;
}
