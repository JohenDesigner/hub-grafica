// Temas visuais por cliente (usados pelo instalador ao gerar o app).
// app.icones: troca os desenhos do menu. app.cores: tons extras além da cor principal.

const svg = (corpo) => `<svg viewBox="0 0 24 24" aria-hidden="true">${corpo}</svg>`;

// "clinica": instrumentos médicos (pronto-socorro do celular, clínicas, consultórios)
export const ICONES = {
  clinica: {
    inicio: svg('<path d="M3.5 10.5 12 4l8.5 6.5V20a1 1 0 0 1-1 1h-15a1 1 0 0 1-1-1z"/><path d="M12 9.5v6M9 12.5h6"/>'), // hospital
    conversas: svg('<path d="M20 11.5a8 8 0 0 1-11.6 7.1L4 20l1.4-4.2A8 8 0 1 1 20 11.5z"/><path d="M7.2 11.6h2.1l1.4-2.6 2.2 5.2 1.4-2.6h2.5"/>'), // conversa com batimento
    orcamento: svg('<rect x="5" y="4" width="14" height="17" rx="2"/><rect x="9" y="2.5" width="6" height="3.2" rx="1"/><path d="M12 10v6M9 13h6"/>'), // prontuário
    pedidos: svg('<rect x="3.5" y="7.5" width="17" height="12.5" rx="2"/><path d="M9 7.5V5.5a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2"/><path d="M12 10.8v6M9 13.8h6"/>'), // maleta de primeiros socorros
    produtos: svg('<path d="M10.3 4.9a4.6 4.6 0 0 1 6.5 6.5l-5.6 5.6a4.6 4.6 0 0 1-6.5-6.5z"/><path d="M7.5 7.7l6.5 6.5"/>'), // cápsula de remédio
    clientes: svg('<path d="M5.5 3.5v5a4.5 4.5 0 0 0 9 0v-5"/><path d="M10 13v1.5a4.5 4.5 0 0 0 9 0V12"/><circle cx="19" cy="10" r="2"/>'), // estetoscópio
    balcao: svg('<rect x="3" y="4" width="18" height="12.5" rx="2"/><path d="M6 10.5h3l1.5-3 3 6 1.5-3H18"/><path d="M9 20.5h6M12 16.5v4"/>'), // monitor cardíaco
  },
};

// troca o desenho de cada item do menu (e do botão do balcão) pelo do tema
export function aplicarIcones(html, tema) {
  const t = ICONES[tema];
  if (!t) { if (tema) throw new Error(`Tema de ícones "${tema}" não existe. Use: ${Object.keys(ICONES).join(', ')}`); return html; }
  for (const [rota, novo] of Object.entries(t)) {
    const re = rota === 'balcao'
      ? /(<button id="fab-balcao"[^>]*>)<svg[^>]*>[\s\S]*?<\/svg>/
      : new RegExp(`(<a href="#${rota}" data-rota="${rota}">(?:<span class="nav-ico">)?)<svg[^>]*>[\\s\\S]*?<\\/svg>`);
    if (!re.test(html)) throw new Error(`Não achei o ícone "${rota}" no index.html`);
    html = html.replace(re, (_, antes) => antes + novo);
  }
  return html;
}

// tons extras: app.cores = { claro, escuro } (links, destaques e textos de apoio)
export function estiloCores(app) {
  const c = app.cor, x = app.cores || {};
  let css = '';
  if (c) css += `:root{--laranja:${c};--laranja-esc:color-mix(in srgb,${c} 85%,#000);--t-laranja:color-mix(in srgb,${c} 14%,#fff)}@media (prefers-color-scheme:dark){:root{--t-laranja:color-mix(in srgb,${c} 22%,#000)}}`;
  if (x.claro) css += `:root{--amarelo:${x.claro};--turquesa:${x.claro};--t-turquesa:color-mix(in srgb,${x.claro} 14%,#fff)}@media (prefers-color-scheme:dark){:root{--turquesa-esc:${x.claro};--t-turquesa:color-mix(in srgb,${x.claro} 20%,#000)}}`;
  if (x.escuro) css += `@media (prefers-color-scheme:light){:root{--azul:${x.escuro};--turquesa-esc:${x.escuro};--t-azul:color-mix(in srgb,${x.escuro} 10%,#fff)}}`;
  if (x.claro && x.escuro) css += `@media (prefers-color-scheme:dark){:root{--turquesa-esc:${x.claro};--azul:color-mix(in srgb,${x.claro} 70%,#fff)}}`;
  return css;
}
