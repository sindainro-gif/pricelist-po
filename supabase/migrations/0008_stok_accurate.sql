-- Stok per barang dari API Accurate (diisi fungsi stok-accurate)
create table stok_accurate (
  database_accurate text not null check (database_accurate in ('pelangi', 'persada', 'ppm')),
  kode text not null,
  nama text,
  tersedia numeric not null default 0,   -- stok bisa dijual, satuan dasar (mis. Bj)
  rasio numeric,                          -- isi satuan dasar per satuan besar (mis. 288 Bj per Coly)
  satuan_dasar text,
  satuan_besar text,
  diambil_at timestamptz not null default now(),
  primary key (database_accurate, kode)
);
alter table stok_accurate enable row level security;
create policy "login baca stok" on stok_accurate for select to authenticated using (true);
