// Configurações da gráfica e tela "Mais".
import { obter, salvar, usuarioAtual, sair } from '../db.js';
import { PADRAO } from '../whatsapp.js';
import { esc, avisar, titulo, lerForm, confirmar, ICONE } from '../ui.js';
import { exportarPlanilha } from '../exportar.js';
import { estadoPush, ativarPush, desativarPush, testarLembrete } from '../lembrete.js';
import { NEGOCIO_PADRAO } from '../config.js';
import { RAMOS, ramoDe, nomesEtapas, ETAPAS_MEIO, NOMES_BASE, aplicarRamo, textosRamo } from '../ramos.js';

const DIAS_SEMANA = ['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb'];
const ETAPAS_EDITAVEIS = [...ETAPAS_MEIO, 'pronto', 'entregue'];

// dados do negócio: o padrão vem do arquivo da instalação (js/config.js); o que o cliente salvar aqui vale mais
export const PADRAO_CFG = {
  ...NEGOCIO_PADRAO,
  logo: '',
  validade_dias: 7,
  dias_adesivo: 3,   // adesivo vai pra produção X dias depois de virar pedido, mesmo sem aprovação da arte
  posvenda_ativo: true, // robô de pós-venda manda mensagem sozinho depois do Entregue
  pronto_auto: true,
  lembrete_whatsapp: true, // robô de lembrete (9h e 15h) manda as pendências no WhatsApp do dono
  lembrete_push: true,     // …e notificação nos aparelhos ativados
  lembrete_horas: [9, 15],
  lembrete_numero: '',     // vazio = usa o WhatsApp do negócio
  horas_posvenda: 3,    // quantas horas depois do Entregue
  etapas_nomes: {},     // nomes das etapas trocados pelo cliente (o resto vem do ramo, js/ramos.js)
  etapas_ocultas: [],   // etapas do meio que este negócio não usa
  textos: {},
  respostas: null   // respostas prontas das Conversas (null = usa as padrão)
};

// Respostas prontas da tela de Conversas. Marcadores: {cliente} {pix} {recebedor} {endereco} {horario} {grafica}
export const RESPOSTAS_PADRAO = [
  { titulo: 'Recebi', texto: 'Oi, {cliente}! Recebi sim, já estou vendo aqui e te mando o orçamento em instantes. 😊' },
  { titulo: 'Mandar a arte', texto: 'Pode me mandar a arte aqui mesmo (PDF, PNG ou CorelDRAW). Se não tiver arte, a gente cria pra você! 🎨' },
  { titulo: 'Sinal', texto: 'Pra começar a produção, trabalhamos com 50% de sinal e o restante na retirada. Pode ser?' },
  { titulo: 'Pix', texto: 'Segue a chave Pix (e-mail): {pix}\nRecebedor: {recebedor}. Confere esse nome antes de pagar, tá?\n\nO sinal é de 50% do valor. Depois me manda o comprovante do sinal aqui, por favor! 🙏' },
  { titulo: 'Prazo', texto: 'O prazo de produção começa a contar depois da arte aprovada e do sinal. Assim que ficar pronto eu te aviso por aqui!' },
  { titulo: 'Arte pra aprovar', texto: '{cliente}, a arte está pronta! Confere com calma e me diz se posso mandar pra produção ou se quer mudar alguma coisa.' },
  { titulo: 'Pronto', texto: '{cliente}, seu pedido está pronto! 🎉 Pode retirar na loja: {endereco}, {horario}.' },
  { titulo: 'Endereço', texto: 'Estamos na {endereco}. 📍\nAtendimento: {horario}.' },
  { titulo: 'Obrigado', texto: 'Obrigado pela preferência, {cliente}! 💛 Se puder, deixa uma avaliação pra gente no Google, ajuda muito: https://g.page/r/CWKTHinBP02gEAI/review' }
];

