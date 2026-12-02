-- Beberapa merek memakai prefix kode yang sama (mis. NN: Nina & Nagoya), jadi prefix tidak lagi unik.
alter table pabrik drop constraint if exists pabrik_prefix_kode_key;
create unique index if not exists pabrik_nama_db on pabrik (lower(nama), database_accurate);
