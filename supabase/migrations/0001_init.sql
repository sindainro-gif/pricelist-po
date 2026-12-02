-- Sistem Pricelist Pabrik & PO Otomatis ke Accurate

create table pabrik (
  id bigint generated always as identity primary key,
  nama text not null,
  database_accurate text not null check (database_accurate in ('pelangi', 'persada')),
  prefix_kode text not null unique check (prefix_kode ~ '^[A-Z]{2}$'),
  kode_pemasok text,
  termin text,
  ppn boolean not null default true,
  catatan text,
  created_at timestamptz not null default now()
);

-- Satu barang hanya dari satu pabrik
create table barang (
  id bigint generated always as identity primary key,
  pabrik_id bigint not null references pabrik(id) on delete restrict,
  kode_pabrik text,
  nama text not null,
  satuan text not null default 'COLY',
  isi_per_coly numeric,
  isi_satuan text,
  kode_accurate text unique,
  -- 'ada' = sudah ada di Accurate, 'baru' = kode dibuat di sini dan belum diimpor ke Accurate
  status_accurate text not null default 'belum' check (status_accurate in ('belum', 'baru', 'ada')),
  aktif boolean not null default true,
  created_at timestamptz not null default now()
);
create unique index barang_pabrik_kode on barang (pabrik_id, kode_pabrik) where kode_pabrik is not null;
create index barang_pabrik on barang (pabrik_id);

create table pricelist (
  id bigint generated always as identity primary key,
  pabrik_id bigint not null references pabrik(id) on delete cascade,
  nama text not null,
  berlaku_dari date not null,
  sumber text not null default 'excel' check (sumber in ('excel', 'pdf', 'foto', 'manual')),
  file_path text,
  catatan text,
  created_at timestamptz not null default now()
);

create table harga (
  id bigint generated always as identity primary key,
  pricelist_id bigint not null references pricelist(id) on delete cascade,
  barang_id bigint not null references barang(id) on delete cascade,
  harga numeric not null check (harga >= 0),
  diskon text not null default '',
  unique (pricelist_id, barang_id)
);
create index harga_barang on harga (barang_id);

-- Harga yang berlaku per barang pada tanggal tertentu
create or replace function harga_berlaku(p_tanggal date default current_date)
returns table (barang_id bigint, harga numeric, diskon text, pricelist_id bigint, berlaku_dari date)
language sql stable set search_path = public as $$
  select distinct on (h.barang_id) h.barang_id, h.harga, h.diskon, p.id, p.berlaku_dari
  from harga h join pricelist p on p.id = h.pricelist_id
  where p.berlaku_dari <= p_tanggal
  order by h.barang_id, p.berlaku_dari desc, p.id desc
$$;

create table po (
  id bigint generated always as identity primary key,
  pabrik_id bigint not null references pabrik(id) on delete restrict,
  nomor text not null unique,
  tanggal date not null default current_date,
  status text not null default 'draft' check (status in ('draft', 'final', 'diekspor')),
  sumber text not null default 'manual' check (sumber in ('manual', 'otomatis')),
  catatan text,
  diekspor_at timestamptz,
  created_by uuid default auth.uid(),
  created_at timestamptz not null default now()
);
create index po_pabrik on po (pabrik_id);

create table po_detail (
  id bigint generated always as identity primary key,
  po_id bigint not null references po(id) on delete cascade,
  barang_id bigint not null references barang(id) on delete restrict,
  qty numeric not null check (qty > 0),
  satuan text not null default 'COLY',
  harga numeric not null default 0,
  diskon text not null default '',
  harga_pricelist numeric,
  unique (po_id, barang_id)
);
create index po_detail_barang on po_detail (barang_id);

-- Asal SO untuk setiap baris PO (beberapa SO bisa digabung dalam satu baris)
create table po_sumber (
  id bigint generated always as identity primary key,
  po_detail_id bigint not null references po_detail(id) on delete cascade,
  so_nomor text not null,
  pelanggan text,
  qty numeric not null
);
create index po_sumber_detail on po_sumber (po_detail_id);

