import { createClient } from "npm:@supabase/supabase-js@2";
import * as webpush from "jsr:@negrel/webpush@0.5.0";
import { pendencias, frasePendencias } from "./pendencias.js";
import { lerInstancia, type Instancia } from "./instancia.ts";

// Robô de lembrete: nos horários escolhidos (padrão 9h e 15h, Brasília) junta o que precisa de atenção no hub
// (a mesma lista dos alertas do Início) e avisa o dono pelo WhatsApp (número oficial do hub, modelo aprovado pela Meta)
// e por notificação nos aparelhos onde ele ativou. Se não tiver nada pendente, não manda nada.
// Quem chama é o agendador do banco (pg_cron) a cada hora; a tabela lembrete_envios garante um envio por horário.
// Dono, número oficial e endereço do hub vêm da instalação (tabela instancia).
let I: Instancia;
const G = "https://graph.facebook.com/v25.0";
const hub = () => I.hubUrl || "";
const titulo = () => `Hub ${I.negocio.nome}`;
// o texto vai pra Meta só ao criar o modelo; no envio vale o texto aprovado
const modelo = () => ({
  nome: "lembrete_hub",
  texto: `🔔 Lembrete do ${titulo()}\n\nPendências de agora: {{1}}.${hub() ? `\n\nAbra o hub para ver os detalhes: ${hub()}` : ""}`,
  exemplo: "2 pedidos atrasados, 1 pedido vence hoje e 3 orçamentos pra montar",
});

const sb = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
const json = (d: unknown, status = 200) => Response.json(d, { status });
const meta = (caminho: string, init: RequestInit = {}) =>
  fetch(`${G}/${caminho}`, { ...init, headers: { Authorization: `Bearer ${Deno.env.get("WHATSAPP_TOKEN")}`, "Content-Type": "application/json" } })
    .then(async (r) => ({ ok: r.ok, status: r.status, d: await r.json() }));

const brasilia = (agora = new Date()) => {
  const p = Object.fromEntries(new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", hour12: false })
    .formatToParts(agora).map((x) => [x.type, x.value]));
  return { dia: `${p.year}-${p.month}-${p.day}`, hora: Number(p.hour) % 24 };
};
function telefone(cad: string) {
  let n = String(cad || "").replace(/\D/g, "");
  if (!n) return "";
  if (!n.startsWith("55") || n.length < 12) n = "55" + n;
  return n.length >= 12 && n.length <= 13 ? n : "";
}
export const horasDoLembrete = (cfg: any): number[] => {
  const h = Array.isArray(cfg.lembrete_horas) ? cfg.lembrete_horas : [9, 15];
  return h.map(Number).filter((x: number) => Number.isInteger(x) && x >= 0 && x <= 23);
};

async function montarLista(dia: string) {
  const [{ data: c }, { data: fichas, error }, { data: pagamentos }, { count: naoLidas }] = await Promise.all([
    sb.from("configuracoes").select("dados").eq("user_id", I.dono).maybeSingle(),
    sb.from("fichas").select("*").eq("user_id", I.dono).is("excluido_em", null),
    sb.from("pagamentos").select("ficha_id, valor_centavos").eq("user_id", I.dono),
    sb.from("whatsapp_mensagens").select("id", { count: "exact", head: true }).eq("user_id", I.dono).eq("direcao", "recebida").eq("lida", false),
  ]);
  if (error) throw new Error(error.message);
  const cfg = c?.dados || {};
  return { cfg, lista: pendencias({ fichas: fichas || [], pagamentos: pagamentos || [], cfg, naoLidas: naoLidas || 0, hoje: dia }) };
}

async function mandarWhatsapp(cfg: any, frase: string) {
  if (cfg.lembrete_whatsapp === false) return { pulou: "desligado" };
  const para = telefone(cfg.lembrete_numero || cfg.whatsapp);
  if (!para) return { erro: "sem número" };
  const r = await meta(`${I.phoneId}/messages`, {
    method: "POST",
    body: JSON.stringify({ messaging_product: "whatsapp", to: para, type: "template",
      template: { name: modelo().nome, language: { code: "pt_BR" }, components: [{ type: "body", parameters: [{ type: "text", text: frase.slice(0, 900) }] }] } }),
  });
  return r.ok ? { ok: true, para } : { erro: r.d?.error?.message || r.status, cod: r.d?.error?.code };
}

let servidor: webpush.ApplicationServer | null = null;
async function servidorPush() {
  if (servidor) return servidor;
  const { data } = await sb.from("robo_segredos").select("valor").eq("nome", "vapid").single();
  const vapidKeys = await webpush.importVapidKeys(JSON.parse(data!.valor));
  servidor = await webpush.ApplicationServer.new({ contactInformation: "mailto:" + (I.negocio.email || "contato@hub.local"), vapidKeys });
  return servidor;
}
async function mandarPush(cfg: any, aviso: { title: string; body: string; url: string }, soEndpoint?: string) {
  if (cfg.lembrete_push === false && !soEndpoint) return { pulou: "desligado" };
  let q = sb.from("push_inscricoes").select("*").eq("user_id", I.dono);
  if (soEndpoint) q = q.eq("endpoint", soEndpoint);
  const { data: aparelhos } = await q;
  if (!aparelhos?.length) return { aparelhos: 0 };
  const app = await servidorPush();
  let ok = 0;
  const erros: string[] = [];
  for (const a of aparelhos) {
    try {
      await app.subscribe({ endpoint: a.endpoint, keys: { p256dh: a.p256dh, auth: a.auth } })
        .pushTextMessage(JSON.stringify(aviso), { ttl: 6 * 3600, urgency: webpush.Urgency.High });
      ok++;
    } catch (e) {
      // aparelho desinstalou ou tirou a permissão: apaga a inscrição
      if (e instanceof webpush.PushMessageError && (e.isGone() || [404, 410].includes(e.response.status))) {
        await sb.from("push_inscricoes").delete().eq("id", a.id);
        erros.push(`${a.aparelho || "aparelho"}: removido`);
      } else erros.push(`${a.aparelho || "aparelho"}: ${String(e).slice(0, 150)}`);
    }
  }
  return { aparelhos: aparelhos.length, ok, erros };
}

