import { createClient } from "npm:@supabase/supabase-js@2";
import { lerInstancia } from "./instancia.ts";

// Envia mensagem de texto do hub para o WhatsApp do cliente (numero do hub).
// Também manda o "convite" (modelo aprovado iniciar_conversa) para começar conversa com quem ainda não falou
// ou passou de 24h: quando o cliente responde, a conversa abre normal na aba Conversas.
const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type, x-robo-chave",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const resp = (d: unknown, status = 200) => new Response(JSON.stringify(d), { status, headers: { ...CORS, "Content-Type": "application/json" } });

const sb = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
const G = "https://graph.facebook.com/v25.0";
const meta = (caminho: string, init: RequestInit = {}) =>
  fetch(`${G}/${caminho}`, { ...init, headers: { Authorization: `Bearer ${Deno.env.get("WHATSAPP_TOKEN")}`, "Content-Type": "application/json" } })
    .then(async (r) => ({ ok: r.ok, status: r.status, d: await r.json() }));

// modelo do convite: o nome do negócio vai fixo no texto; {{1}} = primeiro nome do cliente
export const CONVITE = "iniciar_conversa";
export const textoConvite = (negocio: string) =>
  `Olá, {{1}}! Aqui é a *${negocio}*. 😊\n\nEstamos falando com você por este WhatsApp. Pode responder esta mensagem para continuarmos a conversa por aqui.`;
const primeiroNome = (n: string) => String(n || "").trim().split(/\s+/)[0] || "tudo bem";

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return resp({ erro: "metodo" }, 405);

  const { dono: DONO, phoneId: PHONE_ID, wabaId: WABA, negocio } = await lerInstancia(sb);
  let corpo: any;
  try { corpo = await req.json(); } catch { return resp({ erro: "Pedido invalido" }, 400); }
  const acao = String(corpo.acao || "");

  // quem pode: o dono logado; criar/conferir o modelo do convite também pelo robô (chave do robô)
  const jwt = (req.headers.get("Authorization") || "").replace(/^Bearer\s+/i, "");
  const { data: u } = await sb.auth.getUser(jwt);
  let ehDono = u?.user?.id === DONO;
  if (!ehDono && (acao === "status_convite" || acao === "criar_convite")) {
    const { data: k } = await sb.from("robo_chave").select("chave").limit(1).maybeSingle();
    ehDono = !!k?.chave && req.headers.get("x-robo-chave") === k.chave;
  }
  if (!ehDono) return resp({ erro: "Sem permissao" }, 403);

  if (acao === "status_convite") {
    const st = await meta(`${WABA}/message_templates?name=${CONVITE}&fields=name,status,category,rejected_reason`);
    return resp({ modelo: st.d?.data?.[0] || null, texto: textoConvite(negocio.nome) });
  }
  if (acao === "criar_convite") {
    const r = await meta(`${WABA}/message_templates`, {
      method: "POST",
      body: JSON.stringify({ name: CONVITE, language: "pt_BR", category: "UTILITY",
        components: [{ type: "BODY", text: textoConvite(negocio.nome), example: { body_text: [["Maria"]] } }] }),
    });
    return resp(r, r.ok ? 200 : 502);
  }

  const convite = acao === "convite";
  const texto = String(corpo.texto || "").trim();
  const clienteId = String(corpo.cliente_id || "");
  if (!clienteId || (!convite && !texto)) return resp({ erro: "Escreva a mensagem" }, 400);
  if (texto.length > 4000) return resp({ erro: "Mensagem muito longa" }, 400);

  const { data: cli } = await sb.from("clientes").select("id, nome, whatsapp").eq("id", clienteId).eq("user_id", DONO).maybeSingle();
  if (!cli) return resp({ erro: "Cliente nao encontrado" }, 404);

  // usa o numero exatamente como o WhatsApp mandou na ultima mensagem recebida; se nao tiver, o cadastro
  const { data: ult } = await sb.from("whatsapp_mensagens").select("telefone, ficha_id").eq("cliente_id", clienteId)
    .eq("direcao", "recebida").order("criado_em", { ascending: false }).limit(1).maybeSingle();
  let para = ult?.telefone || String(cli.whatsapp || "").replace(/\D/g, "");
  if (!para) return resp({ erro: "Cliente sem WhatsApp cadastrado" }, 400);
  if (!para.startsWith("55") || para.length < 12) para = "55" + para;

  if (convite) {
    const nome = primeiroNome(cli.nome);
    const r = await meta(`${PHONE_ID}/messages`, {
      method: "POST",
      body: JSON.stringify({ messaging_product: "whatsapp", to: para, type: "template",
        template: { name: CONVITE, language: { code: "pt_BR" }, components: [{ type: "body", parameters: [{ type: "text", text: nome }] }] } }),
    });
    if (!r.ok) {
      console.error("erro convite", r.d);
      const cod = r.d?.error?.code;
      const msg = cod === 132001 || /template/i.test(r.d?.error?.message || "")
        ? "O modelo do convite ainda não foi aprovado pela Meta. Tente de novo mais tarde."
        : r.d?.error?.error_user_msg || r.d?.error?.message || "O WhatsApp recusou o convite";
      return resp({ erro: "meta", mensagem: msg }, 502);
    }
    const { data: reg } = await sb.from("whatsapp_mensagens").insert({
      user_id: DONO, wa_msg_id: r.d.messages?.[0]?.id ?? null, direcao: "enviada", telefone: para, tipo: "convite",
      texto: textoConvite(negocio.nome).replace("{{1}}", nome), cliente_id: clienteId, ficha_id: ult?.ficha_id ?? null, status: "sent", lida: true,
    }).select().single();
    return resp({ ok: true, mensagem: reg });
  }

  const r = await fetch(`${G}/${PHONE_ID}/messages`, {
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
