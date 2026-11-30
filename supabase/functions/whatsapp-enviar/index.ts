import { createClient } from "npm:@supabase/supabase-js@2";
import { lerInstancia } from "./instancia.ts";

// Envia mensagem de texto do hub para o WhatsApp do cliente (numero do hub).
const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const resp = (d: unknown, status = 200) => new Response(JSON.stringify(d), { status, headers: { ...CORS, "Content-Type": "application/json" } });

const sb = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return resp({ erro: "metodo" }, 405);

  const { dono: DONO, phoneId: PHONE_ID } = await lerInstancia(sb);
  const jwt = (req.headers.get("Authorization") || "").replace(/^Bearer\s+/i, "");
  const { data: u } = await sb.auth.getUser(jwt);
  if (u?.user?.id !== DONO) return resp({ erro: "Sem permissao" }, 403);

  let corpo: any;
  try { corpo = await req.json(); } catch { return resp({ erro: "Pedido invalido" }, 400); }
  const texto = String(corpo.texto || "").trim();
  const clienteId = String(corpo.cliente_id || "");
  if (!texto || !clienteId) return resp({ erro: "Escreva a mensagem" }, 400);
  if (texto.length > 4000) return resp({ erro: "Mensagem muito longa" }, 400);

  const { data: cli } = await sb.from("clientes").select("id, whatsapp").eq("id", clienteId).eq("user_id", DONO).maybeSingle();
  if (!cli) return resp({ erro: "Cliente nao encontrado" }, 404);

  // usa o numero exatamente como o WhatsApp mandou na ultima mensagem recebida; se nao tiver, o cadastro
  const { data: ult } = await sb.from("whatsapp_mensagens").select("telefone, ficha_id").eq("cliente_id", clienteId)
    .eq("direcao", "recebida").order("criado_em", { ascending: false }).limit(1).maybeSingle();
  let para = ult?.telefone || String(cli.whatsapp || "").replace(/\D/g, "");
  if (!para) return resp({ erro: "Cliente sem WhatsApp cadastrado" }, 400);
  if (!para.startsWith("55") || para.length < 12) para = "55" + para;

  const r = await fetch(`https://graph.facebook.com/v25.0/${PHONE_ID}/messages`, {
    method: "POST",
    headers: { Authorization: `Bearer ${Deno.env.get("WHATSAPP_TOKEN")}`, "Content-Type": "application/json" },
    body: JSON.stringify({ messaging_product: "whatsapp", to: para, type: "text", text: { body: texto, preview_url: true } }),
  });
  const d = await r.json();
  if (!r.ok) {
    const cod = d?.error?.code;
    if (cod === 131047 || cod === 131026 || /24 hours|re-engage/i.test(d?.error?.message || "")) {
      return resp({ erro: "janela", mensagem: "Passou de 24h desde a ultima mensagem do cliente. O WhatsApp so deixa mandar mensagem livre dentro de 24h; fora disso, so com modelo aprovado." }, 409);
    }
    console.error("erro meta", d);
    return resp({ erro: "meta", mensagem: d?.error?.error_user_msg || d?.error?.message || "O WhatsApp recusou a mensagem" }, 502);
  }
  const { data: reg } = await sb.from("whatsapp_mensagens").insert({
    user_id: DONO, wa_msg_id: d.messages?.[0]?.id ?? null, direcao: "enviada", telefone: para, tipo: "text", texto,
    cliente_id: clienteId, ficha_id: ult?.ficha_id ?? null, status: "sent", lida: true,
  }).select().single();
  return resp({ ok: true, mensagem: reg });
});
