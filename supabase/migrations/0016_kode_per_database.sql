-- Kode barang yang sama bisa berarti barang berbeda di pelangi dan persada (mis. VD0026).
-- barang.kode_db menyimpan kode per database bila berbeda dari kode_accurate:
--   {"pelangi": "VD0030"}  = di pelangi barang ini berkode VD0030
--   {"persada": null}      = barang ini tidak ada di persada (kode_accurate di persada milik barang lain)
-- Database yang tidak tercantum memakai kode_accurate.

alter table stok_accurate add column if not exists nonaktif boolean not null default false;
alter table barang add column if not exists kode_db jsonb not null default '{}'::jsonb;
alter table barang drop constraint if exists barang_kode_accurate_key;
create index if not exists barang_kode_accurate on barang (kode_accurate);

-- kunci nama untuk mencocokkan nama barang Accurate dengan master (huruf kecil, tanpa tanda baca)
create or replace function kunci_nama(t text) returns text language sql immutable set search_path = public as $$
  select btrim(regexp_replace(lower(coalesce(t, '')), '[^a-z0-9]+', ' ', 'g'))
$$;

-- semua kunci nama satu barang: nama saja, nama + merek, nama + setiap alias pabrik
create or replace view barang_kunci with (security_invoker = true) as
  select b.id barang_id, kunci_nama(b.nama) kunci from barang b
  union
  select b.id, kunci_nama(b.nama || ' ' || n) from barang b join pabrik p on p.id = b.pabrik_id
    cross join lateral unnest(array_prepend(p.nama, coalesce(p.alias, '{}'))) n;

-- Kode Accurate per database -> barang master. Dipakai untuk SO dan stok.
create or replace view kode_barang_db with (security_invoker = true) as
with tegas as (
  select db.d database_accurate, b.kode_db ->> db.d kode, b.id barang_id
  from barang b cross join (values ('pelangi'), ('persada')) db(d)
  where b.kode_db ? db.d and b.kode_db ->> db.d is not null
), cadangan as (
  select db.d, b.kode_accurate, b.id
  from barang b cross join (values ('pelangi'), ('persada')) db(d)
  where b.kode_accurate is not null and not b.kode_db ? db.d
), dasar as (
  select * from tegas
  union all
  select * from cadangan c where not exists (select 1 from tegas t where t.database_accurate = c.d and t.kode = c.kode_accurate)
), lewat_nama as (
  -- kode lain di Accurate (mis. barang kembar yang sudah non-aktif) yang namanya cocok dengan tepat satu barang
  select s.database_accurate, s.kode, min(k.barang_id) barang_id
  from stok_accurate s join barang_kunci k on k.kunci = kunci_nama(s.nama)
  where not exists (select 1 from dasar d where d.database_accurate = s.database_accurate and d.kode = s.kode)
  group by 1, 2 having count(distinct k.barang_id) = 1
)
select database_accurate, kode, barang_id, false lewat_nama from dasar
union all
select database_accurate, kode, barang_id, true from lewat_nama;

-- Perbaiki kode per database memakai nama barang di Accurate (stok_accurate).
-- Hanya mengubah barang yang kodenya di database itu jelas milik barang lain.
create or replace function sinkron_kode_db() returns integer language plpgsql set search_path = public as $$
declare
  r record; s record; alt text; jumlah integer := 0; d text;
begin
  for r in select b.id, b.kode_accurate, b.kode_db from barang b where b.kode_accurate is not null loop
    foreach d in array array['pelangi', 'persada'] loop
      select * into s from stok_accurate where database_accurate = d and kode = r.kode_accurate;
      if not found then continue; end if;
      -- kode di database ini memang barang ini
      if exists (select 1 from barang_kunci k where k.barang_id = r.id and k.kunci = kunci_nama(s.nama)) then
        if r.kode_db ? d then
          update barang set kode_db = kode_db - d where id = r.id; jumlah := jumlah + 1;
        end if;
        continue;
      end if;
      -- nama tidak cocok: hanya bertindak kalau nama di Accurate cocok dengan barang LAIN di master
      if not exists (select 1 from barang_kunci k where k.barang_id <> r.id and k.kunci = kunci_nama(s.nama)) then
        continue;
      end if;
      select x.kode into alt from stok_accurate x
        where x.database_accurate = d
          and exists (select 1 from barang_kunci k where k.barang_id = r.id and k.kunci = kunci_nama(x.nama))
        order by x.nonaktif, x.kode limit 1;
      if not (r.kode_db ? d) or (r.kode_db -> d) is distinct from coalesce(to_jsonb(alt), 'null'::jsonb) then
        update barang set kode_db = jsonb_set(kode_db, array[d], coalesce(to_jsonb(alt), 'null'::jsonb)) where id = r.id;
        jumlah := jumlah + 1;
      end if;
    end loop;
  end loop;
  return jumlah;
end $$;

-- kode baru juga tidak boleh bentrok dengan kode yang sudah ada di Accurate (database mana pun)
create or replace function kode_barang_berikutnya(p_prefix text) returns text
language sql stable set search_path = public as $$
  with semua as (
    select kode_accurate as kode from barang where kode_accurate like p_prefix || '%'
    union all
    select kode from stok_accurate where kode like p_prefix || '%'
    union all
    select b.kode_barang from accurate_baris b
      join accurate_terkini u on u.id = b.upload_id and u.jenis = 'barang'
      where b.kode_barang like p_prefix || '%'
  ), angka as (
    select substring(kode from 3) as n from semua where substring(kode from 3) ~ '^[0-9]+$'
  )
  select p_prefix || lpad((coalesce(max(n::int), 0) + 1)::text, 4, '0') from angka
$$;