-- Data yang diupload dari laporan Accurate
create table accurate_upload (
  id bigint generated always as identity primary key,
  database_accurate text not null check (database_accurate in ('pelangi', 'persada')),
  jenis text not null check (jenis in ('so', 'po', 'barang')),
  nama_file text,
  jumlah_baris int not null default 0,
  created_at timestamptz not null default now()
);

create table accurate_baris (
  id bigint generated always as identity primary key,
  upload_id bigint not null references accurate_upload(id) on delete cascade,
  nomor text,
  tanggal date,
  pihak text,
  kode_barang text not null,
  nama_barang text,
  qty numeric,
  satuan text
);
create index accurate_baris_upload on accurate_baris (upload_id);
create index accurate_baris_kode on accurate_baris (kode_barang);

-- Upload terakhir per database & jenis
create or replace view accurate_terkini with (security_invoker = true) as
  select distinct on (database_accurate, jenis) *
  from accurate_upload
  order by database_accurate, jenis, created_at desc;

create table pengaturan (
  kunci text primary key,
  nilai jsonb not null
);

-- Nomor kode barang baru berikutnya untuk satu prefix
create or replace function kode_barang_berikutnya(p_prefix text)
returns text language sql stable set search_path = public as $$
  with semua as (
    select kode_accurate as kode from barang where kode_accurate like p_prefix || '%'
    union all
    select b.kode_barang from accurate_baris b
      join accurate_terkini u on u.id = b.upload_id and u.jenis = 'barang'
      where b.kode_barang like p_prefix || '%'
  ), angka as (
    select substring(kode from 3) as n from semua where substring(kode from 3) ~ '^[0-9]+$'
  )
  select p_prefix || lpad((coalesce(max(n::int), 0) + 1)::text, 4, '0') from angka
$$;

-- Nomor PO lokal berikutnya: PO/YYYYMMDD/NNN
create or replace function nomor_po_berikutnya(p_tanggal date default current_date)
returns text language sql volatile set search_path = public as $$
  select 'PO/' || to_char(p_tanggal, 'YYYYMMDD') || '/' ||
    lpad((coalesce(max(split_part(nomor, '/', 3)::int), 0) + 1)::text, 3, '0')
  from po where nomor like 'PO/' || to_char(p_tanggal, 'YYYYMMDD') || '/%'
$$;

-- Keamanan: hanya pengguna yang login
do $$
declare t text;
begin
  foreach t in array array['pabrik','barang','pricelist','harga','po','po_detail','po_sumber',
                           'accurate_upload','accurate_baris','pengaturan'] loop
    execute format('alter table %I enable row level security', t);
    execute format('create policy "login penuh" on %I for all to authenticated using (true) with check (true)', t);
  end loop;
end $$;

-- Penyimpanan file pricelist asli
insert into storage.buckets (id, name, public) values ('pricelist', 'pricelist', false)
  on conflict (id) do nothing;
create policy "login baca pricelist" on storage.objects for select to authenticated using (bucket_id = 'pricelist');
create policy "login upload pricelist" on storage.objects for insert to authenticated with check (bucket_id = 'pricelist');

insert into pengaturan (kunci, nilai) values
  ('ekspor_po', '{"kolom": {"nomor": "No. Pesanan", "tanggal": "Tanggal", "pemasok": "No. Pemasok", "kode": "No. Barang", "nama": "Nama Barang", "qty": "Kuantitas", "satuan": "Satuan", "harga": "Harga Satuan", "diskon": "Diskon %", "keterangan": "Keterangan"}}'),
  ('ekspor_barang', '{"kolom": {"kode": "No. Barang", "nama": "Nama Barang", "jenis": "Jenis Barang", "satuan": "Satuan", "pemasok": "Pemasok Utama", "harga": "Harga Beli"}, "jenis_default": "Persediaan"}'),
  ('gudang', '{"nama": "", "alamat": ""}');
