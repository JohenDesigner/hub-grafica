import { createClient } from "npm:@supabase/supabase-js@2";
import { lerInstancia } from "./instancia.ts";

// Recebe o comprovante de pagamento enviado na pagina do pedido do site e guarda junto da ficha no hub.
// Endpoint publico: so aceita para pedido do site (numero + WhatsApp de quem pediu), ate 3 arquivos de 5 MB (foto ou PDF).
const EXT: Record<string, string> = { "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp", "application/pdf": "pdf" };
const MAX = 5 * 1024 * 1024;

const sb = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);

// confere os primeiros bytes: o tipo declarado tem que bater com o arquivo de verdade
function tipoReal(b: Uint8Array): string | null {
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return "image/jpeg";
  if (b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) return "image/png";
  if (b[0] === 0x52 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x46 && b[8] === 0x57 && b[9] === 0x45 && b[10] === 0x42 && b[11] === 0x50) return "image/webp";
  if (b[0] === 0x25 && b[1] === 0x50 && b[2] === 0x44 && b[3] === 0x46) return "application/pdf";
  return null;
}

Deno.serve(async (req) => {
  const { dono: DONO, origens: ORIGENS } = await lerInstancia(sb);
  const o = req.headers.get("Origin") || "";
  const C = { "Access-Control-Allow-Origin": ORIGENS.includes(o) ? o : (ORIGENS[0] || "null"), "Access-Control-Allow-Headers": "content-type", "Access-Control-Allow-Methods": "POST, OPTIONS", "Vary": "Origin" };
  const resp = (d: unknown, status = 200) => new Response(JSON.stringify(d), { status, headers: { ...C, "Content-Type": "application/json" } });
  if (req.method === "OPTIONS") return new Response("ok", { headers: C });
  if (req.method !== "POST") return resp({ erro: "metodo" }, 405);
  if (Number(req.headers.get("content-length") || 0) > MAX + 20000) return resp({ erro: "grande", mensagem: "Arquivo maior que 5 MB. Envie pelo WhatsApp." }, 413);

  let form: FormData;
  try { form = await req.formData(); } catch { return resp({ erro: "invalido" }, 400); }
  const numero = Number(form.get("numero"));
  const tel = String(form.get("whatsapp") || "").replace(/\D/g, "");
  const arq = form.get("arquivo");
  if (!Number.isInteger(numero) || numero < 1 || tel.length < 10 || !(arq instanceof File)) return resp({ erro: "invalido", mensagem: "Não foi possível ler o arquivo." }, 400);
  if (arq.size < 100 || arq.size > MAX) return resp({ erro: "grande", mensagem: "O arquivo precisa ter até 5 MB." }, 413);

  const bytes = new Uint8Array(await arq.arrayBuffer());
  const tipo = tipoReal(bytes);
  if (!tipo) return resp({ erro: "tipo", mensagem: "Envie uma foto (JPG ou PNG) ou um PDF do comprovante." }, 415);

  const { data: ficha, error } = await sb.rpc("site_ficha_para_comprovante", { p_dono: DONO, p_numero: numero, p_whatsapp: tel });
  if (error) { console.error("erro ficha", error); return resp({ erro: "falhou", mensagem: "Não foi possível enviar agora. Mande pelo WhatsApp." }, 500); }
  if (!ficha) return resp({ erro: "pedido", mensagem: "Pedido não encontrado. Mande o comprovante pelo WhatsApp." }, 404);

  const { data: ja } = await sb.storage.from("comprovantes").list(String(ficha), { limit: 10 });
  if ((ja?.length ?? 0) >= 3) return resp({ erro: "limite", mensagem: "Este pedido já tem 3 comprovantes. Se precisar, mande pelo WhatsApp." }, 429);

  const caminho = `${ficha}/${Date.now()}.${EXT[tipo]}`;
  const up = await sb.storage.from("comprovantes").upload(caminho, bytes, { contentType: tipo, upsert: false });
  if (up.error) { console.error("erro upload", up.error); return resp({ erro: "falhou", mensagem: "Não foi possível enviar agora. Mande pelo WhatsApp." }, 500); }
  await sb.rpc("site_anotar_comprovante", { p_ficha: ficha });
  return resp({ ok: true });
});
