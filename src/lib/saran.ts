/** Perhitungan saran PO: SO belum terpenuhi dikurangi PO yang masih berjalan. Tanpa stok, tanpa prediksi. */

export interface BarisSO {
  nomor: string;
  tanggal: string | null;
  pihak: string | null;
  kode_barang: string;
  nama_barang: string | null;
  qty: number;
}

export interface SOKurang {
  so_nomor: string;
  tanggal: string | null;
  pelanggan: string | null;
  qty_so: number;
  qty_kurang: number;
}

export interface SaranBarang {
  kode: string;
  nama_accurate: string | null;
  total_so: number;
  po_accurate: number;
  po_lokal: number;
  /** stok gudang (coly) yang dipakai untuk menutup SO, kalau opsi kurangi stok aktif */
  stok: number;
  kurang: number;
  so: SOKurang[];
}

/**
 * @param so       baris SO belum terpenuhi (qty = sisa, dalam coly)
 * @param poAcc    qty PO Accurate yang belum diterima per kode barang
 * @param lokal    PO lokal yang belum masuk Accurate per kode barang, dengan qty per nomor SO
 *                 (key "" = qty tanpa nomor SO)
 * @param stok     (opsional) stok gudang dalam coly per kode barang yang ikut mengurangi kebutuhan
 */
export function hitungSaran(
  so: BarisSO[],
  poAcc: Map<string, number>,
  lokal: Map<string, Map<string, number>>,
  stok?: Map<string, number>,
): SaranBarang[] {
  const perKode = new Map<string, BarisSO[]>();
  for (const s of so) {
    if (!perKode.has(s.kode_barang)) perKode.set(s.kode_barang, []);
    perKode.get(s.kode_barang)!.push(s);
  }

  const hasil: SaranBarang[] = [];
  for (const [kode, baris] of perKode) {
    // SO terlama dipenuhi lebih dulu
    baris.sort((a, b) => (a.tanggal ?? "").localeCompare(b.tanggal ?? "") || a.nomor.localeCompare(b.nomor));
    const sisa = baris.map((b) => ({ ...b, sisa: b.qty }));

    const lokalKode = lokal.get(kode) ?? new Map<string, number>();
    let poLokal = 0;
    const stokKode = Math.max(0, Math.floor(stok?.get(kode) ?? 0)); // hanya coly utuh
    let bebas = (poAcc.get(kode) ?? 0) + stokKode; // PO tanpa nomor SO + stok, dialokasikan ke SO terlama
    for (const [soNomor, qty] of lokalKode) {
      poLokal += qty;
      if (!soNomor) { bebas += qty; continue; }
      let q = qty;
      for (const s of sisa) {
        if (s.nomor !== soNomor || q <= 0) continue;
        const pakai = Math.min(s.sisa, q);
        s.sisa -= pakai;
        q -= pakai;
      }
      bebas += q; // kelebihan tetap mengurangi kebutuhan
    }
    for (const s of sisa) {
      if (bebas <= 0) break;
      const pakai = Math.min(s.sisa, bebas);
      s.sisa -= pakai;
      bebas -= pakai;
    }

    const kurangSO = sisa.filter((s) => s.sisa > 0).map((s) => ({
      so_nomor: s.nomor, tanggal: s.tanggal, pelanggan: s.pihak, qty_so: s.qty, qty_kurang: s.sisa,
    }));
    hasil.push({
      kode,
      nama_accurate: baris[0].nama_barang,
      total_so: baris.reduce((t, b) => t + b.qty, 0),
      po_accurate: poAcc.get(kode) ?? 0,
      po_lokal: poLokal,
      stok: stokKode,
      kurang: kurangSO.reduce((t, s) => t + s.qty_kurang, 0),
      so: kurangSO,
    });
  }
  return hasil;
}
