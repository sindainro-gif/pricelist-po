-- Pengguna yang login boleh menghapus file pricelist (saat pricelist dihapus)
create policy "login hapus pricelist" on storage.objects for delete to authenticated using (bucket_id = 'pricelist');
