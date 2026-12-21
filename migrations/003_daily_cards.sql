-- Cartão diário: bucket privado "cartoes" e tabela daily_cards.
-- Pode ser executado mais de uma vez. Não altera nenhuma tabela existente.
begin;

-- 1. Imagens. O bucket é privado: um cartão retirado do ar deixa de abrir também pelo link direto.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('cartoes', 'cartoes', false, 2097152, array['image/jpeg'])
on conflict (id) do update
  set public = excluded.public,
      file_size_limit = excluded.file_size_limit,
      allowed_mime_types = excluded.allowed_mime_types;

-- 2. Um registro por dia, gravado só depois que as três imagens foram enviadas.
create table if not exists public.daily_cards (
  card_date    date primary key,
  edition_id   text not null unique check (edition_id ~ '^[a-f0-9]{24}$'),
  generated_at timestamptz not null,
  card_path    text not null unique check (card_path  ~ '^\d{4}-\d{2}-\d{2}/cartao-[a-f0-9]{64}\.jpg$'),
  share_path   text not null unique check (share_path ~ '^\d{4}-\d{2}-\d{2}/link-[a-f0-9]{64}\.jpg$'),
  thumb_path   text not null unique check (thumb_path ~ '^\d{4}-\d{2}-\d{2}/miniatura-[a-f0-9]{64}\.jpg$'),
  details      jsonb not null check (jsonb_typeof(details) = 'object'),
  published    boolean not null default true,
  created_at   timestamptz not null default now()
);

comment on table  public.daily_cards is 'Cartão diário do site. Gravado pelo GitHub Actions; imagens no bucket cartoes.';
comment on column public.daily_cards.published is 'false tira o cartão do ar, sem apagar nada.';

-- 3. Permissões da tabela: o público lê só os publicados e não grava nada.
alter table public.daily_cards enable row level security;
revoke all on public.daily_cards from public, anon, authenticated;
grant select on public.daily_cards to anon, authenticated;
-- O service_role já tem todos os privilégios em tabelas novas (padrão do Supabase), e assim ficou em produção.
grant all on public.daily_cards to service_role;

drop policy if exists "daily_cards: leitura dos publicados" on public.daily_cards;
create policy "daily_cards: leitura dos publicados"
  on public.daily_cards for select to anon, authenticated
  using (published);

-- 4. Permissões das imagens: o público lê só as de um cartão publicado.
-- Sem política de envio, troca ou exclusão: só a chave de serviço grava.
drop policy if exists "cartoes: leitura dos publicados" on storage.objects;
create policy "cartoes: leitura dos publicados"
  on storage.objects for select to anon, authenticated
  using (
    bucket_id = 'cartoes'
    and exists (
      select 1 from public.daily_cards c
      where c.published and storage.objects.name in (c.card_path, c.share_path, c.thumb_path)
    )
  );

commit;

-- Tirar um cartão do ar:      update public.daily_cards set published = false where card_date = '2026-12-21';
-- Colocar de volta:           update public.daily_cards set published = true  where card_date = '2026-12-21';
