import { useEffect, useState } from "react";
import { NavLink, Navigate, Route, Routes } from "react-router-dom";
import type { Session } from "@supabase/supabase-js";
import { supabase } from "./lib/supabase";
import Login from "./pages/Login";
import Beranda from "./pages/Beranda";
import PabrikPage from "./pages/Pabrik";
import BarangPage from "./pages/Barang";
import PricelistPage from "./pages/Pricelist";
import PricelistDetail from "./pages/PricelistDetail";
import ImporPricelist from "./pages/ImporPricelist";
import DataAccurate from "./pages/DataAccurate";
import SaranPO from "./pages/SaranPO";
import POList from "./pages/POList";
import POEdit from "./pages/POEdit";
import BarangBaru from "./pages/BarangBaru";
import Pengaturan from "./pages/Pengaturan";
import HargaJual from "./pages/HargaJual";
import Kalender from "./pages/Kalender";
import POFoto from "./pages/POFoto";

export default function App() {
  const [session, setSession] = useState<Session | null | undefined>(undefined);

  useEffect(() => {
    supabase.auth.getSession().then(({ data }) => setSession(data.session));
    const { data } = supabase.auth.onAuthStateChange((_e, s) => setSession(s));
    return () => data.subscription.unsubscribe();
  }, []);

  if (session === undefined) return <p className="tengah">Memuat…</p>;
  if (!session) return <Login />;

  return (
    <div className="layout">
      <nav className="samping">
        <div className="logo">Pricelist & PO</div>
        <NavLink to="/" end>Beranda</NavLink>
        <div className="grup">Pembelian</div>
        <NavLink to="/saran-po">Saran PO (Senin)</NavLink>
        <NavLink to="/po-foto">PO dari Foto</NavLink>
        <NavLink to="/po">Daftar PO</NavLink>
        <NavLink to="/barang-baru">Ekspor Barang Baru</NavLink>
        <NavLink to="/kalender">Kalender Truk</NavLink>
        <div className="grup">Penjualan</div>
        <NavLink to="/harga-jual">Cek Harga Jual</NavLink>
        <div className="grup">Master</div>
        <NavLink to="/pricelist">Pricelist</NavLink>
        <NavLink to="/barang">Barang & Kode Accurate</NavLink>
        <NavLink to="/pabrik">Pabrik</NavLink>
        <div className="grup">Accurate</div>
        <NavLink to="/accurate">Upload Data Accurate</NavLink>
        <NavLink to="/pengaturan">Pengaturan</NavLink>
        <div className="bawah">
          <span className="kecil">{session.user.email}</span>
          <span className="kecil">versi {__VERSI__} UTC</span>
          <button className="tautan" onClick={() => supabase.auth.signOut()}>Keluar</button>
        </div>
      </nav>
      <main>
        <Routes>
          <Route path="/" element={<Beranda />} />
          <Route path="/pabrik" element={<PabrikPage />} />
          <Route path="/barang" element={<BarangPage />} />
          <Route path="/pricelist" element={<PricelistPage />} />
          <Route path="/pricelist/impor" element={<ImporPricelist />} />
          <Route path="/pricelist/:id" element={<PricelistDetail />} />
          <Route path="/accurate" element={<DataAccurate />} />
          <Route path="/saran-po" element={<SaranPO />} />
          <Route path="/po-foto" element={<POFoto />} />
          <Route path="/po" element={<POList />} />
          <Route path="/po/:id" element={<POEdit />} />
          <Route path="/barang-baru" element={<BarangBaru />} />
          <Route path="/pengaturan" element={<Pengaturan />} />
          <Route path="/harga-jual" element={<HargaJual />} />
          <Route path="/kalender" element={<Kalender />} />
          <Route path="*" element={<Navigate to="/" />} />
        </Routes>
      </main>
    </div>
  );
}