// Grava um campo solto das configurações sem mexer nos outros (ex.: ia_auto).
export async function salvarCampoCfg(campo, valor) {
  const cfg = await carregarCfg();
  const u = await usuarioAtual();
  await salvar('configuracoes', { user_id: u.id, dados: { ...cfg, [campo]: valor } });
  cache = { ...cfg, [campo]: valor };
}

export async function salvarRespostas(lista) {
  const cfg = await carregarCfg();
  const u = await usuarioAtual();
  const { respostas, ...resto } = cfg;
  await salvar('configuracoes', { user_id: u.id, dados: { ...resto, respostas: lista } });
  cache = { ...cfg, respostas: lista };
}

let cache = null;
export async function carregarCfg() {
  if (cache) return cache;
  const u = await usuarioAtual();
  let r = null;
  try { r = await obter('configuracoes', u.id); } catch { /* usa o padrão */ }
  cache = { ...PADRAO_CFG, ...(r?.dados || {}), textos: { ...(r?.dados?.textos || {}) } };
  return cache;
}

// "9h, 15h" → [9, 15]
export function lerHoras(txt) {
  const h = [...new Set(String(txt || '').match(/\d{1,2}/g)?.map(Number).filter(x => x >= 0 && x <= 23) || [])].sort((a, b) => a - b);
  return h.length ? h : [9, 15];
}

const NOMES_TEXTO = { orcamento: 'Orçamento', arte: 'Arte para aprovar', pronto: 'Pedido pronto', pronto_correios: 'Pedido pronto (vai pelos Correios)', postagem: 'Pedido postado (código de rastreio)', avaliacao: 'Pedir avaliação no Google (pedido entregue)', cobranca: 'Cobrança' };
const MARCADORES = '{cliente} {produtos} {numero} {itens} {total} {sinal} {prazo} {validade} {pix} {recebedor} {endereco} {horario} {saldo} {grafica} {avaliacao} {rastreio} {rastreio_link}';

// campos de "Dados do negócio" e "Ramo e etapas" do formulário → configurações
export function lerNegocio(d) {
  const ramo = RAMOS[d.ramo] ? d.ramo : 'grafica';
  const base = nomesEtapas({ ramo });
  const etapas_nomes = {};
  for (const k of ETAPAS_EDITAVEIS) { const v = String(d['etapa_' + k] || '').trim(); if (v && v !== base[k]) etapas_nomes[k] = v.slice(0, 40); }
  const hora = (v, padrao, min, max) => { const n = parseInt(v, 10); return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : padrao; };
  const abre = hora(d.abre_hora, 9, 0, 23), fecha = hora(d.fecha_hora, 18, 1, 24);
  return {
    ramo, etapas_nomes, etapas_ocultas: ETAPAS_MEIO.filter(k => !d['usa_' + k]),
    dias_abertos: [0, 1, 2, 3, 4, 5, 6].filter(i => d['dia_' + i]),
    abre_hora: abre, fecha_hora: Math.max(fecha, abre + 1),
    dono_nome: String(d.dono_nome || '').trim(), email: String(d.email || '').trim(),
    descricao: String(d.descricao || '').trim(), produtos_texto: String(d.produtos_texto || '').trim(),
    site: String(d.site || '').trim(), link_avaliacao: String(d.link_avaliacao || '').trim(), catalogo_url: String(d.catalogo_url || '').trim()
  };
}

