-- ============================================================================
-- KasStok - Skema Basis Data PostgreSQL (Supabase Cloud Ready)
-- Tech League 2026 GDGoC IPB University | Tim Malas Ngoding
-- ============================================================================
-- CATATAN ARSITEKTUR RUNTIME:
-- 1. Tabel `kasstok_app_state` adalah SATU-SATUNYA sumber kebenaran baca/tulis
--    runtime untuk isolasi sesi demo anonim, optimistic concurrency (`version`),
--    dan retensi sesi (`expires_at`).
-- 2. Tabel-tabel relasional pada Bagian 2 merupakan rancangan ERD konseptual
--    untuk acuan lampiran Proposal Teknis, BUKAN jalur baca/tulis runtime saat ini.
-- 3. Akses runtime tabel `kasstok_app_state` wajib melalui kunci server
--    `SUPABASE_SERVICE_ROLE_KEY` pada server Next.js (tanpa fallback anon key).
-- ============================================================================

-- 1. Tabel Sumber Kebenaran Runtime (Per-Sesi + Optimistic Concurrency + RLS)
CREATE TABLE IF NOT EXISTS kasstok_app_state (
  id TEXT PRIMARY KEY,
  state_json JSONB NOT NULL,
  version BIGINT NOT NULL DEFAULT 0,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  expires_at TIMESTAMPTZ NOT NULL DEFAULT (NOW() + INTERVAL '14 days')
);

CREATE INDEX IF NOT EXISTS idx_kasstok_app_state_expires_at
  ON kasstok_app_state (expires_at);

ALTER TABLE kasstok_app_state ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE kasstok_app_state FROM anon, authenticated;

