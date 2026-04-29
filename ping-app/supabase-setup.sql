-- P.I.N.G. Chat Schema
-- Run this once in Supabase SQL Editor (supabase.com → your project → SQL Editor)

-- Messages table
create table if not exists ping_messages (
  id          uuid primary key default gen_random_uuid(),
  village_id  text not null,
  username    text not null,
  message     text not null,
  type        text not null default 'MSG',  -- 'MSG' | 'SOS' | 'SYSTEM'
  lat         double precision,
  lng         double precision,
  created_at  timestamptz not null default now()
);

-- Index for fast village queries
create index if not exists idx_ping_messages_village
  on ping_messages(village_id, created_at desc);

-- Auto-delete messages older than 7 days (keeps storage free)
create or replace function delete_old_ping_messages()
returns void language sql as $$
  delete from ping_messages where created_at < now() - interval '7 days';
$$;

-- Row Level Security — anyone with the anon key can read/write
-- (village_id acts as the community gate, set server-side in prod)
alter table ping_messages enable row level security;

create policy "Community members can read messages"
  on ping_messages for select using (true);

create policy "Community members can insert messages"
  on ping_messages for insert with check (true);

-- Realtime: enable broadcast on this table
alter publication supabase_realtime add table ping_messages;