export async function montar(el) {
  titulo('Configurações');
  const cfg = await carregarCfg();
  el.innerHTML = `
    <form id="f-cfg" class="cartao">
      <h3>Dados do negócio</h3>
      <p class="sub">Aparecem no PDF do orçamento, nas mensagens de WhatsApp e no que a IA responde.</p>
      <label class="campo"><span>Nome</span><input name="nome" value="${esc(cfg.nome)}" required></label>
      <div class="grade-2">
        <label class="campo"><span>CNPJ</span><input name="cnpj" value="${esc(cfg.cnpj)}"></label>
        <label class="campo"><span>WhatsApp</span><input name="whatsapp" value="${esc(cfg.whatsapp)}" inputmode="tel"></label>
      </div>
      <label class="campo"><span>Endereço</span><input name="endereco" value="${esc(cfg.endereco)}"></label>
      <div class="grade-2">
        <label class="campo"><span>Instagram</span><input name="instagram" value="${esc(cfg.instagram)}"></label>
        <label class="campo"><span>Chave Pix</span><input name="pix" value="${esc(cfg.pix)}"></label>
        <label class="campo"><span>Nome do recebedor do Pix</span><input name="recebedor" value="${esc(cfg.recebedor)}"></label>
      </div>
      <label class="campo"><span>Horário (como aparece pro cliente)</span><input name="horario" value="${esc(cfg.horario)}" placeholder="segunda a sábado, das 9h às 18h"></label>
      <div class="campo"><span>Dias e horas em que a loja atende (fora disso a IA responde no WhatsApp)</span>
        <div class="botoes" id="cfg-dias">${DIAS_SEMANA.map((d, i) => `<label class="campo-linha" style="gap:4px;align-items:center"><input type="checkbox" name="dia_${i}" ${(cfg.dias_abertos || []).map(Number).includes(i) ? 'checked' : ''}> ${d}</label>`).join('')}</div>
        <div class="grade-2"><label class="campo"><span>Abre às (hora)</span><input name="abre_hora" type="number" min="0" max="23" value="${esc(cfg.abre_hora ?? 9)}" inputmode="numeric"></label>
          <label class="campo"><span>Fecha às (hora)</span><input name="fecha_hora" type="number" min="1" max="24" value="${esc(cfg.fecha_hora ?? 18)}" inputmode="numeric"></label></div></div>
      <div class="grade-2">
        <label class="campo"><span>Nome do responsável (a IA fala "o Fulano te manda o orçamento")</span><input name="dono_nome" value="${esc(cfg.dono_nome || '')}"></label>
        <label class="campo"><span>E-mail do negócio</span><input name="email" type="email" value="${esc(cfg.email || '')}"></label>
      </div>
      <label class="campo"><span>O que é o negócio (pra IA): "uma gráfica no bairro X"</span><input name="descricao" value="${esc(cfg.descricao || '')}"></label>
      <label class="campo"><span>Produtos e serviços (pra IA)</span><textarea name="produtos_texto" rows="2">${esc(cfg.produtos_texto || '')}</textarea></label>
      <div class="grade-2">
        <label class="campo"><span>Site / catálogo</span><input name="site" type="url" value="${esc(cfg.site || '')}" placeholder="https://"></label>
        <label class="campo"><span>Link de avaliação no Google</span><input name="link_avaliacao" type="url" value="${esc(cfg.link_avaliacao || '')}" placeholder="https://g.page/r/…/review"></label>
      </div>
      <label class="campo"><span>Preços do site (arquivo produtos.json; vazio = sem catálogo do site)</span><input name="catalogo_url" type="url" value="${esc(cfg.catalogo_url || '')}" placeholder="https://…/produtos.json"></label>

      <h3 style="margin-top:20px">Ramo e etapas dos pedidos</h3>
      <p class="sub">O ramo dá o nome das etapas. Você pode trocar qualquer nome e desmarcar as etapas que seu negócio não usa.</p>
      <label class="campo"><span>Ramo do negócio</span><select name="ramo" id="cfg-ramo">${Object.entries(RAMOS).map(([k, r]) => `<option value="${k}" ${(cfg.ramo || 'grafica') === k ? 'selected' : ''}>${esc(r.nome)}</option>`).join('')}</select></label>
      <div id="cfg-etapas"></div>
      <label class="campo"><span>Validade do orçamento (dias)</span><input name="validade_dias" type="number" min="1" max="90" value="${esc(cfg.validade_dias)}" inputmode="numeric"></label>
      <label class="campo"><span>Adesivos: mandar pra produção depois de quantos dias do pedido</span><input name="dias_adesivo" type="number" min="1" max="60" value="${esc(cfg.dias_adesivo)}" inputmode="numeric"></label>
      <p class="sub">Passado esse prazo, o hub avisa pra mandar o adesivo pra produção, mesmo sem a aprovação da arte.</p>
      <h3 style="margin-top:20px">Frete do site (Melhor Envio)</h3>
      <label class="campo"><span>A chave do Melhor Envio vale até</span><input name="validade_chave_frete" type="date" value="${esc(cfg.validade_chave_frete || '')}"></label>
      <p class="sub">30 dias antes, o Início avisa pra gerar uma chave nova (Melhor Envio › Integrações › Permissões de acesso) e colar na Cloudflare. Sem chave válida, o site para de calcular o frete e passa a combinar pelo WhatsApp.</p>
      <h3 style="margin-top:20px">Robô do aviso de pronto</h3>
      <label class="campo-linha" style="align-items:center;gap:8px"><input type="checkbox" name="pronto_auto" ${cfg.pronto_auto !== false ? 'checked' : ''}> <span>Ligado: avisa o cliente sozinho quando o pedido vira Pronto</span></label>
      <p class="sub">Sai pelo número oficial do hub uns 10 minutos depois (dá tempo de desfazer um clique errado), só das 9h às 20h. Retirada: manda o endereço e o horário da loja. Correios: avisa que vai ser postado e que o rastreio chega depois.</p>
      <h3 style="margin-top:20px">Robô de pós-venda</h3>
      <label class="campo-linha" style="align-items:center;gap:8px"><input type="checkbox" name="posvenda_ativo" ${cfg.posvenda_ativo !== false ? 'checked' : ''}> <span>Ligado: manda mensagem sozinho depois que o pedido vira Entregue</span></label>
      <label class="campo"><span>Mandar quantas horas depois do Entregue</span><input name="horas_posvenda" type="number" min="1" max="72" value="${esc(cfg.horas_posvenda ?? 3)}" inputmode="numeric"></label>
      <p class="sub">Sai pelo número oficial do hub, agradecendo, perguntando se ficou tudo certo e com o botão "Avaliar no Google". Só manda das 10h às 20h; se cair fora desse horário, vai às 10h do dia seguinte.</p>
      <h3 style="margin-top:20px">Lembretes das pendências</h3>
      <p class="sub">Nos horários abaixo o hub avisa o que precisa de atenção (adesivos pra produção, atrasados, prontos parados, Correios, orçamentos…). Se não tiver nada pendente, não manda nada.</p>
      <label class="campo"><span>Horários (separe com vírgula)</span><input name="lembrete_horas" value="${esc((cfg.lembrete_horas || [9, 15]).map(h => h + 'h').join(', '))}" placeholder="9h, 15h" autocomplete="off"></label>
      <label class="campo-linha" style="align-items:center;gap:8px"><input type="checkbox" name="lembrete_whatsapp" ${cfg.lembrete_whatsapp !== false ? 'checked' : ''}> <span>Mandar no WhatsApp (pelo número oficial do hub)</span></label>
      <label class="campo"><span>WhatsApp que recebe o lembrete</span><input name="lembrete_numero" value="${esc(cfg.lembrete_numero || '')}" placeholder="${esc(cfg.whatsapp)} (o da gráfica)" inputmode="tel"></label>
      <label class="campo-linha" style="align-items:center;gap:8px"><input type="checkbox" name="lembrete_push" ${cfg.lembrete_push !== false ? 'checked' : ''}> <span>Mandar notificação nos aparelhos ativados</span></label>
      <div class="cartao" style="margin:8px 0;padding:12px" id="cfg-push">
        <b>Notificação neste aparelho</b> <span class="selo" id="cfg-push-estado">…</span>
        <p class="sub" id="cfg-push-dica"></p>
        <div class="botoes"><button type="button" class="btn btn-peq btn-primario" id="cfg-push-ativar" hidden>Ativar neste aparelho</button>
          <button type="button" class="btn btn-peq" id="cfg-push-desativar" hidden>Desativar neste aparelho</button>
          <button type="button" class="btn btn-peq" id="cfg-push-teste" hidden>Testar notificação aqui</button></div>
      </div>
      <button type="button" class="btn btn-bloco" id="cfg-lembrete-teste">Mandar o lembrete agora (WhatsApp + notificação)</button>
      <p class="sub">No PC, a notificação chega com o Chrome aberto (pode estar minimizado). No celular, chega mesmo com o hub fechado. No iPhone, só com o hub instalado na tela inicial.</p>
      <div class="campo"><span>Logo do PDF</span>
        <div class="campo-linha" style="align-items:center">
          <img id="cfg-logo" src="${esc(cfg.logo || 'img/logo-wordmark.webp')}" alt="" style="height:40px;max-width:160px;object-fit:contain;background:#fff;border-radius:8px;padding:4px">
          <input type="file" id="cfg-logo-arq" accept="image/png,image/jpeg,image/webp" style="flex:1;min-width:0">
        </div>
        <button type="button" class="btn btn-peq" id="cfg-logo-padrao" ${cfg.logo ? '' : 'hidden'}>Usar a logo padrão</button>
      </div>
      <h3 style="margin-top:20px">Mensagens de WhatsApp</h3>
      <p class="sub">Marcadores que viram dados: ${esc(MARCADORES)}</p>
      ${Object.keys(NOMES_TEXTO).map(k => `
        <label class="campo"><span>${NOMES_TEXTO[k]}</span>
          <textarea name="texto_${k}" rows="9">${esc(cfg.textos[k] || PADRAO[k])}</textarea></label>
        <button type="button" class="btn btn-peq" data-padrao="${k}">Voltar ao padrão</button>`).join('')}
      <button class="btn btn-primario btn-bloco" type="submit">Salvar configurações</button>
    </form>
    <div class="cartao">
      <h3>Backup</h3>
      <p class="sub">Baixa uma planilha Excel com clientes, pedidos e pagamentos.</p>
      <button class="btn btn-bloco" id="cfg-exportar">Exportar planilha</button>
    </div>
    <button class="btn btn-perigo btn-bloco" id="cfg-sair">Sair da conta</button>`;

  let logo = cfg.logo;
  const img = el.querySelector('#cfg-logo');
  el.querySelector('#cfg-logo-arq').addEventListener('change', e => {
    const f = e.target.files[0]; if (!f) return;
    if (f.size > 300 * 1024) { avisar('Logo muito grande (máximo 300 KB)', 'erro'); e.target.value = ''; return; }
    const r = new FileReader();
    r.onload = () => { logo = r.result; img.src = logo; el.querySelector('#cfg-logo-padrao').hidden = false; };
    r.readAsDataURL(f);
  });
  el.querySelector('#cfg-logo-padrao').addEventListener('click', e => { logo = ''; img.src = 'img/logo-wordmark.webp'; e.target.hidden = true; });
  el.querySelectorAll('[data-padrao]').forEach(b => b.addEventListener('click', () => {
    el.querySelector(`[name="texto_${b.dataset.padrao}"]`).value = PADRAO[b.dataset.padrao];
  }));

  // notificação neste aparelho (lembrete das pendências)
  const DICAS = {
    'sem-suporte': ['não disponível', 'Este navegador não recebe notificações. No iPhone, instale o hub na tela inicial (Compartilhar › Adicionar à Tela de Início) e abra por lá.'],
    bloqueado: ['bloqueada', 'O navegador está bloqueando. Clique no cadeado ao lado do endereço › Notificações › Permitir, e recarregue.'],
    ativo: ['ativa', 'Este aparelho recebe o lembrete nos horários acima.'],
    desligado: ['desligada', 'Toque em "Ativar neste aparelho" e permita as notificações.']
  };
  async function mostrarPush() {
    const st = await estadoPush().catch(() => 'sem-suporte');
    const [rot, dica] = DICAS[st];
    const selo = el.querySelector('#cfg-push-estado');
    if (!selo) return;
    selo.textContent = rot; selo.className = 'selo ' + (st === 'ativo' ? 'ok' : st === 'desligado' ? '' : 'alerta');
    el.querySelector('#cfg-push-dica').textContent = dica;
    el.querySelector('#cfg-push-ativar').hidden = st !== 'desligado';
    el.querySelector('#cfg-push-desativar').hidden = st !== 'ativo';
    el.querySelector('#cfg-push-teste').hidden = st !== 'ativo';
  }
  mostrarPush();
  const ocupado = async (b, fn) => { b.disabled = true; try { await fn(); } catch (err) { avisar(err.message, 'erro'); } b.disabled = false; mostrarPush(); };
  el.querySelector('#cfg-push-ativar').addEventListener('click', e => ocupado(e.currentTarget, async () => { await ativarPush(); avisar('Notificação ativada neste aparelho'); }));
  el.querySelector('#cfg-push-desativar').addEventListener('click', e => ocupado(e.currentTarget, async () => { await desativarPush(); avisar('Notificação desativada neste aparelho'); }));
  el.querySelector('#cfg-push-teste').addEventListener('click', e => ocupado(e.currentTarget, async () => {
    const r = await testarLembrete({ soEsteAparelho: true });
    avisar(r.push?.ok ? 'Notificação enviada: deve aparecer em instantes' : 'Não chegou: ' + (r.push?.erros?.[0] || r.push?.erro || 'aparelho não encontrado'), r.push?.ok ? undefined : 'erro');
  }));
  el.querySelector('#cfg-lembrete-teste').addEventListener('click', e => ocupado(e.currentTarget, async () => {
    const r = await testarLembrete();
    const w = r.whatsapp?.ok ? 'WhatsApp enviado' : 'WhatsApp: ' + (r.whatsapp?.cod === 132001 ? 'o modelo ainda está esperando aprovação da Meta' : r.whatsapp?.erro || r.whatsapp?.pulou || 'não foi');
    const p = r.push?.ok ? `notificação em ${r.push.ok} ${r.push.ok === 1 ? 'aparelho' : 'aparelhos'}` : 'nenhum aparelho com notificação ativada';
    avisar(`${w} · ${p}`, r.whatsapp?.ok || r.push?.ok ? undefined : 'erro');
  }));

  // etapas: o nome do ramo aparece apagado (placeholder); escrever troca o nome; desmarcar = o negócio não usa a etapa
  const ocultasAgora = new Set(cfg.etapas_ocultas || []);
  el.querySelector('#cfg-etapas').innerHTML = ETAPAS_EDITAVEIS.map(k => `<div class="campo-linha" style="align-items:center;gap:10px">
      ${ETAPAS_MEIO.includes(k) ? `<input type="checkbox" name="usa_${k}" ${ocultasAgora.has(k) ? '' : 'checked'} title="Usar esta etapa" aria-label="Usar a etapa ${esc(NOMES_BASE[k])}">` : '<span style="width:20px;flex:none"></span>'}
      <label class="campo" style="flex:1"><span data-etapa-rotulo="${k}"></span><input name="etapa_${k}" value="${esc((cfg.etapas_nomes || {})[k] || '')}" autocomplete="off"></label></div>`).join('');
  const atualizarEtapas = () => {
    const base = nomesEtapas({ ramo: el.querySelector('#cfg-ramo').value });
    ETAPAS_EDITAVEIS.forEach(k => {
      el.querySelector(`[name="etapa_${k}"]`).placeholder = base[k];
      el.querySelector(`[data-etapa-rotulo="${k}"]`).textContent = `Etapa "${base[k]}"${ETAPAS_MEIO.includes(k) ? ' (desmarque se não usa)' : ''}`;
    });
  };
  atualizarEtapas();
  el.querySelector('#cfg-ramo').addEventListener('change', atualizarEtapas);

  el.querySelector('#f-cfg').addEventListener('submit', async e => {
    e.preventDefault();
    const d = lerForm(e.target);
    const textos = {};
    for (const k of Object.keys(NOMES_TEXTO)) {
      const v = e.target[`texto_${k}`].value;
      if (v.trim() && v.trim() !== PADRAO[k].trim()) textos[k] = v;
    }
    const anterior = await carregarCfg();
    const dados = { ...anterior, nome: d.nome, cnpj: d.cnpj, whatsapp: d.whatsapp, endereco: d.endereco, instagram: d.instagram,
      pix: d.pix, recebedor: d.recebedor, horario: d.horario, validade_dias: Math.max(1, parseInt(d.validade_dias, 10) || 7),
      dias_adesivo: Math.min(60, Math.max(1, parseInt(d.dias_adesivo, 10) || 3)),
      posvenda_ativo: !!d.posvenda_ativo, pronto_auto: !!d.pronto_auto, horas_posvenda: Math.min(72, Math.max(1, parseInt(d.horas_posvenda, 10) || 3)),
      lembrete_whatsapp: !!d.lembrete_whatsapp, lembrete_push: !!d.lembrete_push, lembrete_numero: String(d.lembrete_numero || '').trim(),
      lembrete_horas: lerHoras(d.lembrete_horas),
      validade_chave_frete: /^\d{4}-\d{2}-\d{2}$/.test(d.validade_chave_frete || '') ? d.validade_chave_frete : '', logo, textos,
      ...lerNegocio(d) };
    const btn = e.target.querySelector('[type=submit]'); btn.disabled = true;
    try {
      const u = await usuarioAtual();
      await salvar('configuracoes', { user_id: u.id, dados });
      cache = { ...PADRAO_CFG, ...dados, textos: { ...dados.textos } };
      aplicarRamo(cache);
      avisar('Configurações salvas');
    } catch (err) { avisar(err.message, 'erro'); }
    btn.disabled = false;
  });

  el.querySelector('#cfg-exportar').addEventListener('click', async e => {
    e.target.disabled = true;
    try { await exportarPlanilha(); avisar('Planilha baixada'); }
    catch (err) { avisar(err.message, 'erro'); }
    e.target.disabled = false;
  });
  el.querySelector('#cfg-sair').addEventListener('click', async () => {
    if (await confirmar('Sair da conta neste aparelho?', { ok: 'Sair', perigo: true })) { await sair(); location.hash = ''; location.reload(); }
  });
}

export async function montarMais(el) {
  titulo('Mais');
  const cfg = await carregarCfg().catch(() => ({}));
  const item = (href, nome, det) => `<li><a class="lista-item" href="${href}"><span class="meio"><span class="nome">${nome}</span><span class="det">${det}</span></span>${ICONE.seta.replace('<svg', '<svg width="20" height="20" fill="none" stroke="currentColor" stroke-width="2"')}</a></li>`;
  el.innerHTML = `<ul class="lista">
    ${item('#balcao', 'Balcão', textosRamo(cfg).balcaoSub.replace('.', ''))}
    ${item('#desempenho', 'Desempenho', 'Gráficos de vendas, pedidos, clientes e WhatsApp')}
    ${item('#historico', 'Histórico', 'Tudo que foi pago: sinais, pagamentos e balcão')}
    ${item('#receber', 'A receber', 'Quem deve e quanto, registrar pagamento')}
    ${item('#produtos', 'Produtos e preços', 'Catálogo do site e criar produto novo')}
    ${item('#pedidos/lixeira', 'Lixeira', 'Pedidos excluídos nos últimos 30 dias')}
    ${item('#configuracoes', 'Configurações', 'Dados da gráfica, mensagens, backup, sair')}
  </ul>`;
}
