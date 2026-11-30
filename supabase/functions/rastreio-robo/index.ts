import { createClient } from "npm:@supabase/supabase-js@2";
import { lerInstancia } from "./instancia.ts";

// Robô de rastreio: a cada 2 h (pg_cron) olha os pedidos com código de rastreio que ainda não estão "Entregue",
// pergunta ao Melhor Envio se a etiqueta foi entregue e, se foi, muda o pedido pra Entregue.
// Isso dispara o robô de pós-venda (posvenda-robo) X horas depois, como se o Johen tivesse marcado na mão.
// Só funciona com etiqueta comprada no Melhor Envio (a busca é na conta dele). Postado no balcão dos Correios: continua manual.
// Docs: GET /api/v2/me/orders/search?q=<rastreio> → [{ tracking, self_tracking, status, delivered_at, ... }]
const ME = "https://melhorenvio.com.br/api/v2/me";

const sb = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
const json = (d: unknown, status = 200) => Response.json(d, { status });
// o Melhor Envio pede nome e e-mail de contato de quem chama
const agente = (n: { nome: string; email: string }) => `${n.nome.normalize("NFD").replace(/\p{M}/gu, "")}${n.email ? ` (${n.email})` : ""}`;

export function etiquetaDoCodigo(lista: unknown, codigo: string) {
  const arr = Array.isArray(lista) ? lista : (lista && typeof lista === "object" ? Object.values(lista as Record<string, unknown>) : []);
  return (arr as any[]).find((e) => [e?.tracking, e?.self_tracking, e?.melhorenvio_tracking].some((t) => String(t || "").toUpperCase() === codigo)) || null;
}
export const foiEntregue = (e: any) => !!e && (e.status === "delivered" || !!e.delivered_at);
export function dataBr(iso: string) {
  const d = new Date(String(iso).replace(" ", "T") + (/[zZ+]/.test(String(iso)) ? "" : "-03:00"));
  return isNaN(+d) ? "" : d.toLocaleDateString("pt-BR", { timeZone: "America/Sao_Paulo" });
}

async function rodar() {
  const { dono: DONO, negocio } = await lerInstancia(sb);
  const token = Deno.env.get("MELHOR_ENVIO_RASTREIO");
  if (!token) return { pulou: "sem chave MELHOR_ENVIO_RASTREIO" };
  const { data: fichas, error } = await sb.from("fichas").select("id, numero, rastreio, observacoes")
    .eq("user_id", DONO).neq("rastreio", "").not("etapa", "in", "(entregue,cancelado,orcamento)").is("excluido_em", null)
    .order("atualizado_em").limit(40);
  if (error) return { erro: error.message };
  const feitos: unknown[] = [];
  for (const f of fichas || []) {
    const codigo = String(f.rastreio).toUpperCase();
    const r = await fetch(`${ME}/orders/search?q=${encodeURIComponent(codigo)}`, {
      headers: { Accept: "application/json", Authorization: `Bearer ${token}`, "User-Agent": agente(negocio) },
    });
    if (r.status === 401 || r.status === 403) return { erro: "chave do Melhor Envio recusada (" + r.status + ")", feitos };
    if (!r.ok) { feitos.push({ numero: f.numero, status: "nao_achou", http: r.status }); continue; }
    const etiqueta = etiquetaDoCodigo(await r.json().catch(() => []), codigo);
    if (!etiqueta) { feitos.push({ numero: f.numero, status: "nao_achou" }); continue; }
    if (!foiEntregue(etiqueta)) { feitos.push({ numero: f.numero, status: etiqueta.status }); continue; }
    const quando = etiqueta.delivered_at ? dataBr(etiqueta.delivered_at) : "";
    const obs = (f.observacoes || "") + `\n[Rastreio] Entregue pelos Correios${quando ? ` em ${quando}` : ""} (${codigo}). Marcado sozinho pelo hub.`;
    // só muda se ainda não estiver entregue (evita corrida com o Johen mexendo ao mesmo tempo)
    await sb.from("fichas").update({ etapa: "entregue", observacoes: obs }).eq("id", f.id).neq("etapa", "entregue");
    feitos.push({ numero: f.numero, status: "entregue", quando });
  }
  return { ok: true, feitos };
}

Deno.serve(async (req) => {
  const { data: k } = await sb.from("robo_chave").select("chave").limit(1).maybeSingle();
  if (!k?.chave || req.headers.get("x-robo-chave") !== k.chave) return json({ erro: "Sem permissao" }, 403);
  // ?acao=checar: confere se a chave do Melhor Envio é aceita (busca um código que não existe)
  if (new URL(req.url).searchParams.get("acao") === "checar") {
    const { negocio } = await lerInstancia(sb);
    const token = Deno.env.get("MELHOR_ENVIO_RASTREIO");
    if (!token) return json({ chave: "faltando" });
    const r = await fetch(`${ME}/orders/search?q=AA000000000BR`, {
      headers: { Accept: "application/json", Authorization: `Bearer ${token}`, "User-Agent": agente(negocio) },
    });
    const corpo = (await r.text()).slice(0, 200);
    return json({ chave: r.status === 401 || r.status === 403 ? "recusada" : "aceita", http: r.status, corpo });
  }
  try { return json(await rodar()); } catch (e) { console.error(e); return json({ erro: String(e) }, 500); }
});
