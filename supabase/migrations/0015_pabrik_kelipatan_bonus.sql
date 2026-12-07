-- pabrik dengan promo "beli N bonus M" per barang (mis. Vindo beli 10 bonus 1): qty PO dibulatkan ke kelipatan N
alter table pabrik add column if not exists kelipatan integer check (kelipatan is null or kelipatan > 1);
alter table pabrik add column if not exists bonus_per_kelipatan numeric check (bonus_per_kelipatan is null or bonus_per_kelipatan > 0);
update pabrik set kelipatan = 10, bonus_per_kelipatan = 1 where lower(nama) = 'vindo';
