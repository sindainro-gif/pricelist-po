-- ongkos ekspedisi dan muatan per pabrik (satu truk bisa membawa beberapa pabrik)
alter table jadwal_truk add column if not exists ongkos numeric;
create table if not exists jadwal_truk_muatan (
  id bigint generated always as identity primary key,
  jadwal_id bigint not null references jadwal_truk(id) on delete cascade,
  pabrik_id bigint references pabrik(id) on delete set null,
  po_id bigint references po(id) on delete set null,
  coly numeric,
  nilai numeric
);
create index if not exists jadwal_truk_muatan_jadwal on jadwal_truk_muatan (jadwal_id);
alter table jadwal_truk_muatan enable row level security;
create policy "login penuh" on jadwal_truk_muatan for all to authenticated using (true) with check (true);
