-- potongan tambahan per pabrik di atas diskon pricelist (mis. Biggy / PT. Be Best International: 9+5)
alter table pabrik add column if not exists diskon_tambahan text not null default '';
update pabrik set diskon_tambahan = '9+5' where lower(nama) = 'biggy';
