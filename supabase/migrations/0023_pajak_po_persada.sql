-- PO di persada tidak kena pajak (100 dari 100 PO terakhir di Accurate persada tanpa pajak)
update pengaturan set nilai = jsonb_set(nilai, '{persada,tanpa_pajak}', 'true'::jsonb) where kunci = 'gudang' and nilai ? 'persada';
