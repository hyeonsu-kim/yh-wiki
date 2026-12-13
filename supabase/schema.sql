-- 처음 만든 스키마 (비밀값·문서 내용은 app_config 에 따로 넣음)
create extension if not exists pgcrypto with schema extensions;
create table public.entries (id uuid primary key default gen_random_uuid(), created_at timestamptz not null default now(),
  author text not null check (char_length(author) between 1 and 30), category text not null check (category in ('추억','TMI','어록','여담')),
  body text not null default '' check (char_length(body) <= 3000), year int check (year between 1980 and 2030), taken_at timestamp,
  status text not null default 'pending' check (status in ('pending','done')), hidden boolean not null default false, client_id text);
create table public.photos (id uuid primary key default gen_random_uuid(), entry_id uuid not null references public.entries(id) on delete cascade,
  created_at timestamptz not null default now(), idx int not null default 0, ext text not null default 'jpg', has_preview boolean not null default true,
  taken_at timestamp, width int, height int, bytes bigint, orig_name text, uploaded boolean not null default false);
create index on public.photos(entry_id);
create table public.letters (id uuid primary key default gen_random_uuid(), created_at timestamptz not null default now(),
  author text not null check (char_length(author) between 1 and 30), body text not null check (char_length(body) between 1 and 5000), color text, client_id text);
create table public.client_errors (id bigserial primary key, created_at timestamptz not null default now(), ua text, msg text, ctx jsonb);
create table public.app_config (k text primary key, v text not null);
alter table public.entries enable row level security; alter table public.photos enable row level security;
alter table public.letters enable row level security; alter table public.client_errors enable row level security;
alter table public.app_config enable row level security;
create or replace function public.check_secret(p_key text, p_val text) returns boolean language sql security definer
  set search_path = public, extensions as $$ select exists(select 1 from public.app_config where k = p_key and v = extensions.crypt(p_val, v)); $$;
revoke execute on function public.check_secret(text, text) from public, anon, authenticated;
grant execute on function public.check_secret(text, text) to service_role;
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('photos', 'photos', false, 26214400, array['image/jpeg','image/png','image/webp','image/heic','image/heif','image/gif']);

-- 2026-12-13: 롤링페이퍼 편지에도 사진 (사진은 제보 아니면 편지 하나에 딸림, 저장 폴더 l/<편지>)
alter table public.photos alter column entry_id drop not null;
alter table public.photos add column letter_id uuid references public.letters(id) on delete cascade;
alter table public.photos add constraint photos_one_owner check (num_nonnulls(entry_id, letter_id) = 1);
create index on public.photos(letter_id);

-- 2026-12-13: 올릴 때 적는 주석 (채우면 글 끝에 [n] 주석으로 보임)
alter table public.entries add column note text check (char_length(note) <= 500);
