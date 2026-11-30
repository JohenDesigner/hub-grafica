// Ramos de negócio: o mesmo hub serve gráfica, confeitaria, oficina… mudando o nome das etapas e alguns textos.
// As CHAVES das etapas nunca mudam (o banco e os robôs usam elas); só o nome que aparece e quais etapas do meio são usadas.
// Ordem fixa: orcamento → sinal → arte → aprovacao → producao → pronto → entregue (+ cancelado).
import { ETAPAS, NOMES_ETAPA } from './calc.js';

export const TODAS_ETAPAS = ['orcamento', 'sinal', 'arte', 'aprovacao', 'producao', 'pronto', 'entregue'];
export const ETAPAS_MEIO = ['sinal', 'arte', 'aprovacao', 'producao'];          // dá pra esconder as que o negócio não usa
export const NOMES_BASE = { orcamento: 'Orçamento', sinal: 'Sinal pago', arte: 'Arte', aprovacao: 'Aprovação',
  producao: 'Produção', pronto: 'Pronto', entregue: 'Entregue', cancelado: 'Cancelado' };

// aprovacao: texto do botão de WhatsApp nas etapas arte/aprovação; descricao/produtos: sugestão pra IA do WhatsApp
export const RAMOS = {
  grafica: { nome: 'Gráfica', etapas: {}, aprovacao: 'Pedir aprovação da arte',
    descricao: 'uma gráfica', produtos: 'cartões de visita, panfletos, banners, adesivos, etiquetas e personalizados' },
  comunicacao_visual: { nome: 'Comunicação visual', etapas: { entregue: 'Instalado / entregue' }, aprovacao: 'Pedir aprovação da arte',
    descricao: 'uma empresa de comunicação visual', produtos: 'fachadas, letreiros, placas, lonas, adesivos e envelopamento' },
  personalizados: { nome: 'Personalizados e brindes', etapas: {}, aprovacao: 'Pedir aprovação da arte',
    descricao: 'uma loja de personalizados e brindes', produtos: 'canecas, camisetas, copos, chaveiros e kits personalizados' },
  confeitaria: { nome: 'Confeitaria por encomenda', etapas: { arte: 'Detalhes combinados', aprovacao: 'Modelo aprovado', producao: 'Em preparo' },
    aprovacao: 'Pedir aprovação do modelo', descricao: 'uma confeitaria por encomenda', produtos: 'bolos, doces, salgados e kits festa' },
  costura: { nome: 'Costura e ajustes', etapas: { arte: 'Medidas tiradas', aprovacao: 'Prova', producao: 'Costurando' },
    aprovacao: 'Avisar sobre a prova', descricao: 'um ateliê de costura', produtos: 'ajustes, consertos e peças sob medida' },
  oficina: { nome: 'Oficina mecânica', etapas: { sinal: 'Aprovado pelo cliente', arte: 'Diagnóstico', aprovacao: 'Aguardando peça', producao: 'Em serviço' },
    aprovacao: 'Avisar o diagnóstico', descricao: 'uma oficina mecânica', produtos: 'revisão, troca de óleo, freios, suspensão e diagnóstico' },
  assistencia: { nome: 'Assistência técnica', etapas: { sinal: 'Aprovado pelo cliente', arte: 'Diagnóstico', aprovacao: 'Aguardando peça', producao: 'Em conserto' },
    aprovacao: 'Avisar o diagnóstico', descricao: 'uma assistência técnica', produtos: 'conserto de celulares, computadores e eletrônicos' },
  servicos: { nome: 'Outro tipo de serviço', etapas: { arte: 'Planejamento', aprovacao: 'Aprovação', producao: 'Em execução' },
    aprovacao: 'Pedir aprovação', descricao: '', produtos: '' }
};

export const ramoDe = cfg => RAMOS[cfg?.ramo] || RAMOS.grafica;

// nomes que valem pra este negócio: base → ramo → o que o cliente trocou em Configurações
export function nomesEtapas(cfg = {}) {
  const trocados = Object.fromEntries(Object.entries(cfg.etapas_nomes || {}).filter(([k, v]) => k in NOMES_BASE && String(v || '').trim()).map(([k, v]) => [k, String(v).trim()]));
  return { ...NOMES_BASE, ...ramoDe(cfg).etapas, ...trocados };
}
export function etapasUsadas(cfg = {}) {
  const ocultas = new Set((cfg.etapas_ocultas || []).filter(e => ETAPAS_MEIO.includes(e)));
  return TODAS_ETAPAS.filter(e => !ocultas.has(e));
}

