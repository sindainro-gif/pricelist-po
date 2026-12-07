-- Database Accurate ketiga: PPM
alter table accurate_upload drop constraint accurate_upload_database_accurate_check;
alter table accurate_upload add constraint accurate_upload_database_accurate_check check (database_accurate in ('pelangi', 'persada', 'ppm'));
alter table po drop constraint po_database_accurate_check;
alter table po add constraint po_database_accurate_check check (database_accurate in ('pelangi', 'persada', 'ppm'));
alter table pabrik drop constraint pabrik_databases_check;
alter table pabrik add constraint pabrik_databases_check
  check (databases <@ array['pelangi', 'persada', 'ppm']::text[] and cardinality(databases) > 0);

-- Nama lain pabrik di Accurate (mis. Yoyo = "PT. Plasindo Prima")
alter table pabrik add column alias text[] not null default '{}';

-- Gabungkan dua pabrik yang sebenarnya satu perusahaan: semua data sumber pindah ke tujuan,
-- nama sumber menjadi alias tujuan, lalu sumber dihapus.
create or replace function gabung_pabrik(p_sumber bigint, p_tujuan bigint)
returns void language plpgsql security invoker set search_path = public as $$
declare s pabrik; t pabrik;
begin
  if p_sumber = p_tujuan then raise exception 'Pabrik sumber dan tujuan sama'; end if;
  select * into s from pabrik where id = p_sumber;
  select * into t from pabrik where id = p_tujuan;
  if s.id is null or t.id is null then raise exception 'Pabrik tidak ditemukan'; end if;

  -- kode pabrik yang bentrok di tujuan dikosongkan di sumber supaya tidak melanggar indeks unik
  update barang b set kode_pabrik = null
  where b.pabrik_id = p_sumber and b.kode_pabrik is not null
    and exists (select 1 from barang x where x.pabrik_id = p_tujuan and x.kode_pabrik = b.kode_pabrik);
  update barang set pabrik_id = p_tujuan where pabrik_id = p_sumber;
  update pricelist set pabrik_id = p_tujuan where pabrik_id = p_sumber;
  update po set pabrik_id = p_tujuan where pabrik_id = p_sumber;

  update pabrik set
    databases = array(select d from unnest(array['pelangi', 'persada', 'ppm']) d
                      where d = any(t.databases) or d = any(s.databases)),
    kode_pemasok = s.kode_pemasok || t.kode_pemasok,
    alias = array(select distinct a from unnest(t.alias || s.alias || array[s.nama]) a
                  where lower(a) <> lower(t.nama) order by a),
    termin = coalesce(t.termin, s.termin),
    catatan = nullif(concat_ws(E'\n', t.catatan, s.catatan), '')
  where id = p_tujuan;
  delete from pabrik where id = p_sumber;
end $$;
