-- Nama satuan disamakan dengan Accurate ("Coly")
alter table barang alter column satuan set default 'Coly';
alter table po_detail alter column satuan set default 'Coly';
update barang set satuan = 'Coly' where satuan = 'COLY';
