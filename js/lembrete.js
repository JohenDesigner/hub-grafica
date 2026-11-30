// Notificação do lembrete do hub (robô lembrete-robo): ativar neste aparelho e mandar um teste.
import { db } from './db.js';
import { SUPABASE_URL, SUPABASE_ANON_KEY } from './config.js';

// chave pública das notificações (a privada fica só no Supabase, tabela robo_segredos)
const CHAVE_PUBLICA = 'BJdjGS1Np3IJxsNWlhrmzG0X-abU36w0f9ZbtGTExIOqFmKDADob4GzNyp8-sobdMznKRNbpV7G30NZGuWqkHPw';

const bytes = b64 => Uint8Array.from(atob((b64 + '='.repeat((4 - b64.length % 4) % 4)).replace(/-/g, '+').replace(/_/g, '/')), c => c.charCodeAt(0));

export const pushSuportado = () => 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window && location.protocol === 'https:';

export function nomeAparelho(ua = navigator.userAgent) {
  const tipo = /iPhone|iPad/.test(ua) ? 'iPhone' : /Android/.test(ua) ? 'Celular Android' : /Windows/.test(ua) ? 'PC Windows' : /Mac/.test(ua) ? 'Mac' : 'Aparelho';
  const nav = /Edg\//.test(ua) ? 'Edge' : /Chrome\//.test(ua) ? 'Chrome' : /Firefox\//.test(ua) ? 'Firefox' : /Safari\//.test(ua) ? 'Safari' : '';
  return nav ? `${tipo} (${nav})` : tipo;
}

async function inscricaoAtual() {
  if (!pushSuportado()) return null;
  const reg = await navigator.serviceWorker.getRegistration();
  return reg ? reg.pushManager.getSubscription() : null;
}

// 'sem-suporte' | 'bloqueado' | 'ativo' | 'desligado'
export async function estadoPush() {
  if (!pushSuportado()) return 'sem-suporte';
  if (Notification.permission === 'denied') return 'bloqueado';
  return (await inscricaoAtual()) ? 'ativo' : 'desligado';
}

export async function ativarPush() {
  if (!pushSuportado()) throw new Error('Este navegador não recebe notificações. No iPhone, instale o hub na tela inicial primeiro.');
  const perm = await Notification.requestPermission();
  if (perm !== 'granted') throw new Error('Notificação não permitida. Libere nas configurações do navegador (cadeado ao lado do endereço).');
  const reg = await navigator.serviceWorker.ready;
  const sub = (await reg.pushManager.getSubscription()) || await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: bytes(CHAVE_PUBLICA) });
  const j = sub.toJSON();
  const { error } = await db.from('push_inscricoes').upsert({ endpoint: j.endpoint, p256dh: j.keys.p256dh, auth: j.keys.auth, aparelho: nomeAparelho() }, { onConflict: 'endpoint' });
  if (error) throw new Error(error.message);
  return j.endpoint;
}

export async function desativarPush() {
  const sub = await inscricaoAtual();
  if (!sub) return;
  await db.from('push_inscricoes').delete().eq('endpoint', sub.endpoint);
  await sub.unsubscribe();
}

// manda o lembrete agora (com o que estiver pendente). soEsteAparelho: só a notificação, só aqui.
export async function testarLembrete({ soEsteAparelho = false } = {}) {
  const { data } = await db.auth.getSession();
  const token = data.session?.access_token;
  if (!token) throw new Error('Sessão expirada. Entre de novo.');
  const sub = soEsteAparelho ? await inscricaoAtual() : null;
  if (soEsteAparelho && !sub) throw new Error('Ative a notificação neste aparelho primeiro.');
  const r = await fetch(`${SUPABASE_URL}/functions/v1/lembrete-robo?acao=teste`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, apikey: SUPABASE_ANON_KEY, 'Content-Type': 'application/json' },
    body: JSON.stringify(soEsteAparelho ? { push_so: true, endpoint: sub?.endpoint } : {})
  }).catch(() => { throw new Error('Sem internet.'); });
  const d = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(d.erro || 'Não foi possível mandar o teste');
  return d;
}
