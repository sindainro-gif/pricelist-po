-- Satu pabrik bisa dipakai di beberapa database Accurate (mis. Vindo di pelangi & persada).
alter table pabrik add column databases text[] not null default '{pelangi}'
  check (databases <@ array['pelangi','persada']::text[] and cardinality(databases) > 0);
update pabrik set databases = array[database_accurate];

-- kode pemasok per database: {"pelangi": "V.001", "persada": "S.010"}
alter table pabrik add column kode_pemasok_db jsonb not null default '{}';
update pabrik set kode_pemasok_db = jsonb_build_object(database_accurate, kode_pemasok) where coalesce(kode_pemasok, '') <> '';

-- PO dicatat di database Accurate tertentu
alter table po add column database_accurate text check (database_accurate in ('pelangi', 'persada'));
update po set database_accurate = (select database_accurate from pabrik where pabrik.id = po.pabrik_id);
alter table po alter column database_accurate set not null;

-- Gabungkan pabrik bernama sama (satu per database) menjadi satu pabrik; yang id-nya terkecil dipertahankan
create temp table gabung on commit drop as
  select p.id as lama, min(p.id) over (partition by lower(p.nama)) as baru from pabrik p;
delete from gabung where lama = baru;
update pabrik t set
  databases = (select array_agg(distinct d order by d) from pabrik s, unnest(s.databases) d where lower(s.nama) = lower(t.nama)),
  kode_pemasok_db = (select coalesce(jsonb_object_agg(k, v), '{}') from pabrik s, jsonb_each(s.kode_pemasok_db) e(k, v) where lower(s.nama) = lower(t.nama))
where t.id in (select baru from gabung);
update barang b set pabrik_id = g.baru from gabung g where b.pabrik_id = g.lama;
update pricelist l set pabrik_id = g.baru from gabung g where l.pabrik_id = g.lama;
update po set pabrik_id = g.baru from gabung g where po.pabrik_id = g.lama;
delete from pabrik where id in (select lama from gabung);

drop index if exists pabrik_nama_db;
alter table pabrik drop column database_accurate;
alter table pabrik drop column kode_pemasok;
alter table pabrik rename column kode_pemasok_db to kode_pemasok;
create unique index pabrik_nama on pabrik (lower(nama));
