# Como instalar o hub para um cliente novo

Cada cliente recebe **uma cópia só dele**: o próprio Supabase (banco + robôs), o próprio endereço do app e o próprio WhatsApp.
Nada fica misturado com outros clientes, e o código é o mesmo para todos.

Tempo: uns 30 minutos, a maior parte criando as contas do cliente.

---

## 1. Contas do cliente (com o e-mail DELE)

1. **Supabase** (banco e robôs, grátis): supabase.com → criar conta → *New project*
   - Nome: `hub-nome-do-cliente` · Região: **South America (São Paulo)** · anote a senha do banco
   - Quando abrir, copie o **código do projeto** (Project Settings → General → *Reference ID*, ex.: `abcd1234xyz`)
   - Crie um **token de acesso**: avatar (canto de cima) → *Account preferences* → *Access Tokens* → *Generate new token*. Copie.
2. **GitHub** (endereço do app, grátis): github.com → criar conta. Depois você cria o repositório no passo 4.
3. **WhatsApp oficial (opcional, só se ele quiser os robôs de WhatsApp)**: precisa de um número que não esteja em uso
   no WhatsApp comum e de uma conta na Meta (developers.facebook.com). Anote o *Phone number ID*, o *WhatsApp Business Account ID*,
   o *token permanente* e o *App secret*.

## 2. Arquivo do cliente

Copie `clientes/exemplo.json` para `clientes/<id-do-cliente>.json` (ex.: `clientes/padaria-ana.json`) e preencha:

| Campo | O que é |
|---|---|
| `id` | nome curto, só letras minúsculas, números e hífen (`padaria-ana`) |
| `supabase.ref` | o código do projeto do passo 1 |
| `dono.email` / `dono.senha_inicial` | login do cliente no hub (ele troca a senha depois em "Esqueci a senha") |
| `app.nome` / `app.cor` | nome que aparece na aba do navegador e a cor principal |
| `app.cores.claro` / `app.cores.escuro` | tons extras da marca (links, destaques); opcional |
| `app.icones` | desenhos do menu: vazio = padrão; `clinica` = instrumentos médicos |
| `negocio.sistema_os` | nome do sistema onde ele também abre a OS (ex.: FpqSystem); vazio = só "Nº da OS" |
| `hub_url` | endereço onde o app vai ficar (passo 4), ex.: `https://usuario.github.io/hub-padaria-ana/` |
| `site_origens` | endereço do site do cliente, se ele tiver loja/pedido pelo site |
| `whatsapp.phone_id` / `whatsapp.waba_id` | do passo 1.3 (deixe vazio se não usar: a aba Conversas some do menu) |
| `negocio.ramo` | `grafica`, `comunicacao_visual`, `personalizados`, `confeitaria`, `costura`, `oficina`, `assistencia` ou `servicos` |
| `negocio.*` | nome, endereço, horário, Pix… (o cliente pode mudar tudo depois em Configurações) |

**Logo do cliente** (opcional, mas recomendado): crie a pasta `clientes/<id>/img/` com `logo-icone.webp` e `logo-wordmark.webp`,
e `clientes/<id>/icons/` com `icon-192.png` e `icon-512.png`. Sem isso, fica a logo padrão.

> Os arquivos de `clientes/` e a pasta `saida/` **nunca vão para o GitHub** (estão no .gitignore): têm senha e dados do cliente.

## 3. Rodar o instalador

No terminal, dentro da pasta `hub-grafica`:

```
set SUPABASE_ACCESS_TOKEN=<token do passo 1>
set WHATSAPP_TOKEN=<token permanente da Meta>        (opcional)
set WHATSAPP_APP_SECRET=<app secret da Meta>          (opcional)
set OPENAI_API_KEY=<chave da OpenAI, pra IA>          (opcional)
node instalar/instalar.mjs clientes/padaria-ana.json
```

(No Git Bash, troque `set X=...` por `export X=...`.)

Ele cria tudo no Supabase do cliente: banco, login do dono, robôs, agendamentos e gera a pasta `saida/padaria-ana/`.
Pode rodar de novo quantas vezes quiser: nada é duplicado nem apagado.

## 4. Publicar o app do cliente (GitHub Pages)

1. No GitHub do cliente: *New repository* → nome `hub-padaria-ana` → **Public** → *Create*.
2. Envie o conteúdo de `saida/padaria-ana/` para esse repositório (arrastar os arquivos em *Add file → Upload files* funciona).
3. *Settings → Pages → Branch: main / (root) → Save*. Em 1 minuto o app abre em `https://usuario.github.io/hub-padaria-ana/`.
4. Abra, entre com o e-mail e a senha inicial, e confira **Configurações** com o cliente.

## 5. WhatsApp oficial (se usar)

Na Meta (developers.facebook.com → seu app → WhatsApp → Configuration → Webhook):
- **Callback URL**: `https://<ref>.supabase.co/functions/v1/whatsapp-webhook`
- **Verify token**: o que o instalador mostrou no passo 3
- Assine o campo **messages**.

Depois crie os modelos de mensagem dos robôs (o texto já sai com o nome e o endereço do cliente). Pelo SQL Editor do Supabase do cliente:

```sql
select net.http_post(url := 'https://<ref>.supabase.co/functions/v1/posvenda-robo?acao=criar_modelos_pronto',
  headers := jsonb_build_object('x-robo-chave', (select chave from robo_chave limit 1)), body := '{}'::jsonb);
select net.http_post(url := 'https://<ref>.supabase.co/functions/v1/posvenda-robo?acao=criar_modelo',
  headers := jsonb_build_object('x-robo-chave', (select chave from robo_chave limit 1)), body := '{}'::jsonb);
select net.http_post(url := 'https://<ref>.supabase.co/functions/v1/lembrete-robo?acao=criar_modelo',
  headers := jsonb_build_object('x-robo-chave', (select chave from robo_chave limit 1)), body := '{}'::jsonb);
```

E o convite da "Nova conversa" (aba Conversas), pelo mesmo SQL Editor:

```sql
select net.http_post(url := 'https://<ref>.supabase.co/functions/v1/whatsapp-enviar',
  headers := jsonb_build_object('Authorization', 'Bearer <chave anon do projeto>', 'x-robo-chave', (select chave from robo_chave limit 1)),
  body := '{"acao":"criar_convite"}'::jsonb, timeout_milliseconds := 30000);
```

A Meta aprova em minutos a 1 dia. Até lá, os robôs esperam e mandam quando for aprovado.

## Atualizar um cliente depois (versão nova do hub)

```
set SUPABASE_ACCESS_TOKEN=<token do cliente>
node instalar/instalar.mjs clientes/padaria-ana.json
```

e envie de novo a pasta `saida/padaria-ana/` para o GitHub dele. O banco só ganha o que é novo; nada do cliente é apagado.

## Testar sem cliente (no seu PC)

Com o Docker Desktop ligado:

```
cd ../hub-teste-local && npx supabase start          (primeira vez demora: baixa o Supabase)
cd ../hub-grafica && node instalar/instalar.mjs clientes/teste-local.json --local
cd ../hub-teste-local && npx supabase functions serve --env-file supabase/.env.teste --no-verify-jwt
node instalar/testar-local.mjs          (testa os 9 robôs)
node instalar/testar-site-local.mjs     (abre o app do cliente de teste e confere)
```
