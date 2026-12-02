-- Persoonlijke links (alleen-lezen) voor bijv. de psycholoog. Eenmalig uitvoeren; veilig om te herhalen.
create table if not exists vl_links (
  id           uuid primary key default gen_random_uuid(),
  client_id    uuid not null default auth.uid() references auth.users(id) on delete cascade,
  client_name  text not null,
  label        text not null,
  token_hash   text not null unique,
  created_at   timestamptz not null default now(),
  revoked_at   timestamptz,
  last_used_at timestamptz
);
alter table vl_links enable row level security;
drop policy if exists "vl_links_own" on vl_links;
create policy "vl_links_own" on vl_links for all using (client_id = auth.uid()) with check (client_id = auth.uid());
grant select, insert, update, delete on vl_links to authenticated;
grant select, insert, update, delete on vl_submissions, vl_shares, vl_settings to authenticated;
