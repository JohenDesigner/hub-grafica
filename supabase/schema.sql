create extension if not exists pgcrypto;

create or replace function toca_atualizado() returns trigger language plpgsql set search_path = public as $$
begin new.atualizado_em = now(); return new; end $$;

create table clientes (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users on delete cascade,
  nome text not null check (length(trim(nome)) > 0),
  whatsapp text not null default '',
  documento text not null default '',
  endereco text not null default '',
  observacoes text not null default '',
  arquivado boolean not null default false,
  criado_em timestamptz not null default now(),
  atualizado_em timestamptz not null default now()
);

create table produtos (            -- só os extras do hub; os do site vêm do catálogo
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users on delete cascade,
  nome text not null check (length(trim(nome)) > 0),
  tipo text not null check (tipo in ('opcoes','m2','unidade')),
  opcoes jsonb not null default '[]',
  preco numeric(12,2) not null default 0 check (preco >= 0),
  m2_livre numeric(12,2) not null default 0 check (m2_livre >= 0),
  minimo numeric(12,2) not null default 0 check (minimo >= 0),
  minimo_por text not null default 'total' check (minimo_por in ('total','peca')),
  acabamentos jsonb not null default '[]',
  prazo_dias int not null default 3 check (prazo_dias >= 0),
  ativo boolean not null default true,
  criado_em timestamptz not null default now(),
  atualizado_em timestamptz not null default now()
);

create table fichas (
  id uuid primary key default gen_random_uuid(),
  numero bigint generated always as identity,
  user_id uuid not null default auth.uid() references auth.users on delete cascade,
  cliente_id uuid not null references clientes on delete restrict,
  itens jsonb not null default '[]',
  desconto jsonb not null default '{"tipo":"reais","valor":0}',
  total_centavos bigint not null default 0 check (total_centavos >= 0),
  etapa text not null default 'orcamento'
    check (etapa in ('orcamento','sinal','arte','aprovacao','producao','pronto','entregue','cancelado')),
  prazo date,
  os_fpq text not null default '',
  link_arte text not null default '',
  observacoes text not null default '',
  etapa_em timestamptz not null default now(),
  excluido_em timestamptz,
  criado_em timestamptz not null default now(),
  atualizado_em timestamptz not null default now()
);

create table pagamentos (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users on delete cascade,
  ficha_id uuid not null references fichas on delete cascade,
  valor_centavos bigint not null check (valor_centavos > 0),
  forma text not null check (forma in ('pix','debito','credito','dinheiro')),
  tipo text not null default 'pagamento' check (tipo in ('sinal','pagamento')),
  pago_em date not null default current_date,
  criado_em timestamptz not null default now(),
  atualizado_em timestamptz not null default now()
);

create table configuracoes (
  user_id uuid primary key default auth.uid() references auth.users on delete cascade,
  dados jsonb not null default '{}',
  atualizado_em timestamptz not null default now()
);

create trigger t_cli before update on clientes for each row execute function toca_atualizado();
create trigger t_pro before update on produtos for each row execute function toca_atualizado();
create trigger t_fic before update on fichas for each row execute function toca_atualizado();
create trigger t_pag before update on pagamentos for each row execute function toca_atualizado();
create trigger t_cfg before update on configuracoes for each row execute function toca_atualizado();

create or replace function marca_etapa() returns trigger language plpgsql set search_path = public as $$
begin if new.etapa is distinct from old.etapa then new.etapa_em = now(); end if; return new; end $$;
create trigger t_fic_etapa before update on fichas for each row execute function marca_etapa();

-- pagamento não pode passar do total da ficha
create or replace function checa_pagamento() returns trigger language plpgsql set search_path = public as $$
declare tot bigint; pago bigint;
begin
  select total_centavos into tot from fichas where id = new.ficha_id;
  select coalesce(sum(valor_centavos),0) into pago from pagamentos
    where ficha_id = new.ficha_id and id <> new.id;
  if pago + new.valor_centavos > tot then
    raise exception 'Pagamento maior que o valor em aberto';
  end if;
  return new;
end $$;
create trigger t_pag_checa before insert or update on pagamentos for each row execute function checa_pagamento();

-- lixeira: fichas excluídas há mais de 30 dias somem (rodado ao abrir o app)
create or replace function limpa_lixeira() returns void language sql security invoker set search_path = public as $$
  delete from fichas where user_id = auth.uid() and excluido_em < now() - interval '30 days';
$$;

alter table clientes enable row level security;
alter table produtos enable row level security;
alter table fichas enable row level security;
alter table pagamentos enable row level security;
alter table configuracoes enable row level security;

create policy dono on clientes for all to authenticated using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
create policy dono on produtos for all to authenticated using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
create policy dono on fichas for all to authenticated using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
create policy dono on pagamentos for all to authenticated using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
create policy dono on configuracoes for all to authenticated using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));

create index on fichas (user_id, etapa) where excluido_em is null;
create index on pagamentos (ficha_id);
create index on pagamentos (user_id);
create index on fichas (cliente_id);
create index on clientes (user_id);
create index on produtos (user_id);