const avisoDe = (lista: any[]) => ({
  title: `🔔 ${titulo()}: ${lista.length} ${lista.length === 1 ? "pendência" : "pendências"}`,
  body: lista.map((p) => "• " + p.texto).join("\n"),
  url: lista.length === 1 ? hub() + lista[0].href : hub() + "#inicio",
});

async function rodar(forcar = false) {
  const { dia, hora } = brasilia();
  const { cfg, lista } = await montarLista(dia);
  if (!forcar && !horasDoLembrete(cfg).includes(hora)) return { pulou: "fora do horário", hora };
  if (!lista.length) return { pulou: "nada pendente", hora };
  // reserva o horário antes de mandar: nunca manda duas vezes no mesmo horário
  const { error } = await sb.from("lembrete_envios").insert({ dia, hora });
  if (error && !forcar) return { pulou: "já mandado", hora };
  const frase = frasePendencias(lista);
  const [whatsapp, push] = await Promise.all([
    mandarWhatsapp(cfg, frase).catch((e) => ({ erro: String(e) })),
    mandarPush(cfg, avisoDe(lista)).catch((e) => ({ erro: String(e) })),
  ]);
  const resultado = { hora, pendencias: lista.length, whatsapp, push };
  await sb.from("lembrete_envios").update({ resultado }).eq("dia", dia).eq("hora", hora);
  return resultado;
}

// O app chama com o login do dono (botões de Configurações); o agendador chama com a chave dos robôs.
async function quemChama(req: Request) {
  const { data: k } = await sb.from("robo_chave").select("chave").limit(1).maybeSingle();
  if (k?.chave && req.headers.get("x-robo-chave") === k.chave) return "robo";
  const token = (req.headers.get("authorization") || "").replace(/^Bearer\s+/i, "");
  if (token) {
    const { data } = await sb.auth.getUser(token);
    if (data.user?.id === I.dono) return "dono";
  }
  return null;
}

const CORS = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-robo-chave", "Access-Control-Allow-Methods": "POST, OPTIONS" };

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: CORS });
  const resp = (d: unknown, status = 200) => { const r = json(d, status); Object.entries(CORS).forEach(([k, v]) => r.headers.set(k, v)); return r; };
  I = await lerInstancia(sb, { fresco: true });
  const quem = await quemChama(req);
  if (!quem) return resp({ erro: "Sem permissao" }, 403);
  const acao = new URL(req.url).searchParams.get("acao") || "rodar";
  try {
    // botão "Mandar um teste agora": manda o que tiver pendente (ou um aviso de que está tudo em dia)
    if (acao === "teste") {
      const corpo = await req.json().catch(() => ({}));
      const { cfg, lista } = await montarLista(brasilia().dia);
      const aviso = lista.length ? avisoDe(lista) : { title: `🔔 ${titulo()}`, body: "Teste: os lembretes estão funcionando. Nada pendente agora ✅", url: hub() + "#inicio" };
      const frase = lista.length ? frasePendencias(lista) : "nada pendente, está tudo em dia (isto é um teste)";
      const [whatsapp, push] = await Promise.all([
        corpo.push_so ? Promise.resolve({ pulou: "só notificação" }) : mandarWhatsapp({ ...cfg, lembrete_whatsapp: true }, frase).catch((e) => ({ erro: String(e) })),
        mandarPush(cfg, aviso, corpo.endpoint).catch((e) => ({ erro: String(e) })),
      ]);
      return resp({ pendencias: lista.length, whatsapp, push });
    }
    if (quem !== "robo" && acao !== "status") return resp({ erro: "Sem permissao" }, 403);
    if (acao === "status") {
      const st = await meta(`${I.wabaId}/message_templates?name=${modelo().nome}&fields=name,status,category,rejected_reason`);
      const { data: ultimos } = await sb.from("lembrete_envios").select("*").order("criado_em", { ascending: false }).limit(5);
      return resp({ modelo: st.d?.data?.[0] || null, ultimos });
    }
    if (acao === "criar_modelo") {
      return resp(await meta(`${I.wabaId}/message_templates`, {
        method: "POST",
        body: JSON.stringify({ name: modelo().nome, language: "pt_BR", category: "UTILITY",
          components: [{ type: "BODY", text: modelo().texto, example: { body_text: [[modelo().exemplo]] } }] }),
      }));
    }
    return resp(await rodar(acao === "forcar"));
  } catch (e) {
    console.error(e);
    return resp({ erro: String(e) }, 500);
  }
});
