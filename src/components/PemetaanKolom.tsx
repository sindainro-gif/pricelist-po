import { useEffect, useMemo, useState } from "react";

export interface Field {
  key: string;
  label: string;
  wajib?: boolean;
  /** kata kunci untuk menebak kolom otomatis, urut dari yang paling diutamakan */
  tebak?: string[];
  /** kalau ada beberapa kolom dengan judul sama, pilih yang paling kanan */
  akhir?: boolean;
}

/** Cari kolom untuk satu field: per kata kunci, judul yang sama persis dulu, baru yang mengandung kata itu. */
function tebakKolom(judul: string[], f: Field): number {
  const j = judul.map((x) => x.trim().toLowerCase());
  const cari = (cocok: (x: string) => boolean) => {
    const idx = j.map((x, i) => (cocok(x) ? i : -1)).filter((i) => i >= 0);
    return idx.length ? (f.akhir ? idx[idx.length - 1] : idx[0]) : -1;
  };
  for (const t of (f.tebak ?? [f.label]).map((x) => x.toLowerCase())) {
    const persis = cari((x) => x === t);
    if (persis >= 0) return persis;
  }
  for (const t of (f.tebak ?? [f.label]).map((x) => x.toLowerCase())) {
    const mengandung = cari((x) => x.includes(t));
    if (mengandung >= 0) return mengandung;
  }
  return -1;
}

interface Props {
  rows: unknown[][];
  fields: Field[];
  /** kunci localStorage untuk mengingat pemetaan terakhir */
  simpanKey: string;
  onSiap: (hasil: Record<string, unknown>[]) => void;
}

function bacaTersimpan(key: string): { header: number; map: Record<string, number> } | null {
  try {
    const s = localStorage.getItem(key);
    return s ? JSON.parse(s) : null;
  } catch {
    return null;
  }
}

/** Pilih baris judul dan pasangkan setiap field dengan kolom di file. */
export default function PemetaanKolom({ rows, fields, simpanKey, onSiap }: Props) {
  const tersimpan = useMemo(() => bacaTersimpan(simpanKey), [simpanKey]);

  const tebakHeader = useMemo(() => {
    let terbaik = 0, skor = -1;
    rows.slice(0, 20).forEach((r, i) => {
      const s = r.filter((c) => typeof c === "string" && c.trim()).length;
      if (s > skor) { skor = s; terbaik = i; }
    });
    return terbaik;
  }, [rows]);

  const [header, setHeader] = useState(tersimpan?.header ?? tebakHeader);
  const judul = (rows[header] ?? []).map((c, i) => String(c || `Kolom ${i + 1}`));

  const [map, setMap] = useState<Record<string, number>>({});

  useEffect(() => {
    const m: Record<string, number> = {};
    for (const f of fields) {
      const lama = tersimpan?.map[f.key];
      if (lama != null && lama < judul.length && tersimpan?.header === header) { m[f.key] = lama; continue; }
      const idx = tebakKolom(judul, f);
      if (idx >= 0) m[f.key] = idx;
    }
    setMap(m);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [header, rows]);

  const kurang = fields.filter((f) => f.wajib && map[f.key] == null);

  function lanjut() {
    try { localStorage.setItem(simpanKey, JSON.stringify({ header, map })); } catch { /* abaikan */ }
    const hasil = rows
      .slice(header + 1)
      .filter((r) => r.some((c) => c !== "" && c != null))
      .map((r) => {
        const o: Record<string, unknown> = {};
        for (const f of fields) o[f.key] = map[f.key] != null ? r[map[f.key]] : null;
        return o;
      });
    onSiap(hasil);
  }

  return (
    <div className="kartu">
      <h3>Pasangkan kolom</h3>
      <label>
        Baris judul ada di baris ke-{" "}
        <input type="number" min={1} max={rows.length} value={header + 1}
          onChange={(e) => setHeader(Math.max(0, Number(e.target.value) - 1))} style={{ width: 70 }} />
      </label>
      <div className="grid-form">
        {fields.map((f) => (
          <label key={f.key}>
            {f.label}{f.wajib && " *"}
            <select value={map[f.key] ?? ""}
              onChange={(e) => setMap({ ...map, [f.key]: e.target.value === "" ? (undefined as unknown as number) : Number(e.target.value) })}>
              <option value="">— tidak ada —</option>
              {judul.map((j, i) => <option key={i} value={i}>{j}</option>)}
            </select>
          </label>
        ))}
      </div>
      <p className="kecil">Contoh isi:</p>
      <div className="gulir">
        <table>
          <thead><tr>{fields.map((f) => <th key={f.key}>{f.label}</th>)}</tr></thead>
          <tbody>
            {rows.slice(header + 1, header + 6).map((r, i) => (
              <tr key={i}>{fields.map((f) => <td key={f.key}>{map[f.key] != null ? String(r[map[f.key]] ?? "") : ""}</td>)}</tr>
            ))}
          </tbody>
        </table>
      </div>
      {kurang.length > 0 && <p className="peringatan">Belum dipasangkan: {kurang.map((f) => f.label).join(", ")}</p>}
      <button disabled={kurang.length > 0} onClick={lanjut}>Lanjut</button>
    </div>
  );
}
