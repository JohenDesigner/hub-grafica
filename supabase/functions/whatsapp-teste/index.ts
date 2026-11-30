import { createClient } from "npm:@supabase/supabase-js@2";
import { lerInstancia } from "./instancia.ts";

// Ferramenta de manutenção do número oficial. Só o dono do hub (logado) pode usar.
const G = "https://graph.facebook.com/v25.0";
const sb = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);

Deno.serve(async (req) => {
  const { dono: DONO, phoneId: PHONE_ID, wabaId: WABA_ID } = await lerInstancia(sb);
  const jwt = (req.headers.get("Authorization") || "").replace(/^Bearer\s+/i, "");
  const { data: u } = await sb.auth.getUser(jwt);
  if (u?.user?.id !== DONO) return Response.json({ erro: "Sem permissao" }, { status: 403 });
  const token = Deno.env.get("WHATSAPP_TOKEN");
  if (!token) return Response.json({ ok: false, erro: "sem token" });
  const h = { Authorization: `Bearer ${token}` };
  const url = new URL(req.url);
  const acao = url.searchParams.get("acao");
  if (acao === "trocar_nome") {
    const nome = url.searchParams.get("nome") || "";
    const r = await fetch(`${G}/${PHONE_ID}?new_display_name=${encodeURIComponent(nome)}`, { method: "POST", headers: h });
    return Response.json({ ok: r.ok, status: r.status, meta: await r.json() });
  }
  if (acao === "assinar") {
    const r = await fetch(`${G}/${WABA_ID}/subscribed_apps`, { method: "POST", headers: h });
    return Response.json({ ok: r.ok, status: r.status, meta: await r.json() });
  }
  const [a, b] = await Promise.all([
    fetch(`${G}/${PHONE_ID}?fields=display_phone_number,verified_name,name_status,new_display_name,new_name_status,status,platform_type`, { headers: h }).then((r) => r.json()),
    fetch(`${G}/${WABA_ID}/subscribed_apps`, { headers: h }).then((r) => r.json()),
  ]);
  return Response.json({ numero: a, apps_assinados: b });
});
