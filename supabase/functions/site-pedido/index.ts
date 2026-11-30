import { createClient } from "npm:@supabase/supabase-js@2";
import { lerInstancia } from "./instancia.ts";

// Recebe o pedido finalizado no site (johendesigner.github.io/Johen-site/pedido/) e cria a ficha no hub.
// Endpoint publico: valida tudo, limita tamanho e quantidade, e a ficha entra como Orcamento para o Johen conferir.
// 29/11/2026: traz a entrega (retirada ou Correios com CEP, endereço e, se calculado no site, o frete).
// dono, origens do site e cupons vêm da tabela instancia (instalador)
const TIPO: Record<string, string> = { cartoes: "Cartão de visita", panfletos: "Panfleto" };

const sb = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);

function cors(req: Request, ORIGENS: string[]) {
  const o = req.headers.get("Origin") || "";
  return {
    "Access-Control-Allow-Origin": ORIGENS.includes(o) ? o : (ORIGENS[0] || "null"),
    "Access-Control-Allow-Headers": "content-type",
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Vary": "Origin",
  };
}

const limpo = (v: unknown, max: number) => String(v ?? "").replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim().slice(0, max);

// entrega: só aceita o que o site manda; o frete (quando vem) é conferido pelo Johen antes de fechar o pedido
export function lerEntrega(e: any): { ok: true; entrega: Record<string, unknown> } | { ok: false; mensagem: string } {
  if (!e || e.modo !== "correios") return { ok: true, entrega: { modo: "retirada" } };
  const cep = String(e.cep ?? "").replace(/\D/g, "");
  if (cep.length !== 8) return { ok: false, mensagem: "Confira o CEP da entrega." };
  const numero = limpo(e.numero, 120);
  if (!numero) return { ok: false, mensagem: "Escreva o número (ou o endereço completo) da entrega." };
  const entrega: Record<string, unknown> = { modo: "correios", cep, endereco: limpo(e.endereco, 200), numero, bairro: limpo(e.bairro, 150) };
  const f = e.frete;
  if (f && typeof f === "object") {
    const preco = Math.round(Number(f.preco) * 100) / 100, prazo = Math.floor(Number(f.prazo) || 0);
    const nome = limpo(f.nome, 30);
    if (nome && preco > 0 && preco <= 500 && prazo >= 0 && prazo <= 60) entrega.frete = { nome, preco, prazo };
  }
  return { ok: true, entrega };
}

Deno.serve(async (req) => {
  const { dono: DONO, origens, cupons: CUPONS } = await lerInstancia(sb);
  const C = cors(req, origens);
  const resp = (d: unknown, status = 200) => new Response(JSON.stringify(d), { status, headers: { ...C, "Content-Type": "application/json" } });
  if (req.method === "OPTIONS") return new Response("ok", { headers: C });
  if (req.method !== "POST") return resp({ erro: "metodo" }, 405);

  const bruto = await req.text();
  if (bruto.length > 40000) return resp({ erro: "grande", mensagem: "Pedido grande demais. Envie pelo WhatsApp." }, 413);
  let c: any;
  try { c = JSON.parse(bruto); } catch { return resp({ erro: "invalido" }, 400); }
  if (c.site) return resp({ ok: true, numero: 0 }); // campo-isca preenchido por robo: finge que deu certo

  const nome = limpo(c.nome, 80);
  const tel = String(c.whatsapp ?? "").replace(/\D/g, "");
  if (nome.length < 2) return resp({ erro: "nome", mensagem: "Informe seu nome." }, 400);
  if (tel.length < 10 || tel.length > 13) return resp({ erro: "telefone", mensagem: "Confira o número do WhatsApp, com DDD." }, 400);
  if (!Array.isArray(c.itens) || c.itens.length < 1 || c.itens.length > 30) return resp({ erro: "itens", mensagem: "Seu pedido está vazio." }, 400);
  const ent = lerEntrega(c.entrega);
  if (!ent.ok) return resp({ erro: "entrega", mensagem: ent.mensagem }, 400);

  const itens = [];
  let subtotal = 0;
  for (const x of c.itens) {
    const qtd = Math.floor(Number(x.qtd));
    const total = Math.round(Number(x.total) * 100) / 100;
    const nomeItem = limpo((TIPO[x.c] ? TIPO[x.c] + " " : "") + (x.nome ?? ""), 160);
    if (!nomeItem || !(qtd >= 1 && qtd <= 100000) || !(total > 0 && total <= 100000)) return resp({ erro: "item", mensagem: "Um item do pedido está com valor inválido. Envie pelo WhatsApp." }, 400);
    const desc = [limpo(x.desc, 300), x.cod ? `Arte enviada pelo site: ${limpo(x.cod, 40)}` : ""].filter(Boolean).join(" · ");
    itens.push({ tipo: "unidade", origem: "site", nome: nomeItem, descricao: desc, quantidade: qtd, preco: Math.round(total / qtd * 1e6) / 1e6,
      minimo: 0, minimo_por: "total", acabamentos: [], prazo_dias: 3, site: { c: limpo(x.c, 30), id: limpo(x.id, 40) } });
    subtotal += total;
  }
  const cupom = CUPONS[limpo(c.cupom, 20).toUpperCase()];
  const pct = cupom && subtotal > cupom.min ? cupom.pct : 0;

  const { data, error } = await sb.rpc("site_pedido", {
    p_dono: DONO, p_nome: nome, p_whatsapp: tel, p_itens: itens, p_desconto_pct: pct, p_obs: limpo(c.obs, 500), p_entrega: ent.entrega,
    p_aceite: limpo(c.aceite, 60) || null, // versão dos Termos/Política de trocas que o cliente marcou no site
  });
  if (error) { console.error("erro site_pedido", error); return resp({ erro: "falhou", mensagem: "Não foi possível registrar agora. Envie pelo WhatsApp." }, 500); }
  if (data?.erro === "telefone") return resp({ erro: "telefone", mensagem: "Confira o número do WhatsApp, com DDD." }, 400);
  if (data?.erro === "limite") return resp({ erro: "limite", mensagem: "Muitos pedidos em pouco tempo. Fale com a gente pelo WhatsApp." }, 429);
  return resp({ ok: true, numero: data.numero, total_centavos: data.total_centavos });
});
