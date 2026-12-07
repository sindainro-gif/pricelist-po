-- sinkron_kode_db juga menangani kode yang TIDAK ADA di salah satu database
-- (mis. VD0024 hanya ada di persada; di pelangi barang yang sama berkode VD0029).
create or replace function sinkron_kode_db() returns integer language plpgsql set search_path = public as $$
declare
  r record; s_nama text; ada boolean; alt text; kini text; kd jsonb; baru jsonb; jumlah integer := 0; d text;
begin
  for r in select b.id, b.kode_accurate, b.kode_db, p.databases from barang b join pabrik p on p.id = b.pabrik_id
    where b.kode_accurate is not null and b.status_accurate <> 'baru' loop -- kode baru belum ada di Accurate
    kd := r.kode_db;
    foreach d in array array['pelangi', 'persada'] loop
      -- database yang belum pernah diambil datanya dilewati
      if not exists (select 1 from stok_accurate where database_accurate = d) then continue; end if;
      kini := case when kd ? d then kd ->> d else r.kode_accurate end;
      ada := false;
      if kini is not null then
        select nama, true into s_nama, ada from stok_accurate where database_accurate = d and kode = kini;
        ada := coalesce(ada, false);
      end if;
      if ada then
        -- kode di database ini memang barang ini
        if exists (select 1 from barang_kunci k where k.barang_id = r.id and k.kunci = kunci_nama(s_nama)) then
          if kd ? d and kini = r.kode_accurate then
            kd := kd - d;
            update barang set kode_db = kd where id = r.id; jumlah := jumlah + 1;
          end if;
          continue;
        end if;
        -- nama beda tapi tidak milik barang lain: anggap hanya beda penulisan
        if not exists (select 1 from barang_kunci k where k.barang_id <> r.id and k.kunci = kunci_nama(s_nama)) then
          continue;
        end if;
      end if;
      -- kode tidak ada di database ini, atau milik barang lain: cari lewat nama (utamakan yang aktif)
      alt := null;
      select x.kode into alt from stok_accurate x
        where x.database_accurate = d
          and exists (select 1 from barang_kunci k where k.barang_id = r.id and k.kunci = kunci_nama(x.nama))
        order by x.nonaktif, x.kode limit 1;
      -- tidak ketemu di database yang tidak dipakai pabrik ini: biarkan
      if alt is null and not (d = any(r.databases)) then continue; end if;
      if alt = r.kode_accurate then
        baru := kd - d;
      else
        baru := jsonb_set(kd, array[d], coalesce(to_jsonb(alt), 'null'::jsonb));
      end if;
      if baru is distinct from kd then
        kd := baru;
        update barang set kode_db = kd where id = r.id;
        jumlah := jumlah + 1;
      end if;
    end loop;
  end loop;
  return jumlah;
end $$;
