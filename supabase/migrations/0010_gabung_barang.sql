-- Gabungkan barang duplikat (mis. barang tanpa kode dari pricelist + barang berkode dari Accurate):
-- harga dan PO pindah ke tujuan, data yang kosong di tujuan diisi dari sumber, lalu sumber dihapus.
create or replace function gabung_barang(p_sumber bigint, p_tujuan bigint)
returns void language plpgsql security invoker set search_path = public as $$
declare s barang; t barang;
begin
  if p_sumber = p_tujuan then raise exception 'Barang sumber dan tujuan sama'; end if;
  select * into s from barang where id = p_sumber;
  select * into t from barang where id = p_tujuan;
  if s.id is null or t.id is null then raise exception 'Barang tidak ditemukan'; end if;

  -- harga: kalau tujuan sudah punya harga di pricelist yang sama, harga sumber dibuang
  delete from harga h where h.barang_id = p_sumber
    and exists (select 1 from harga x where x.barang_id = p_tujuan and x.pricelist_id = h.pricelist_id);
  update harga set barang_id = p_tujuan where barang_id = p_sumber;

  -- PO: kalau PO yang sama sudah memuat tujuan, qty digabung
  update po_detail d set qty = d.qty + s2.qty
  from po_detail s2 where s2.barang_id = p_sumber and d.barang_id = p_tujuan and d.po_id = s2.po_id;
  update po_sumber ps set po_detail_id = d.id
  from po_detail s2, po_detail d
  where ps.po_detail_id = s2.id and s2.barang_id = p_sumber and d.barang_id = p_tujuan and d.po_id = s2.po_id;
  delete from po_detail s2 where s2.barang_id = p_sumber
    and exists (select 1 from po_detail d where d.barang_id = p_tujuan and d.po_id = s2.po_id);
  update po_detail set barang_id = p_tujuan where barang_id = p_sumber;

  delete from barang where id = p_sumber;
  update barang set
    kode_pabrik = coalesce(t.kode_pabrik, s.kode_pabrik),
    isi_per_coly = coalesce(t.isi_per_coly, s.isi_per_coly),
    isi_satuan = coalesce(t.isi_satuan, s.isi_satuan)
  where id = p_tujuan;
end $$;
