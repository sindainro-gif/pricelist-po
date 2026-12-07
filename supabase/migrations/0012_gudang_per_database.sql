-- pengaturan gudang sekarang per database Accurate (nama gudang & alamat kirim untuk file impor PO)
update pengaturan set nilai = '{"pelangi":{"nama":"","alamat":""},"persada":{"nama":"","alamat":""}}'
where kunci = 'gudang' and nilai ? 'nama';
