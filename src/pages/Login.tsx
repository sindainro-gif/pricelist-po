import { useState } from "react";
import { supabase } from "../lib/supabase";

export default function Login() {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [galat, setGalat] = useState("");
  const [proses, setProses] = useState(false);

  async function masuk(e: React.FormEvent) {
    e.preventDefault();
    setProses(true);
    setGalat("");
    const { error } = await supabase.auth.signInWithPassword({ email, password });
    if (error) setGalat("Email atau password salah");
    setProses(false);
  }

  return (
    <div className="login kartu">
      <h1>Pricelist & PO</h1>
      <p className="kecil">Masuk dengan akun yang dibuat oleh admin.</p>
      <form onSubmit={masuk}>
        <input type="email" placeholder="Email" value={email} onChange={(e) => setEmail(e.target.value)} required />
        <input type="password" placeholder="Password" value={password} onChange={(e) => setPassword(e.target.value)} required />
        {galat && <div className="galat">{galat}</div>}
        <button disabled={proses}>{proses ? "Masuk…" : "Masuk"}</button>
      </form>
    </div>
  );
}
