-- Kalender jadwal truk Jakarta -> Surabaya
create table if not exists jadwal_truk (
  id bigint generated always as identity primary key,
  berangkat date not null,
  tiba date,
  asal text not null default 'Jakarta',
  tujuan text not null default 'Surabaya',
  ekspedisi text,
  nopol text,
  sopir text,
  muatan text,
  jumlah_coly numeric,
  status text not null default 'dijadwalkan' check (status in ('dijadwalkan', 'berangkat', 'tiba', 'batal')),
  catatan text,
  created_at timestamptz not null default now()
);
create index if not exists jadwal_truk_berangkat on jadwal_truk (berangkat);
alter table jadwal_truk enable row level security;
create policy "login penuh" on jadwal_truk for all to authenticated using (true) with check (true);
