import { createClient } from "npm:@supabase/supabase-js@2";
import { resumoProdutos } from "./resumo.js";
import { lerInstancia, type Instancia, type Negocio } from "./instancia.ts";

// Robô de pós-venda: algumas horas depois do pedido virar "Entregue", manda sozinho pelo número
// oficial do hub uma mensagem (modelo aprovado pela Meta) agradecendo, perguntando se ficou tudo
// certo e pedindo avaliação no Google. Quem chama é o agendador do banco (pg_cron) a cada 15 min.
// dono, número oficial e dados do negócio vêm da instalação (tabela instancia + Configurações)
let I: Instancia;
const G = "https://graph.facebook.com/v25.0";
const HORA_INICIO = 10, HORA_FIM = 20; // só manda das 10h às 20h (horário de Brasília)

const sb = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
const json = (d: unknown, status = 200) => Response.json(d, { status });
const meta = (caminho: string, init: RequestInit = {}) =>
  fetch(`${G}/${caminho}`, { ...init, headers: { Authorization: `Bearer ${Deno.env.get("WHATSAPP_TOKEN")}`, "Content-Type": "application/json" } })
    .then(async (r) => ({ ok: r.ok, status: r.status, d: await r.json() }));

export function horaBrasilia(agora = new Date()) {
  return Number(new Intl.DateTimeFormat("en-GB", { timeZone: "America/Sao_Paulo", hour: "2-digit", hour12: false }).format(agora)) % 24;
}
export function telefone(cad: string) {
  let n = String(cad || "").replace(/\D/g, "");
  if (!n) return "";
  if (!n.startsWith("55") || n.length < 12) n = "55" + n;
  return n.length >= 12 && n.length <= 13 ? n : "";
}
const primeiroNome = (nome: string) => (String(nome || "").trim().split(/\s+/)[0] || "tudo bem").replace(/^./, (c) => c.toUpperCase());

// Modelos aprovados pela Meta, do preferido pro mais antigo: se o primeiro ainda não foi aprovado, usa o seguinte.
// {{2}} = resumo dos produtos (js/resumo.js). Johen não quer nº do pedido na mensagem: o cliente não sabe o que é.
// (O modelo antigo "posvenda_avaliacao" citava o nº e foi tirado da lista; se nenhum estiver aprovado, o pedido espera na fila.)
type Dados = { nome: string; produto: string; numero: string };
// O texto é montado com o nome do negócio (Configurações). Ele vai pra Meta só ao CRIAR o modelo (criar_modelo);
// no envio, a Meta usa o texto que aprovou. Aqui ele serve pra guardar a mensagem nas Conversas.
export const modelosPosvenda = (n: Pick<Negocio, "nome">): { nome: string; segundo: "produto" | "numero"; exemplo: string; texto: string }[] => [
  { nome: "posvenda_produto_v2", segundo: "produto", exemplo: "cartões de visita", texto: `Oi, {{1}}! 👋 Aqui é da ${n.nome}.\n\nSeu pedido de {{2}} foi entregue! 📦\nFicou tudo certinho? Se precisar de ajuste, é só responder aqui.\n\nGostou? Avalia a gente no Google, leva 1 minutinho e ajuda muito! ⭐💛` },
  { nome: "posvenda_produto", segundo: "produto", exemplo: "cartões de visita", texto: `Oi, {{1}}! 👋 Aqui é da ${n.nome} 🎨\n\nSeu pedido de {{2}} foi entregue! 📦✅\nFicou tudo certinho? Se precisar de ajuste, é só responder aqui 💬\n\nGostou? ⭐ Avalia a gente no Google, leva 1 minutinho e ajuda muito! 🙏💛` },
];
// manda o primeiro modelo que a Meta aceitar (modelo inexistente/não aprovado/pausado = tenta o próximo)
async function enviarModelo(para: string, dados: Dados) {
  let r: any = null;
  for (const m of modelosPosvenda(I.negocio)) {
    const segundo = dados[m.segundo];
    r = await meta(`${I.phoneId}/messages`, {
      method: "POST",
      body: JSON.stringify({
        messaging_product: "whatsapp", to: para, type: "template",
        template: { name: m.nome, language: { code: "pt_BR" }, components: [{ type: "body", parameters: [{ type: "text", text: dados.nome }, { type: "text", text: segundo }] }] },
      }),
    });
    r.modelo = m;
    r.texto = m.texto.replace("{{1}}", dados.nome).replace("{{2}}", segundo);
    if (r.ok || ![132001, 132015, 132016].includes(Number(r.d?.error?.code))) return r;
  }
  return r;
}