-- 2. Skema Relasional Entitas Utama (Rancangan ERD Proposal Teknis - Non-Runtime)
CREATE TABLE IF NOT EXISTS store_profiles (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  store_name TEXT NOT NULL,
  owner_name TEXT NOT NULL,
  owner_email TEXT NOT NULL,
  business_category TEXT NOT NULL,
  cash_balance_rp BIGINT NOT NULL DEFAULT 8450000,
  reserved_cash_rp BIGINT NOT NULL DEFAULT 0,
  pending_payables_rp BIGINT NOT NULL DEFAULT 1250000,
  monthly_revenue_rp BIGINT NOT NULL DEFAULT 48600000,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS guardrail_policies (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  max_auto_spend_rp BIGINT NOT NULL DEFAULT 1000000,
  min_safe_cash_reserve_rp BIGINT NOT NULL DEFAULT 5000000,
  max_auto_discount_percent INT NOT NULL DEFAULT 15,
  require_approval_for_external_webhook BOOLEAN NOT NULL DEFAULT TRUE,
  alert_recipient_email TEXT NOT NULL DEFAULT 'owner.demo@demo.kasstok.id',
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS products (
  id TEXT PRIMARY KEY,
  sku TEXT UNIQUE NOT NULL,
  name TEXT NOT NULL,
  category TEXT NOT NULL,
  current_stock INT NOT NULL,
  reorder_point INT NOT NULL,
  optimal_stock INT NOT NULL,
  daily_sales_velocity NUMERIC(6,2) NOT NULL DEFAULT 0,
  days_since_last_sale INT NOT NULL DEFAULT 0,
  cost_price_rp BIGINT NOT NULL,
  selling_price_rp BIGINT NOT NULL,
  active_discount_percent INT NOT NULL DEFAULT 0,
  unit TEXT NOT NULL DEFAULT 'pcs',
  status TEXT NOT NULL CHECK (status IN ('CRITICAL_LOW', 'LOW', 'HEALTHY', 'DEAD_STOCK'))
);

CREATE TABLE IF NOT EXISTS suppliers (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  city TEXT NOT NULL,
  rating NUMERIC(3,2) NOT NULL,
  lead_time_days INT NOT NULL,
  email TEXT NOT NULL,
  payment_terms TEXT NOT NULL,
  reliability_score INT NOT NULL,
  offers JSONB NOT NULL DEFAULT '[]'::jsonb
);

CREATE TABLE IF NOT EXISTS customer_orders (
  id TEXT PRIMARY KEY,
  order_number TEXT UNIQUE NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  customer_code TEXT NOT NULL,
  customer_label TEXT NOT NULL,
  channel TEXT NOT NULL,
  product_id TEXT NOT NULL REFERENCES products(id),
  sku TEXT NOT NULL,
  product_name TEXT NOT NULL,
  quantity INT NOT NULL,
  unit_price_rp BIGINT NOT NULL,
  total_amount_rp BIGINT NOT NULL,
  profit_rp BIGINT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('SELESAI', 'DIKIRIM', 'DIPROSES'))
);

CREATE TABLE IF NOT EXISTS cash_transactions (
  id TEXT PRIMARY KEY,
  timestamp TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  type TEXT NOT NULL CHECK (type IN ('IN', 'OUT', 'RESERVED')),
  category TEXT NOT NULL,
  amount_rp BIGINT NOT NULL,
  description TEXT NOT NULL,
  reference_id TEXT
);

CREATE TABLE IF NOT EXISTS pending_approvals (
  id TEXT PRIMARY KEY,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  action_type TEXT NOT NULL CHECK (action_type IN ('CREATE_AND_SEND_PO', 'APPLY_DEADSTOCK_DISCOUNT', 'SEND_LOW_STOCK_EMAIL')),
  status TEXT NOT NULL CHECK (status IN ('PENDING', 'APPROVED', 'EDITED_AND_APPROVED', 'REJECTED', 'SUPERSEDED', 'CANCELLED', 'STALE')),
  risk_level TEXT NOT NULL CHECK (risk_level IN ('MEDIUM', 'HIGH', 'CRITICAL')),
  title TEXT NOT NULL,
  agent_reasoning TEXT NOT NULL,
  guardrails_triggered JSONB NOT NULL DEFAULT '[]'::jsonb,
  financial_impact JSONB NOT NULL,
  payload JSONB NOT NULL,
  resolved_at TIMESTAMPTZ,
  resolved_by TEXT,
  resolution_note TEXT
);

CREATE TABLE IF NOT EXISTS purchase_orders (
  id TEXT PRIMARY KEY,
  po_number TEXT UNIQUE NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  approved_at TIMESTAMPTZ NOT NULL,
  approved_by TEXT NOT NULL,
  supplier_id TEXT NOT NULL REFERENCES suppliers(id),
  supplier_name TEXT NOT NULL,
  supplier_email TEXT NOT NULL,
  items JSONB NOT NULL,
  total_amount_rp BIGINT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('APPROVED_SENT', 'APPROVED_EMAIL_PENDING', 'APPROVED_EMAIL_FAILED', 'APPROVED_EMAIL_UNKNOWN', 'APPROVED_SIMULATED', 'COMPLETED', 'CANCELLED')),
  email_delivered BOOLEAN NOT NULL DEFAULT FALSE,
  email_mode TEXT NOT NULL,
  notes TEXT
);

CREATE TABLE IF NOT EXISTS email_dispatches (
  id TEXT PRIMARY KEY,
  sent_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  recipient_email TEXT NOT NULL,
  subject TEXT NOT NULL,
  category TEXT NOT NULL CHECK (category IN ('PURCHASE_ORDER', 'LOW_STOCK_ALERT', 'PROMO_CAMPAIGN', 'TEST')),
  delivered BOOLEAN NOT NULL DEFAULT FALSE,
  mode TEXT NOT NULL CHECK (mode IN ('LIVE_RESEND_API', 'SIMULATED_EMAIL')),
  resend_message_id TEXT,
  error_detail TEXT
);

CREATE TABLE IF NOT EXISTS audit_logs (
  id TEXT PRIMARY KEY,
  timestamp TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  actor TEXT NOT NULL CHECK (actor IN ('AI_AGENT', 'HUMAN_OWNER', 'SYSTEM_GUARDRAIL')),
  actor_label TEXT NOT NULL,
  event_type TEXT NOT NULL,
  summary TEXT NOT NULL,
  details TEXT NOT NULL,
  badge TEXT NOT NULL CHECK (badge IN ('SAFE', 'GUARDED', 'APPROVED', 'REJECTED'))
);
