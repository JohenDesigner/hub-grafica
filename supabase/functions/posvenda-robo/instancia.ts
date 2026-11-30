// Dados DESTA instalação do hub (um cliente por projeto Supabase). Nada de cliente fica escrito no código dos robôs:
// - tabela instancia (só os robôs leem): dono, IDs do WhatsApp oficial, token do webhook, origens do site, cupons, e-mail
// - configuracoes.dados do dono (o cliente edita em Configurações): nome do negócio, endereço, horário, site, avaliação…
// Esta pasta é a ORIGINAL; cada robô tem uma cópia igual (instancia.ts) porque o Supabase publica cada robô separado.
// O teste tests/instalacao.test.mjs confere que as cópias são iguais. Mudou aqui: rode `node instalar/copiar-compartilhado.mjs`.
// deno-lint-ignore-file no-explicit-any

export type Negocio = {
  nome: string; donoNome: string; descricao: string; produtos: string; endereco: string; horario: string;
  site: string; linkAvaliacao: string; email: string; abre: number; fecha: number; dias: number[];
};
export type Instancia = {
  dono: string; phoneId: string; wabaId: string; verifyToken: string; origens: string[]; hubUrl: string;
  cupons: Record<string, { pct: number; min: number }>; cfg: any; negocio: Negocio;
};

const json = <T>(s: string | undefined, padrao: T): T => { try { return s ? JSON.parse(s) : padrao; } catch { return padrao; } };
const num = (v: unknown, padrao: number) => (Number.isFinite(Number(v)) && v !== "" && v !== null && v !== undefined ? Number(v) : padrao);

export function negocioDe(cfg: any = {}, email = ""): Negocio {
  return {
    nome: String(cfg.nome || "nossa loja"),
    donoNome: String(cfg.dono_nome || "o responsável"),
    descricao: String(cfg.descricao || ""),
    produtos: String(cfg.produtos_texto || ""),
    endereco: String(cfg.endereco || ""),
    horario: String(cfg.horario || ""),
    site: String(cfg.site || ""),
    linkAvaliacao: String(cfg.link_avaliacao || ""),
    email: String(cfg.email || email || ""),
    abre: num(cfg.abre_hora, 9),
    fecha: num(cfg.fecha_hora, 18),
    dias: Array.isArray(cfg.dias_abertos) ? cfg.dias_abertos.map(Number) : [1, 2, 3, 4, 5, 6], // 0 = domingo
  };
}

// loja aberta agora? (horário de Brasília, dias e horas das Configurações)
export function lojaAberta(n: Pick<Negocio, "abre" | "fecha" | "dias">, agora = new Date()): boolean {
  const sp = new Date(agora.toLocaleString("en-US", { timeZone: "America/Sao_Paulo" }));
  return n.dias.includes(sp.getDay()) && sp.getHours() >= n.abre && sp.getHours() < n.fecha;
}

let cache: { em: number; v: Instancia } | null = null;
export async function lerInstancia(sb: any, { fresco = false } = {}): Promise<Instancia> {
  if (!fresco && cache && Date.now() - cache.em < 60_000) return cache.v;
  const { data, error } = await sb.from("instancia").select("chave, valor");
  if (error) throw new Error("instancia: " + error.message);
  const m: Record<string, string> = Object.fromEntries((data || []).map((r: any) => [r.chave, r.valor]));
  if (!m.dono) throw new Error("instalação sem dono: rode o instalador (tabela instancia)");
  const { data: c } = await sb.from("configuracoes").select("dados").eq("user_id", m.dono).maybeSingle();
  const cfg = c?.dados || {};
  const v: Instancia = {
    dono: m.dono, phoneId: m.phone_id || "", wabaId: m.waba_id || "", verifyToken: m.verify_token || "",
    origens: json<string[]>(m.site_origens, []), hubUrl: m.hub_url || "", cupons: json(m.cupons, {}),
    cfg, negocio: negocioDe(cfg, m.email || ""),
  };
  cache = { em: Date.now(), v };
  return v;
}