// Teste pedido por Johen: assim que o modelo da linha for aprovado, manda uma vez pro número dela (tabela robo_teste).
async function testesPendentes() {
  const { data: pend } = await sb.from("robo_teste").select("*").is("enviado_em", null).limit(5);
  if (!pend?.length) return [];
  const st = await meta(`${I.wabaId}/message_templates?fields=name,status&limit=50`);
  const aprovados = new Set((st.d?.data || []).filter((m: any) => m.status === "APPROVED").map((m: any) => m.name));
  const feitos = [];
  for (const t of pend) {
    if (!aprovados.has(t.modelo)) continue;
    const r = await enviarModelo(telefone(t.para), { nome: t.nome, produto: t.produto, numero: "0" });
    await sb.from("robo_teste").update({ enviado_em: new Date().toISOString(), resultado: `${r.modelo?.nome}: ${r.ok ? "aceito" : JSON.stringify(r.d?.error || r.d).slice(0, 300)}` }).eq("id", t.id);
    feitos.push({ teste: t.para, ok: r.ok });
  }
  return feitos;
}

// ---------- aviso de "pedido pronto" (categoria UTILIDADE na Meta) ----------
// Sai ~10 min depois do pedido virar Pronto (dá tempo de desfazer um clique errado), das 9h às 20h.
// Retirada na loja ou Correios (lido das linhas "Entrega: Correios…" das observações, igual ao hub).
const PRONTO_MINUTOS = 10, PRONTO_INICIO = 9, PRONTO_FIM = 20;
// endereço e horário vêm das Configurações (o texto aprovado pela Meta é o que foi criado com eles)
const maiuscula = (t: string) => t.replace(/^./, (c) => c.toUpperCase());
export const modelosPronto = (n: Pick<Negocio, "nome" | "endereco" | "horario">) => ({
  retirada: { nome: "pedido_pronto_retirada", texto: `Oi, {{1}}! Seu pedido de {{2}} está pronto. ✅\n\nPode retirar na ${n.nome}:${n.endereco ? "\n" + n.endereco : ""}${n.horario ? "\n" + maiuscula(n.horario) + "." : ""}\n\nQualquer dúvida, é só responder esta mensagem.` },
  correios: { nome: "pedido_pronto_correios", texto: "Oi, {{1}}! Seu pedido de {{2}} está pronto. ✅\n\nAgora ele vai ser postado nos Correios. Assim que postar, a gente te manda o código de rastreio por aqui. 📦\n\nQualquer dúvida, é só responder esta mensagem." },
});
const vaiCorreios = (obs: string) => /^Entrega: Correios/m.test(String(obs || ""));