-- visitante sem login não acessa nada (além do RLS)
revoke all on clientes, produtos, fichas, pagamentos, configuracoes from anon;
revoke execute on function limpa_lixeira() from anon, public;
grant execute on function limpa_lixeira() to authenticated;

-- função criada pelo Supabase ao ligar "automatic RLS": não deve ser chamada de fora
revoke execute on function public.rls_auto_enable() from anon, authenticated, public;

-- 26/11/2026: data em que o orçamento virou pedido (usada no lembrete dos adesivos: produção 3 dias depois)
alter table fichas add column if not exists pedido_em timestamptz;
create or replace function marca_pedido() returns trigger language plpgsql set search_path = public as $$
begin
  if new.etapa in ('orcamento') then new.pedido_em = null;
  elsif new.pedido_em is null and new.etapa <> 'cancelado' then new.pedido_em = now();
  end if;
  return new;
end $$;
drop trigger if exists t_fic_pedido on fichas;
create trigger t_fic_pedido before insert or update of etapa on fichas for each row execute function marca_pedido();

-- 28/11/2026: robô de pós-venda (função posvenda-robo, chamada pelo pg_cron a cada 15 min).
-- posvenda_status: null = ainda vai mandar | enviando | enviado | manual (mandou pelo botão) | sem_whatsapp | erro: ... | antes_do_robo
alter table fichas add column if not exists posvenda_status text;
alter table fichas add column if not exists posvenda_em timestamptz;
update fichas set posvenda_status = 'antes_do_robo' where etapa = 'entregue' and posvenda_status is null;
-- chave que só o banco e a função conhecem (RLS ligado e sem política: o app não lê)
create table if not exists robo_chave (chave text not null);
alter table robo_chave enable row level security;
insert into robo_chave (chave) select encode(gen_random_bytes(24), 'hex') where not exists (select 1 from robo_chave);
select cron.schedule('posvenda-robo', '*/15 * * * *', $$
  select net.http_post(
    url := 'https://arbebltdznrmgnqchctw.supabase.co/functions/v1/posvenda-robo',
    headers := jsonb_build_object('x-robo-chave', (select chave from public.robo_chave limit 1), 'Content-Type', 'application/json'),
    body := '{}'::jsonb, timeout_milliseconds := 30000);
$$);

-- 29/11/2026: testes do robô de pós-venda pro número da Johen, mandados uma vez quando o modelo da linha for aprovado
create table if not exists robo_teste (id bigserial primary key, para text not null, nome text not null, produto text not null, modelo text not null, enviado_em timestamptz, resultado text);
alter table robo_teste enable row level security;

-- 29/11/2026: site_pedido ganhou p_entrega jsonb (retirada | correios com cep, endereco, numero, bairro e frete {nome, preco, prazo}).
-- Frete vira item "Frete PAC/SEDEX (Correios)"; com frete + cupom, o desconto é gravado em reais (cupom vale só sobre os produtos).
-- Endereço vai pras observações da ficha e pro cadastro do cliente (se estiver vazio). Corpo completo: migração site_pedido_entrega_ordem_endereco.

-- 29/11/2026: código de rastreio do pedido enviado pelos Correios (botão "Avisar postagem" no hub)
alter table fichas add column if not exists rastreio text not null default '';

-- 29/11/2026: robô de rastreio (função rastreio-robo, pg_cron a cada 2 h no minuto 7): pedido com rastreio cuja etiqueta
-- do Melhor Envio está "delivered" vira Entregue sozinho (e o pós-venda segue). Chave: segredo MELHOR_ENVIO_RASTREIO (escopo orders-read).
select cron.schedule('rastreio-robo', '7 */2 * * *', $$
  select net.http_post(
    url := 'https://arbebltdznrmgnqchctw.supabase.co/functions/v1/rastreio-robo',
    headers := jsonb_build_object('x-robo-chave', (select chave from public.robo_chave limit 1), 'Content-Type', 'application/json'),
    body := '{}'::jsonb, timeout_milliseconds := 60000);
$$);

-- 29/11/2026: site_pedido ganhou p_aceite text (versão dos Termos de compra/Política de trocas marcada no site) → linha "Aceite: …" nas observações.
-- wa_chave_tel com search_path fixo (aviso de segurança do Supabase). Corpo: migração site_pedido_aceite_termos.

-- 29/11/2026: robô do aviso de "pedido pronto" (no posvenda-robo, mesmo cron de 15 min): ~10 min depois do Pronto, 9h–20h,
-- modelos Meta UTILITY pedido_pronto_retirada / pedido_pronto_correios. Liga/desliga: cfg.pronto_auto.
alter table fichas add column if not exists pronto_aviso_status text;
alter table fichas add column if not exists pronto_aviso_em timestamptz;
update fichas set pronto_aviso_status = 'antes_do_robo' where etapa in ('pronto', 'entregue') and pronto_aviso_status is null;

-- 30/11/2026: lembrete das pendências (robô lembrete-robo, WhatsApp + notificação, horários em cfg.lembrete_horas)
-- tabelas push_inscricoes (aparelhos), robo_segredos (chave privada das notificações, nome 'vapid') e lembrete_envios (1 por dia/hora)
-- cron 'lembrete-robo' a cada hora no minuto 0 (o robô confere se a hora de Brasília está na lista)
