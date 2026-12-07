-- Database Accurate tempat PO pabrik ini selalu dibuat (null = sama dengan database SO)
alter table pabrik add column database_pembelian text check (database_pembelian in ('pelangi', 'persada'));
-- Biggy selalu dibeli lewat pelangi
update pabrik set database_pembelian = 'pelangi' where lower(nama) = 'biggy';
-- Yoyo (PT. Plasindo Prima) selalu dibeli lewat pelangi
update pabrik set database_pembelian = 'pelangi' where lower(nama) = 'yoyo';
-- Vindo (PT. Vindo International) selalu dibeli lewat pelangi
update pabrik set database_pembelian = 'pelangi' where lower(nama) = 'vindo';
