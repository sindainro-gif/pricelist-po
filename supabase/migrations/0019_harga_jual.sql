-- harga jual default Accurate (per coly) untuk cek profit terhadap harga beli
alter table stok_accurate add column if not exists harga_jual numeric;
insert into pengaturan (kunci, nilai) values ('aturan_harga_jual', '{"persen": 10, "toleransi": 1, "per_pabrik": {}}')
on conflict (kunci) do nothing;
