import { createClient } from "npm:@supabase/supabase-js@2";
import { lerInstancia, lojaAberta, type Instancia } from "./instancia.ts";

// Webhook do WhatsApp oficial do hub: recebe as mensagens dos clientes, cadastra, responde fora do horário (IA) e saudação.
// Dono, número oficial e token de verificação vêm da tabela instancia; nome, endereço e horário, das Configurações.
let I: Instancia; // dados desta instalação (lidos a cada chamada, com cache de 1 min)
const SILENCIO_HORAS = 12; // saudacao automatica so se o cliente ficou 12h sem conversar
const ESPERA_IA_MS = 8000;  // espera o cliente terminar de digitar varias mensagens seguidas
const MAX_IA_12H = 10;      // limite de respostas da IA por cliente a cada 12h

const URL_SB = Deno.env.get("SUPABASE_URL")!;
const CHAVE_SERVICO = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const sb = createClient(URL_SB, CHAVE_SERVICO);

async function assinaturaOk(corpo: string, header: string | null): Promise<boolean> {
  const segredo = Deno.env.get("WHATSAPP_APP_SECRET");
  if (!segredo || !header?.startsWith("sha256=")) return false;
  const chave = await crypto.subtle.importKey("raw", new TextEncoder().encode(segredo), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const sig = new Uint8Array(await crypto.subtle.sign("HMAC", chave, new TextEncoder().encode(corpo)));
  const hex = Array.from(sig).map((b) => b.toString(16).padStart(2, "0")).join("");
  const recebido = header.slice(7);
  if (hex.length !== recebido.length) return false;
  let dif = 0;
  for (let i = 0; i < hex.length; i++) dif |= hex.charCodeAt(i) ^ recebido.charCodeAt(i);
  return dif === 0;
}

function textoDa(m: any): string {
  switch (m.type) {
    case "text": return m.text?.body ?? "";
    case "image": return m.image?.caption ?? "";
    case "video": return m.video?.caption ?? "";
    case "document": return m.document?.caption ?? m.document?.filename ?? "";
    case "button": return m.button?.text ?? "";
    case "interactive": return m.interactive?.button_reply?.title ?? m.interactive?.list_reply?.title ?? "";
    case "location": return `${m.location?.name ?? ""} ${m.location?.address ?? ""} (${m.location?.latitude},${m.location?.longitude})`.trim();
    default: return "";
  }
}

// loja aberta: dias e horas das Configurações (horário de Brasília)
const aberta = () => lojaAberta(I.negocio);

export function textoAuto(nome: string, n = I.negocio, estaAberta = aberta()): string {
  const primeiro = (nome || "").trim().split(/\s+/)[0];
  const ola = primeiro ? `Olá, ${primeiro}! 👋` : "Olá! 👋";
  const meio = estaAberta
    ? "Recebemos sua mensagem e já anotamos seu pedido de orçamento. Logo te respondemos com os valores."
    : "Recebemos sua mensagem e já anotamos seu pedido de orçamento. Estamos fechados agora, mas te respondemos assim que abrirmos.";
  const rodape = [n.horario && `🕐 Atendimento: ${n.horario}`, n.endereco && `📍 ${n.endereco}`].filter(Boolean).join("\n");
  return `${ola} Aqui é a *${n.nome}*. ${meio}${rodape ? "\n\n" + rodape : ""}`;
}

async function enviarTexto(para: string, texto: string) {
  const r = await fetch(`https://graph.facebook.com/v25.0/${I.phoneId}/messages`, {
    method: "POST",
    headers: { Authorization: `Bearer ${Deno.env.get("WHATSAPP_TOKEN")}`, "Content-Type": "application/json" },
    body: JSON.stringify({ messaging_product: "whatsapp", to: para, type: "text", text: { body: texto } }),
  });
  const d = await r.json();
  if (!r.ok) { console.error("erro ao responder", d); return null; }
  return d.messages?.[0]?.id ?? null;
}

async function responder(para: string, texto: string, tipo: "auto" | "ia", clienteId: string | null, fichaId: string | null) {
  const id = await enviarTexto(para, texto);
  if (!id) return false;
  await sb.from("whatsapp_mensagens").insert({
    user_id: I.dono, wa_msg_id: id, direcao: "enviada", telefone: para, tipo, texto,
    cliente_id: clienteId, ficha_id: fichaId, status: "sent", lida: true,
  });
  return true;
}

async function iaLigada(): Promise<boolean> {
  const { cfg } = await lerInstancia(sb, { fresco: true }); // lê de novo: o botão da IA tem que valer na hora
  return cfg?.ia_auto !== false; // ligada por padrao
}

// Loja fechada: a IA responde (sem preco). Devolve true se respondeu.
async function responderComIA(m: any, clienteId: string, fichaId: string | null): Promise<boolean> {
  const { data: esta } = await sb.from("whatsapp_mensagens").select("criado_em").eq("wa_msg_id", m.id).maybeSingle();
  await new Promise((r) => setTimeout(r, ESPERA_IA_MS));
  if (esta?.criado_em) {
    const { count: maisNovas } = await sb.from("whatsapp_mensagens").select("id", { count: "exact", head: true })
      .eq("telefone", m.from).eq("direcao", "recebida").gt("criado_em", esta.criado_em);
    if ((maisNovas ?? 0) > 0) return true; // o cliente mandou outra em seguida: a ultima responde por todas
  }
  const desde = new Date(Date.now() - 12 * 3600e3).toISOString();
  const { count: jaIA } = await sb.from("whatsapp_mensagens").select("id", { count: "exact", head: true })
    .eq("telefone", m.from).eq("tipo", "ia").gte("criado_em", desde);
  if ((jaIA ?? 0) >= MAX_IA_12H) return true;

  const r = await fetch(`${URL_SB}/functions/v1/whatsapp-ia`, {
    method: "POST",
    headers: { Authorization: `Bearer ${CHAVE_SERVICO}`, "Content-Type": "application/json" },
    body: JSON.stringify({ cliente_id: clienteId, modo: "auto" }),
  });
  const d = await r.json().catch(() => ({}));
  if (!r.ok || !d.texto) { console.error("IA nao respondeu", r.status, d?.erro); return false; }
  return await responder(m.from, d.texto, "ia", clienteId, fichaId);
}

async function aposReceber(m: any, nome: string, r: any, primeiraEm12h: boolean) {
  try {
    if (!aberta() && r?.cliente_id && await iaLigada()) {
      if (await responderComIA(m, r.cliente_id, r.ficha_id ?? null)) return;
    }
    if (primeiraEm12h) await responder(m.from, textoAuto(nome), "auto", r?.cliente_id ?? null, r?.ficha_id ?? null);
  } catch (e) { console.error("erro aposReceber", e); }
}

async function processar(dados: any) {
  for (const entry of dados.entry ?? []) {
    for (const ch of entry.changes ?? []) {
      const v = ch.value ?? {};
      if (v.metadata?.phone_number_id && v.metadata.phone_number_id !== I.phoneId) continue;
      const nomes: Record<string, string> = {};
      for (const c of v.contacts ?? []) nomes[c.wa_id] = c.profile?.name ?? "";

      for (const m of v.messages ?? []) {
        const desde = new Date(Date.now() - SILENCIO_HORAS * 3600e3).toISOString();
        const { count } = await sb.from("whatsapp_mensagens").select("id", { count: "exact", head: true })
          .eq("telefone", m.from).gte("criado_em", desde);

        const { data: r, error } = await sb.rpc("wa_receber", {
          p_dono: I.dono, p_from: m.from, p_nome: nomes[m.from] ?? "", p_texto: textoDa(m), p_msg_id: m.id, p_tipo: m.type,
        });
        if (error) { console.error("erro wa_receber", error); continue; }
        if (r?.duplicada) continue;
        // responde em segundo plano para devolver 200 rapido a Meta
        const tarefa = aposReceber(m, nomes[m.from] ?? "", r, (count ?? 0) === 0);
        // deno-lint-ignore no-explicit-any
        const rt = (globalThis as any).EdgeRuntime;
        if (rt?.waitUntil) rt.waitUntil(tarefa); else await tarefa;
      }

      for (const s of v.statuses ?? []) {
        await sb.from("whatsapp_mensagens").update({ status: s.status }).eq("wa_msg_id", s.id);
      }
    }
  }
}

Deno.serve(async (req) => {
  const url = new URL(req.url);
  I = await lerInstancia(sb);
  const VERIFY_TOKEN = I.verifyToken;

  if (req.method === "GET") {
    if (VERIFY_TOKEN && url.searchParams.get("hub.mode") === "subscribe" && url.searchParams.get("hub.verify_token") === VERIFY_TOKEN) {
      return new Response(url.searchParams.get("hub.challenge") ?? "", { status: 200 });
    }
    return new Response("forbidden", { status: 403 });
  }
  if (req.method !== "POST") return new Response("ok");

  const corpo = await req.text();
  if (!(await assinaturaOk(corpo, req.headers.get("x-hub-signature-256")))) {
    console.warn("assinatura invalida ou WHATSAPP_APP_SECRET ausente");
    return new Response("assinatura invalida", { status: 401 });
  }
  let dados: any;
  try { dados = JSON.parse(corpo); } catch { return new Response("ok"); }
  try { await processar(dados); } catch (e) { console.error("erro processar", e); }
  return new Response("ok");
});
