-- Keterangan / promo per barang di pricelist (mis. "beli 20 dus free 3 dus")
alter table harga add column keterangan text not null default '';

drop function if exists harga_berlaku(date);
create function harga_berlaku(p_tanggal date default current_date)
returns table (barang_id bigint, harga numeric, diskon text, keterangan text, pricelist_id bigint, berlaku_dari date)
language sql stable set search_path = public as $$
  select distinct on (h.barang_id) h.barang_id, h.harga, h.diskon, h.keterangan, p.id, p.berlaku_dari
  from harga h join pricelist p on p.id = h.pricelist_id
  where p.berlaku_dari <= p_tanggal
  order by h.barang_id, p.berlaku_dari desc, p.id desc
$$;