async function rodarProntos(cfg: any) {
  if (cfg.pronto_auto === false) return { pulou: "desligado" };
  const hora = horaBrasilia();
  if (hora < PRONTO_INICIO || hora >= PRONTO_FIM) return { pulou: "fora do horário", hora };
  const ate = new Date(Date.now() - PRONTO_MINUTOS * 60e3).toISOString();
  const desde = new Date(Date.now() - 3 * 864e5).toISOString(); // pronto há mais de 3 dias sem aviso: não manda atrasado
  const { data: fichas, error } = await sb.from("fichas").select("id, numero, itens, observacoes, cliente_id, clientes(nome, whatsapp)")
    .eq("user_id", I.dono).eq("etapa", "pronto").is("pronto_aviso_status", null).is("excluido_em", null)
    .lte("etapa_em", ate).gte("etapa_em", desde).order("etapa_em").limit(20);
  if (error) return { erro: error.message };
  const feitos: unknown[] = [];
  for (const f of fichas || []) {
    const { data: pego } = await sb.from("fichas").update({ pronto_aviso_status: "enviando" }).eq("id", f.id).is("pronto_aviso_status", null).select("id");
    if (!pego?.length) continue;
    const cli: any = f.clientes || {};
    const para = telefone(cli.whatsapp);
    if (!para) {
      await sb.from("fichas").update({ pronto_aviso_status: "sem_whatsapp", pronto_aviso_em: new Date().toISOString() }).eq("id", f.id);
      feitos.push({ numero: f.numero, status: "sem_whatsapp" }); continue;
    }
    const mp = modelosPronto(I.negocio);
    const m = vaiCorreios(f.observacoes) ? mp.correios : mp.retirada;
    const nome = primeiroNome(cli.nome), produto = resumoProdutos(f.itens, cli.nome);
    const r = await meta(`${I.phoneId}/messages`, {
      method: "POST",
      body: JSON.stringify({ messaging_product: "whatsapp", to: para, type: "template",
        template: { name: m.nome, language: { code: "pt_BR" }, components: [{ type: "body", parameters: [{ type: "text", text: nome }, { type: "text", text: produto }] }] } }),
    });
    if (!r.ok) {
      const cod = Number(r.d?.error?.code);
      if ([132001, 132015, 132016, 130429, 131048, 131056, 4, 80007].includes(cod) || r.d?.error?.is_transient || r.status >= 500) {
        await sb.from("fichas").update({ pronto_aviso_status: null }).eq("id", f.id); // modelo não aprovado ainda / falha passageira: tenta depois
        return { esperando: true, cod, msg: r.d?.error?.message, feitos };
      }
      const msg = String(r.d?.error?.error_user_msg || r.d?.error?.message || "recusado").slice(0, 180);
      await sb.from("fichas").update({ pronto_aviso_status: "erro: " + msg, pronto_aviso_em: new Date().toISOString() }).eq("id", f.id);
      feitos.push({ numero: f.numero, status: "erro", msg }); continue;
    }
    await sb.from("whatsapp_mensagens").insert({
      user_id: I.dono, wa_msg_id: r.d.messages?.[0]?.id ?? null, direcao: "enviada", telefone: para, tipo: "pronto",
      texto: m.texto.replace("{{1}}", nome).replace("{{2}}", produto), cliente_id: f.cliente_id, ficha_id: f.id, status: "sent", lida: true,
    });
    await sb.from("fichas").update({ pronto_aviso_status: "enviado", pronto_aviso_em: new Date().toISOString() }).eq("id", f.id);
    feitos.push({ numero: f.numero, status: "enviado", modelo: m.nome });
  }
  return { ok: true, feitos };
}

async function rodar() {
  // teste pro número da Johen só das 8h às 22h, pra não acordar ninguém
  const h = horaBrasilia();
  const testes = h >= 8 && h < 22 ? await testesPendentes().catch((e) => [{ erro: String(e) }]) : [];
  const prontos = await rodarProntos(I.cfg).catch((e) => ({ erro: String(e) }));
  const r = await rodarPedidos();
  return { ...r, prontos, ...(testes.length ? { testes } : {}) };
}

