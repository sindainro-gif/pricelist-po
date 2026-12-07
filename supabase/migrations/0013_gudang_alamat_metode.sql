-- alamat kirim & metode pengiriman (wajib saat impor PO ke Accurate), diambil dari PO yang sudah ada di Accurate
update pengaturan set nilai = jsonb_build_object(
  'pelangi', coalesce(nilai->'pelangi', '{}'::jsonb) || jsonb_build_object('metode', 'Non Franco',
     'alamat', coalesce(nullif(nilai->'pelangi'->>'alamat', ''), E'Margomulyo Permai Block B no 8\nKota Surabaya Jawa Timur\nIndonesia')),
  'persada', coalesce(nilai->'persada', '{}'::jsonb) || jsonb_build_object('metode', 'Non Franco',
     'alamat', coalesce(nullif(nilai->'persada'->>'alamat', ''), E'Kota Surabaya Jawa Timur\nIndonesia')))
where kunci = 'gudang';
