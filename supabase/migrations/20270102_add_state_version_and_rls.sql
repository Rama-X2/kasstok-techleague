-- ============================================================================
-- Migrasi Aditif Aman: Version Optimistic Concurrency, Retensi Sesi & RLS
-- Target: Tabel runtime `kasstok_app_state` (Supabase PostgreSQL)
-- Tanggal: 2 Januari 2027
-- ============================================================================
-- PETUNJUK PENERAPAN UNTUK PEMILIK DATABASE:
-- 1. Jalankan terlebih dahulu query PRASYARAT di bawah pada Supabase SQL Editor
--    untuk memeriksa keberadaan tabel dan kolom saat ini.
-- 2. Pastikan aplikasi produksi menggunakan `SUPABASE_SERVICE_ROLE_KEY` pada
--    server (bukan anon key) sebelum menerapkan REVOKE + RLS.
-- 3. Jalankan blok MIGRASI di dalam satu transaksi.
-- 4. Jalankan blok VERIFIKASI untuk memastikan kolom `version`, `expires_at`,
--    indeks, dan RLS telah aktif.
-- ============================================================================

-- [A] PEMERIKSAAN PRASYARAT (Jalankan baca-saja terlebih dahulu)
-- SELECT table_name, column_name, data_type, is_nullable, column_default
-- FROM information_schema.columns
-- WHERE table_schema = 'public' AND table_name = 'kasstok_app_state'
-- ORDER BY ordinal_position;

-- [B] MIGRASI ADITIF AMAN (Idempoten untuk tabel baru maupun tabel lama)
BEGIN;

CREATE TABLE IF NOT EXISTS public.kasstok_app_state (
  id TEXT PRIMARY KEY,
  state_json JSONB NOT NULL,
  version BIGINT NOT NULL DEFAULT 0,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  expires_at TIMESTAMPTZ NOT NULL DEFAULT (NOW() + INTERVAL '14 days')
);

ALTER TABLE public.kasstok_app_state
  ADD COLUMN IF NOT EXISTS version BIGINT NOT NULL DEFAULT 0;

ALTER TABLE public.kasstok_app_state
  ADD COLUMN IF NOT EXISTS expires_at TIMESTAMPTZ NOT NULL DEFAULT (NOW() + INTERVAL '14 days');

UPDATE public.kasstok_app_state
SET expires_at = COALESCE(updated_at, NOW()) + INTERVAL '14 days'
WHERE expires_at IS NULL;

CREATE INDEX IF NOT EXISTS idx_kasstok_app_state_expires_at
  ON public.kasstok_app_state (expires_at);

ALTER TABLE public.kasstok_app_state ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.kasstok_app_state FROM anon, authenticated;

COMMIT;

-- [C] VERIFIKASI PASCA-MIGRASI (Jalankan setelah COMMIT)
-- SELECT relname, relrowsecurity
-- FROM pg_class
-- WHERE relname = 'kasstok_app_state';
--
-- SELECT grantee, privilege_type
-- FROM information_schema.role_table_grants
-- WHERE table_name = 'kasstok_app_state';
--
-- [D] PEMBERSIHAN MANUAL OPSIONAL BARIS SESI KEDALUWARSA (Tanpa cron baru;
--     aplikasi juga melakukan pembersihan oportunistik saat inisialisasi sesi):
-- DELETE FROM public.kasstok_app_state
-- WHERE id LIKE 'ses_%' AND expires_at < NOW();