async function rodarPedidos() {
  const cfg = I.cfg;
  if (cfg.posvenda_ativo === false) return { pulou: "desligado" };
  const hora = horaBrasilia();
  if (hora < HORA_INICIO || hora >= HORA_FIM) return { pulou: "fora do horário", hora };
  const horas = Math.min(72, Math.max(1, Number(cfg.horas_posvenda) || 3));
  const limite = new Date(Date.now() - horas * 3600e3).toISOString();

  const { data: fichas, error } = await sb.from("fichas").select("id, numero, itens, cliente_id, clientes(nome, whatsapp)")
    .eq("user_id", I.dono).eq("etapa", "entregue").is("posvenda_status", null).is("excluido_em", null)
    .lte("etapa_em", limite).order("etapa_em").limit(20);
  if (error) return { erro: error.message };

  const feitos: unknown[] = [];
  for (const f of fichas || []) {
    // reserva a ficha antes de mandar, pra nunca mandar duas vezes
    const { data: pego } = await sb.from("fichas").update({ posvenda_status: "enviando" })
      .eq("id", f.id).is("posvenda_status", null).select("id");
    if (!pego?.length) continue;
    const cli: any = f.clientes || {};
    const para = telefone(cli.whatsapp);
    if (!para) {
      await sb.from("fichas").update({ posvenda_status: "sem_whatsapp", posvenda_em: new Date().toISOString() }).eq("id", f.id);
      feitos.push({ numero: f.numero, status: "sem_whatsapp" });
      continue;
    }
    const nome = primeiroNome(cli.nome);
    const r = await enviarModelo(para, { nome, produto: resumoProdutos(f.itens, cli.nome), numero: String(f.numero ?? "") });
    if (!r.ok) {
      const cod = Number(r.d?.error?.code);
      // modelo ainda não aprovado/pausado, limite ou falha passageira: devolve pra fila e tenta na próxima rodada
      if ([132001, 132015, 132016, 130429, 131048, 131056, 4, 80007].includes(cod) || r.d?.error?.is_transient || r.status >= 500) {
        await sb.from("fichas").update({ posvenda_status: null }).eq("id", f.id);
        return { esperando: true, cod, msg: r.d?.error?.message, feitos };
      }
      const msg = String(r.d?.error?.error_user_msg || r.d?.error?.message || "recusado").slice(0, 180);
      await sb.from("fichas").update({ posvenda_status: "erro: " + msg, posvenda_em: new Date().toISOString() }).eq("id", f.id);
      feitos.push({ numero: f.numero, status: "erro", msg });
      continue;
    }
    const texto = r.texto +"\n\n[Avaliar no Google] " + I.negocio.linkAvaliacao;
    await sb.from("whatsapp_mensagens").insert({
      user_id: I.dono, wa_msg_id: r.d.messages?.[0]?.id ?? null, direcao: "enviada", telefone: para, tipo: "posvenda", texto,
      cliente_id: f.cliente_id, ficha_id: f.id, status: "sent", lida: true,
    });
    await sb.from("fichas").update({ posvenda_status: "enviado", posvenda_em: new Date().toISOString() }).eq("id", f.id);
    feitos.push({ numero: f.numero, status: "enviado" });
  }
  return { ok: true, horas, feitos };
}

