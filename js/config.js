// ARQUIVO DE CADA INSTALAÇÃO (um por cliente). O instalador (instalar/instalar.mjs) escreve este arquivo para cada cliente;
// o resto do código é igual para todos. Este aqui é o da Johen Arte Gráfica (cliente 1).

// Endereço e chave pública do Supabase do cliente.
// A chave pública só funciona junto com o login; sem login as regras do banco não liberam nada.
export const SUPABASE_URL = 'https://arbebltdznrmgnqchctw.supabase.co';
export const SUPABASE_ANON_KEY = 'sb_publishable_dXaiS8TT_h3F_lAF259tEg_zQzIxASD';

// Nome do aplicativo (aba do navegador) e chave do login guardado no aparelho (não mude depois de instalado: desloga todo mundo).
export const APP = { nome: 'Hub Johen', chaveSessao: 'hub-johen-auth' };

// Dados do negócio usados enquanto o cliente não preenche Configurações (depois vale o que ele salvar lá).
export const NEGOCIO_PADRAO = {
  ramo: 'grafica',                 // modelo de etapas e textos (js/ramos.js)
  nome: 'Johen Arte Grafica',
  dono_nome: 'Johen',              // como a IA e as mensagens chamam o responsável
  descricao: 'uma gráfica e loja de personalizados no Jardim Selma, São Paulo',
  produtos_texto: 'cartões de visita, panfletos, banners e placas, adesivos e etiquetas, camisetas personalizadas, canecas e copos térmicos, gravação a laser, envelopamento e adesivo de vitrine, criação de arte e logo',
  cnpj: '65.480.613/0001-19',
  endereco: 'R. Pedro Fernandes Aragão, 269 – Jardim Selma, São Paulo/SP',
  whatsapp: '(11) 98287-7142',
  instagram: '@johen_artgrafica',
  email: 'johenartegrafica@gmail.com',
  horario: 'segunda a sábado, das 11h às 20h',
  abre_hora: 11, fecha_hora: 20, dias_abertos: [1, 2, 3, 4, 5, 6], // 0 = domingo; a IA responde fora disso
  pix: 'johenartegrafica@gmail.com',
  recebedor: 'JOSÉ HENRIQUE',
  site: 'https://johendesigner.github.io/Johen-site/',
  catalogo_url: 'https://johendesigner.github.io/Johen-site/dados/produtos.json', // vazio = sem catálogo do site
  link_avaliacao: 'https://g.page/r/CWKTHinBP02gEAE/review',
  sistema_os: 'FpqSystem',        // sistema onde a OS também é aberta (vazio = só "Nº da OS")
  validade_chave_frete: '2027-11-29' // token "Johen" do Melhor Envio (frete automático do site), criado em 29/11/2026
};