// Aplica no hub inteiro (as telas importam ETAPAS e NOMES_ETAPA de calc.js: muda os mesmos objetos)
let ramoAtual = 'grafica';
export function aplicarRamo(cfg = {}) {
  ramoAtual = cfg.ramo || 'grafica';
  ETAPAS.splice(0, ETAPAS.length, ...etapasUsadas(cfg));
  Object.assign(NOMES_ETAPA, nomesEtapas(cfg));
}

// pra onde vai o orçamento que virou pedido: com sinal pago → "sinal"; sem sinal → a primeira etapa depois do sinal
export function etapaAoVirarPedido(comSinal) {
  const depois = ETAPAS.filter(e => e !== 'orcamento');
  return comSinal ? depois[0] : (depois.find(e => e !== 'sinal') || depois[0]);
}

export const textoAprovacao = cfg => ramoDe(cfg).aprovacao || 'Pedir aprovação';

// ramos que trabalham com arte (gráfica, comunicação visual, personalizados): textos de arte e impressão
const COM_ARTE = ['grafica', 'comunicacao_visual', 'personalizados'];
// exemplo do campo Descrição do item no orçamento
const EX_DESC = { assistencia: 'ex.: iPhone 11 preto, tela trincada', oficina: 'ex.: Gol 2015, placa ABC1D23', confeitaria: 'ex.: sabor, tema, cor', costura: 'ex.: calça jeans, 2 cm na barra', servicos: 'ex.: detalhe do serviço' };
export const exemploDescricao = () => EX_DESC[ramoAtual] || 'ex.: logo frente, fundo azul';
export function textosRamo(cfg = {}) {
  const arte = COM_ARTE.includes(cfg.ramo || 'grafica');
  return {
    link: arte ? 'Link da arte (Drive, WhatsApp…)' : 'Link de foto ou arquivo (Drive, WhatsApp…)',
    balcao: (cfg.ramo || 'grafica') === 'grafica' ? 'impressão e cópia rápida' : 'venda rápida, sem cadastro',
    balcaoSub: (cfg.ramo || 'grafica') === 'grafica' ? 'Impressões e cópias rápidas, sem cliente.' : 'Vendas e serviços rápidos, sem cliente.',
    grupoBalcao: (cfg.ramo || 'grafica') === 'grafica' ? 'Balcão (impressão e cópia)' : 'Balcão (venda rápida)',
    orcamento: cfg.catalogo_url ? 'calcula com os preços do site' : 'monta o valor e manda no WhatsApp',
  };
}

// Botões padrão do Balcão por ramo (o cliente muda nome e preço depois; preço 0 = definir na hora).
const B = (...nomes) => nomes.map(n => (Array.isArray(n) ? { nome: n[0], preco: n[1] } : { nome: n, preco: 0 }));
export const BALCAO_RAMO = {
  grafica: B(['Impressão P&B', 1], ['Impressão colorida', 2], ['Xerox P&B', 0.5], ['Xerox colorida', 2], ['Frente e verso P&B', 1.5], ['Foto 10×15', 3], ['Digitalização', 2], ['Plastificação', 5]),
  comunicacao_visual: B('Adesivo recortado', 'Placa PS', 'Banner', 'Lona', 'Instalação'),
  personalizados: B('Caneca', 'Camiseta', 'Copo', 'Chaveiro', 'Kit personalizado'),
  confeitaria: B('Fatia de bolo', 'Brigadeiro', 'Docinho', 'Salgado', 'Bolo no pote'),
  costura: B('Barra de calça', 'Ajuste de cintura', 'Troca de zíper', 'Bainha', 'Pequeno reparo'),
  oficina: B('Troca de óleo', 'Calibragem', 'Troca de lâmpada', 'Palheta', 'Diagnóstico'),
  assistencia: B('Troca de tela', 'Troca de bateria', 'Troca de conector', 'Câmera e componentes', 'Tampa traseira', 'Tablet e notebook', 'Película', 'Capa', 'Carregador', 'Cabo'),
  servicos: B('Serviço avulso', 'Visita técnica', 'Hora de serviço'),
};
export const balcaoPadrao = (cfg = {}) => (BALCAO_RAMO[cfg.ramo] || BALCAO_RAMO.grafica).map(s => ({ ...s }));
// botões que valem agora: os salvos pelo cliente, senão os do ramo
export const botoesBalcao = (cfg = {}) => (Array.isArray(cfg.balcao) && cfg.balcao.length ? cfg.balcao : balcaoPadrao(cfg));
