import { createClient } from "npm:@supabase/supabase-js@2";
import * as webpush from "jsr:@negrel/webpush@0.5.0";
import { pendencias, frasePendencias } from "./pendencias.js";

// Robô de lembrete: nos horários escolhidos (padrão 9h e 15h, Brasília) junta o que precisa de atenção no hub
// (a mesma lista dos alertas do Início) e avisa a Johen pelo WhatsApp (número oficial do hub, modelo aprovado pela Meta)
// e por notificação nos aparelhos onde ela ativou. Se não tiver nada pendente, não manda nada.
// Quem chama é o agendador do banco (pg_cron) a cada hora; a tabela lembrete_envios garante um envio por horário.
const DONO = "50410c1d-9121-4a7e-8daf-21ebc6d8157b";
const PHONE_ID = "1342422592294781";
const WABA_ID = "1914822466350633";
const G = "https://graph.facebook.com/v25.0";
const HUB = "https://johendesigner.github.io/hub-grafica/";
const MODELO = {
  nome: "lembrete_hub",
  texto: "🔔 Lembrete do Hub Johen\n\nPendências de agora: {{1}}.\n\nAbra o hub para ver os detalhes: " + HUB,
  exemplo: "2 adesivos pra mandar pra produção, 1 pedido atrasado e 3 orçamentos pra montar",
};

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
    sb.from("configuracoes").select("dados").eq("user_id", DONO).maybeSingle(),
    sb.from("fichas").select("*").eq("user_id", DONO).is("excluido_em", null),
    sb.from("pagamentos").select("ficha_id, valor_centavos").eq("user_id", DONO),
    sb.from("whatsapp_mensagens").select("id", { count: "exact", head: true }).eq("user_id", DONO).eq("direcao", "recebida").eq("lida", false),
  ]);
  if (error) throw new Error(error.message);
  const cfg = c?.dados || {};
  return { cfg, lista: pendencias({ fichas: fichas || [], pagamentos: pagamentos || [], cfg, naoLidas: naoLidas || 0, hoje: dia }) };
}

async function mandarWhatsapp(cfg: any, frase: string) {
  if (cfg.lembrete_whatsapp === false) return { pulou: "desligado" };
  const para = telefone(cfg.lembrete_numero || cfg.whatsapp);
  if (!para) return { erro: "sem número" };
  const r = await meta(`${PHONE_ID}/messages`, {
    method: "POST",
    body: JSON.stringify({ messaging_product: "whatsapp", to: para, type: "template",
      template: { name: MODELO.nome, language: { code: "pt_BR" }, components: [{ type: "body", parameters: [{ type: "text", text: frase.slice(0, 900) }] }] } }),
  });
  return r.ok ? { ok: true, para } : { erro: r.d?.error?.message || r.status, cod: r.d?.error?.code };
}

let servidor: webpush.ApplicationServer | null = null;
async function servidorPush() {
  if (servidor) return servidor;
  const { data } = await sb.from("robo_segredos").select("valor").eq("nome", "vapid").single();
  const vapidKeys = await webpush.importVapidKeys(JSON.parse(data!.valor));
  servidor = await webpush.ApplicationServer.new({ contactInformation: "mailto:johenartegrafica@gmail.com", vapidKeys });
  return servidor;
}
async function mandarPush(cfg: any, aviso: { title: string; body: string; url: string }, soEndpoint?: string) {
  if (cfg.lembrete_push === false && !soEndpoint) return { pulou: "desligado" };
  let q = sb.from("push_inscricoes").select("*").eq("user_id", DONO);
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
  title: `🔔 Hub Johen: ${lista.length} ${lista.length === 1 ? "pendência" : "pendências"}`,
  body: lista.map((p) => "• " + p.texto).join("\n"),
  url: lista.length === 1 ? HUB + lista[0].href : HUB + "#inicio",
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

// O app chama com o login da Johen (botões de Configurações); o agendador chama com a chave dos robôs.
async function quemChama(req: Request) {
  const { data: k } = await sb.from("robo_chave").select("chave").limit(1).maybeSingle();
  if (k?.chave && req.headers.get("x-robo-chave") === k.chave) return "robo";
  const token = (req.headers.get("authorization") || "").replace(/^Bearer\s+/i, "");
  if (token) {
    const { data } = await sb.auth.getUser(token);
    if (data.user?.id === DONO) return "dono";
  }
  return null;
}

const CORS = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-robo-chave", "Access-Control-Allow-Methods": "POST, OPTIONS" };

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: CORS });
  const resp = (d: unknown, status = 200) => { const r = json(d, status); Object.entries(CORS).forEach(([k, v]) => r.headers.set(k, v)); return r; };
  const quem = await quemChama(req);
  if (!quem) return resp({ erro: "Sem permissao" }, 403);
  const acao = new URL(req.url).searchParams.get("acao") || "rodar";
  try {
    // botão "Mandar um teste agora": manda o que tiver pendente (ou um aviso de que está tudo em dia)
    if (acao === "teste") {
      const corpo = await req.json().catch(() => ({}));
      const { cfg, lista } = await montarLista(brasilia().dia);
      const aviso = lista.length ? avisoDe(lista) : { title: "🔔 Hub Johen", body: "Teste: os lembretes estão funcionando. Nada pendente agora ✅", url: HUB + "#inicio" };
      const frase = lista.length ? frasePendencias(lista) : "nada pendente, está tudo em dia (isto é um teste)";
      const [whatsapp, push] = await Promise.all([
        corpo.push_so ? Promise.resolve({ pulou: "só notificação" }) : mandarWhatsapp({ ...cfg, lembrete_whatsapp: true }, frase).catch((e) => ({ erro: String(e) })),
        mandarPush(cfg, aviso, corpo.endpoint).catch((e) => ({ erro: String(e) })),
      ]);
      return resp({ pendencias: lista.length, whatsapp, push });
    }
    if (quem !== "robo" && acao !== "status") return resp({ erro: "Sem permissao" }, 403);
    if (acao === "status") {
      const st = await meta(`${WABA_ID}/message_templates?name=${MODELO.nome}&fields=name,status,category,rejected_reason`);
      const { data: ultimos } = await sb.from("lembrete_envios").select("*").order("criado_em", { ascending: false }).limit(5);
      return resp({ modelo: st.d?.data?.[0] || null, ultimos });
    }
    if (acao === "criar_modelo") {
      return resp(await meta(`${WABA_ID}/message_templates`, {
        method: "POST",
        body: JSON.stringify({ name: MODELO.nome, language: "pt_BR", category: "UTILITY",
          components: [{ type: "BODY", text: MODELO.texto, example: { body_text: [[MODELO.exemplo]] } }] }),
      }));
    }
    return resp(await rodar(acao === "forcar"));
  } catch (e) {
    console.error(e);
    return resp({ erro: String(e) }, 500);
  }
});
