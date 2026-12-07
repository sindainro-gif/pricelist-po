-- perubahan harga dari pesan chat pabrik (teks ditempel, dibaca AI)
alter table pricelist drop constraint if exists pricelist_sumber_check;
alter table pricelist add constraint pricelist_sumber_check check (sumber in ('excel', 'pdf', 'foto', 'manual', 'chat'));