Deno.serve(async (req) => {
  // só o agendador do banco (ou quem tem a chave guardada no banco) pode chamar
  const { data: k } = await sb.from("robo_chave").select("chave").limit(1).maybeSingle();
  if (!k?.chave || req.headers.get("x-robo-chave") !== k.chave) return json({ erro: "Sem permissao" }, 403);
  I = await lerInstancia(sb, { fresco: true });
  const acao = new URL(req.url).searchParams.get("acao") || "rodar";
  try {
    if (acao === "status") {
      const [num, modelos] = await Promise.all([
        meta(`${I.phoneId}?fields=display_phone_number,verified_name,name_status,status,quality_rating,messaging_limit_tier`),
        meta(`${I.wabaId}/message_templates?fields=name,status,category,language,rejected_reason&limit=50`),
      ]);
      return json({ numero: num.d, modelos: modelos.d });
    }
    // perfil comercial do número oficial (recado, descrição, endereço, e-mail, sites, categoria e foto)
    if (acao === "perfil") {
      return json(await meta(`${I.phoneId}/whatsapp_business_profile?fields=about,address,description,email,profile_picture_url,websites,vertical`));
    }
    if (acao === "perfil_salvar") {
      const corpo = await req.json().catch(() => ({}));
      const { foto_url, ...campos } = corpo || {};
      let fotoInfo: unknown = null;
      if (foto_url) {
        const token = Deno.env.get("WHATSAPP_TOKEN")!;
        const img = await fetch(foto_url);
        const tipo = img.headers.get("content-type") || "image/jpeg";
        const bytes = new Uint8Array(await img.arrayBuffer());
        const dbg = await meta(`debug_token?input_token=${token}`);
        const app = dbg.d?.data?.app_id;
        const ses = await meta(`${app}/uploads?file_name=perfil&file_length=${bytes.length}&file_type=${encodeURIComponent(tipo)}`, { method: "POST" });
        const up = await fetch(`${G}/${ses.d?.id}`, { method: "POST", headers: { Authorization: `OAuth ${token}`, file_offset: "0" }, body: bytes })
          .then(async (r) => ({ ok: r.ok, d: await r.json() }));
        fotoInfo = { app, sessao: ses.d, envio: up.d };
        if (up.d?.h) campos.profile_picture_handle = up.d.h;
      }
      const r = await meta(`${I.phoneId}/whatsapp_business_profile`, { method: "POST", body: JSON.stringify({ messaging_product: "whatsapp", ...campos }) });
      return json({ perfil: r, foto: fotoInfo });
    }
    // teste: manda o modelo agora para um número qualquer (não mexe em pedido nenhum)
    if (acao === "teste") {
      const corpo = await req.json().catch(() => ({}));
      const para = telefone(corpo.para);
      if (!para) return json({ erro: "numero invalido" }, 400);
      const r = await enviarModelo(para, { nome: primeiroNome(corpo.nome), produto: String(corpo.produto || "cartões de visita"), numero: String(corpo.numero ?? "0") });
      return json({ para, modelo: r.modelo?.nome, texto: r.texto, ok: r.ok, d: r.d });
    }
    if (acao === "apagar_modelo") {
      const corpo = await req.json().catch(() => ({}));
      if (!corpo.nome) return json({ erro: "falta o nome" }, 400);
      return json(await meta(`${I.wabaId}/message_templates?name=${encodeURIComponent(corpo.nome)}`, { method: "DELETE" }));
    }
    // modelos do aviso de pronto: categoria UTILIDADE (aviso de pedido), sem botão
    if (acao === "criar_modelos_pronto") {
      const res: Record<string, unknown> = {};
      for (const m of Object.values(modelosPronto(I.negocio))) {
        res[m.nome] = await meta(`${I.wabaId}/message_templates`, {
          method: "POST",
          body: JSON.stringify({ name: m.nome, language: "pt_BR", category: "UTILITY",
            components: [{ type: "BODY", text: m.texto, example: { body_text: [["Maria", "cartões de visita"]] } }] }),
        });
      }
      return json(res);
    }
    if (acao === "criar_modelo") {
      const corpo = await req.json().catch(() => ({}));
      const lista = modelosPosvenda(I.negocio);
      const m = lista.find((x) => x.nome === corpo.nome) || lista[0];
      const r = await meta(`${I.wabaId}/message_templates`, {
        method: "POST",
        body: JSON.stringify({
          name: m.nome, language: "pt_BR", category: "MARKETING",
          components: [
            { type: "BODY", text: m.texto, example: { body_text: [["Maria", m.exemplo]] } },
            { type: "BUTTONS", buttons: [{ type: "URL", text: "Avaliar no Google", url: I.negocio.linkAvaliacao }] },
          ],
        }),
      });
      return json(r);
    }
    return json(await rodar());
  } catch (e) {
    console.error(e);
    return json({ erro: String(e) }, 500);
  }
});
