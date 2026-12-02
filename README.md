# Pricelist & PO

Menyimpan pricelist pabrik, menyusun PO dari SO Accurate yang belum terpenuhi, dan mengekspor PO serta barang baru ke Accurate.

- **Frontend:** React + Vite (`src/`)
- **Database:** Supabase project `pricelist-po` (`supabase/migrations/`)
- **Baca PDF/foto:** Supabase Edge Function `baca-pricelist` (Claude), butuh secret `ANTHROPIC_API_KEY`

## Menjalankan

```bash
npm install
npm run dev
```

`.env` berisi URL Supabase dan publishable key (aman untuk browser; data dilindungi login + RLS).

## Alur mingguan (Senin)

1. **Upload Data Accurate**: export dari Accurate ke Excel, lalu upload per database (pelangi / persada):
   - SO belum terpenuhi (qty sisa, coly)
   - PO belum diterima
   - Daftar barang (sesekali, untuk mencocokkan kode dan nomor kode baru)
2. **Saran PO**: qty = SO belum terpenuhi − PO yang masih berjalan. SO terlama dipenuhi dulu. Klik *Buat draft PO* → satu PO per pabrik.
3. **Daftar PO**: periksa draft, finalkan, centang, *Ekspor ke Accurate*. File Excel dibuat terpisah per database.
4. Kalau ada barang baru, impor file *Barang Baru* ke Accurate dulu, baru file PO.

## Kode barang baru

2 huruf prefix pabrik + 4 angka (YY0247). Nomor berikutnya = nomor terbesar prefix itu (dari daftar barang Accurate yang diupload dan kode yang sudah dibuat di sini) + 1.
Nama di Accurate = nama barang + nama pabrik, misal "Amora Basket Yoyo".

## Format file impor Accurate

Judul kolom file ekspor bisa diubah di menu **Pengaturan** supaya sama dengan template impor Accurate yang dipakai.

## Pengguna

Tidak ada pendaftaran dari aplikasi. Tambah pengguna di Supabase Dashboard → Authentication → Users → Add user,
dan matikan "Allow new users to sign up" di Authentication → Sign In / Providers.
