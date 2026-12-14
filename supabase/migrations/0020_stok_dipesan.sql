-- qty yang sudah dipesan di PO Accurate tapi belum diterima (onOrder), untuk mengurangi saran PO
alter table stok_accurate add column if not exists dipesan numeric not null default 0;
update pabrik set nama = 'Bola Dunia', alias = (select array_agg(distinct a) from unnest(coalesce(alias,'{}') || array['Boldun']) a) where nama = 'Boldun';
