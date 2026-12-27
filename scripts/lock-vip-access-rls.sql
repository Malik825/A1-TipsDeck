-- ============================================================
-- STRICT VIP ACCESS & PAYMENT SECURITY MIGRATION
-- Enforces at the DATABASE level that paid games, predictions,
-- odds, and booking codes are ONLY accessible after verified payment.
--
-- Run in: Supabase Dashboard -> SQL Editor
-- ============================================================

-- 0. Ensure required columns exist before creating views
ALTER TABLE public.vip_packages
  ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ DEFAULT NOW(),
  ADD COLUMN IF NOT EXISTS target_packages TEXT DEFAULT 'all';

ALTER TABLE public.user_tickets
  ADD COLUMN IF NOT EXISTS booking_code TEXT,
  ADD COLUMN IF NOT EXISTS snapshot JSONB;

-- 1. Safe admin check helper (supports JWT app_metadata role, profiles.role, and legacy profiles.is_admin)
CREATE OR REPLACE FUNCTION public.is_admin()
RETURNS BOOLEAN
LANGUAGE sql
SECURITY DEFINER
STABLE
SET search_path = public
AS $$
  SELECT
    LOWER(COALESCE(auth.jwt() -> 'app_metadata' ->> 'role', '')) IN ('admin', 'superadmin', 'super-admin', 'super_admin')
    OR EXISTS (
      SELECT 1
      FROM public.profiles p
      WHERE p.id = (SELECT auth.uid())
        AND (
          LOWER(COALESCE(p.role, '')) IN ('admin', 'superadmin', 'super-admin', 'super_admin')
          OR (to_jsonb(p) ->> 'is_admin') = 'true'
        )
    );
$$;

-- 2. Single source of truth: Does the current user have PAID access to a package's current batch?
CREATE OR REPLACE FUNCTION public.has_paid_access(p_package_id TEXT)
RETURNS BOOLEAN
LANGUAGE sql
SECURITY DEFINER
STABLE
SET search_path = public
AS $$
  SELECT
    public.is_admin()
    OR (
      (SELECT auth.uid()) IS NOT NULL
      AND (
        -- Valid ticket for the CURRENT active batch
        EXISTS (
          SELECT 1
          FROM public.user_tickets ut
          JOIN public.vip_packages vp ON vp.id = ut.package_id
          WHERE ut.user_id = (SELECT auth.uid())
            AND ut.package_id = p_package_id
            AND (vp.availability_status IS DISTINCT FROM 'expired')
            AND (vp.expires_at IS NULL OR vp.expires_at >= NOW())
            AND (
              vp.updated_at IS NULL
              OR ut.purchased_at >= (vp.updated_at - INTERVAL '15 seconds')
            )
            AND (
              ut.booking_code IS NULL
              OR vp.booking_code IS NULL
              OR UPPER(TRIM(ut.booking_code)) = UPPER(TRIM(vp.booking_code))
            )
        )
        -- OR active, unexpired subscription covering this package
        OR EXISTS (
          SELECT 1
          FROM public.subscriptions s
          WHERE s.user_id = (SELECT auth.uid())
            AND s.status = 'active'
            AND (s.expires_at IS NULL OR s.expires_at > NOW())
            AND (
              s.subscription_type = 'all_access'
              OR s.subscription_type = p_package_id
              OR s.subscription_type = ('sub_' || p_package_id)
              OR (s.subscription_type IN ('vip_combo', 'silver') AND p_package_id IN ('vip_1', 'vip_2'))
              OR (s.subscription_type IN ('vvip_combo', 'gold') AND p_package_id IN ('vvip_1', 'vvip_2'))
              OR (s.subscription_type IN ('supreme_vvip', 'supreme', 'platinum') AND p_package_id = 'supreme_vvip')
            )
        )
      )
    );
$$;

-- 3. Secure View: vip_packages (masks booking_code unless paid or admin)
DROP VIEW IF EXISTS public.secure_vip_packages;
CREATE VIEW public.secure_vip_packages AS
SELECT
  vp.id,
  vp.name,
  vp.price,
  CASE
    WHEN vp.expires_at IS NOT NULL AND vp.expires_at < NOW() THEN 'expired'
    ELSE vp.availability_status
  END AS availability_status,
  CASE
    WHEN public.has_paid_access(vp.id) OR vp.result_status IN ('won', 'lost') THEN vp.combined_odds
    ELSE NULL
  END AS combined_odds,
  vp.result_status,
  vp.is_published,
  vp.expires_at,
  vp.updated_at,
  vp.target_packages,
  CASE
    WHEN public.has_paid_access(vp.id) THEN vp.booking_code
    ELSE NULL
  END AS booking_code
FROM public.vip_packages vp;

GRANT SELECT ON public.secure_vip_packages TO authenticated, anon;

-- 4. Secure View: vip_package_fixtures (masks prediction & odds unless paid, admin, or settled)
DROP VIEW IF EXISTS public.secure_vip_package_fixtures;
CREATE VIEW public.secure_vip_package_fixtures AS
SELECT
  vpf.id,
  vpf.package_id,
  vpf.fixture_id,
  vpf.result_status,
  CASE
    WHEN public.has_paid_access(vpf.package_id) OR vpf.result_status IN ('won', 'lost') THEN vpf.prediction
    ELSE NULL
  END AS prediction,
  CASE
    WHEN public.has_paid_access(vpf.package_id) OR vpf.result_status IN ('won', 'lost') THEN vpf.odds
    ELSE NULL
  END AS odds,
  f.home_team,
  f.away_team,
  f.competition,
  f.match_time,
  f.match_date_iso,
  f.sport
FROM public.vip_package_fixtures vpf
LEFT JOIN public.fixtures f ON f.id = vpf.fixture_id;

GRANT SELECT ON public.secure_vip_package_fixtures TO authenticated, anon;

-- 5. Server-side RPC for genuinely FREE (price = 0) promo packages only
CREATE OR REPLACE FUNCTION public.claim_free_package(p_package_id TEXT)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_user_id UUID := (SELECT auth.uid());
  v_pkg RECORD;
  v_existing TEXT;
  v_snapshot JSONB;
  v_ticket_id TEXT;
BEGIN
  IF v_user_id IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'error', 'Please log in to claim this package.');
  END IF;

  SELECT * INTO v_pkg
  FROM public.vip_packages
  WHERE id = p_package_id
  LIMIT 1;

  IF v_pkg IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'error', 'Package not found.');
  END IF;

  IF COALESCE(v_pkg.price, -1) <> 0 THEN
    RETURN jsonb_build_object('ok', false, 'error', 'This package requires payment.');
  END IF;

  IF v_pkg.availability_status IS DISTINCT FROM 'available' THEN
    RETURN jsonb_build_object('ok', false, 'error', 'This free package is no longer available.');
  END IF;

  IF v_pkg.expires_at IS NOT NULL AND v_pkg.expires_at < NOW() THEN
    RETURN jsonb_build_object('ok', false, 'error', 'This package has expired.');
  END IF;

  SELECT id INTO v_existing
  FROM public.user_tickets
  WHERE user_id = v_user_id
    AND package_id = p_package_id
    AND (v_pkg.updated_at IS NULL OR purchased_at >= (v_pkg.updated_at - INTERVAL '15 seconds'))
  LIMIT 1;

  IF v_existing IS NOT NULL THEN
    RETURN jsonb_build_object('ok', true, 'ticket_id', v_existing, 'already_claimed', true);
  END IF;

  SELECT COALESCE(
    jsonb_agg(
      jsonb_build_object(
        'id', vpf.id,
        'fixture_id', vpf.fixture_id,
        'match', COALESCE(f.home_team || ' vs ' || f.away_team, vpf.fixture_id),
        'competition', COALESCE(f.competition, ''),
        'match_time', COALESCE(f.match_time, ''),
        'match_date', COALESCE(f.match_date_iso::TEXT, ''),
        'prediction', vpf.prediction
      )
    ),
    '[]'::jsonb
  ) INTO v_snapshot
  FROM public.vip_package_fixtures vpf
  LEFT JOIN public.fixtures f ON f.id = vpf.fixture_id
  WHERE vpf.package_id = p_package_id;

  v_ticket_id := 'ticket_free_' || floor(extract(epoch from now()) * 1000)::BIGINT::TEXT || '_' || substr(md5(random()::TEXT), 1, 5);

  INSERT INTO public.user_tickets (id, user_id, package_id, payment_ref, booking_code, snapshot)
  VALUES (v_ticket_id, v_user_id, p_package_id, 'free_claim', v_pkg.booking_code, v_snapshot);

  RETURN jsonb_build_object('ok', true, 'ticket_id', v_ticket_id);
END;
$$;

REVOKE ALL ON FUNCTION public.claim_free_package(TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.claim_free_package(TEXT) TO authenticated;

-- 6. LOCK DOWN raw tables with strict RLS (no unpaid reads, no self-activation!)

-- 6a. vip_packages — direct reads/writes strictly admin-only
ALTER TABLE public.vip_packages ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Anyone can read vip packages" ON public.vip_packages;
DROP POLICY IF EXISTS "Admins full access vip packages" ON public.vip_packages;
CREATE POLICY "Admins full access vip packages"
  ON public.vip_packages FOR ALL
  TO authenticated
  USING (public.is_admin())
  WITH CHECK (public.is_admin());
REVOKE INSERT, UPDATE, DELETE ON public.vip_packages FROM anon;

-- 6b. vip_package_fixtures — direct reads/writes strictly admin-only
ALTER TABLE public.vip_package_fixtures ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Anyone can read VIP fixtures" ON public.vip_package_fixtures;
DROP POLICY IF EXISTS "Admins full access VIP fixtures" ON public.vip_package_fixtures;
CREATE POLICY "Admins full access VIP fixtures"
  ON public.vip_package_fixtures FOR ALL
  TO authenticated
  USING (public.is_admin())
  WITH CHECK (public.is_admin());
REVOKE INSERT, UPDATE, DELETE ON public.vip_package_fixtures FROM anon;

-- 6c. user_tickets — users read own only; ONLY admin / service_role / SECURITY DEFINER RPC can create/modify
ALTER TABLE public.user_tickets ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Users can view own tickets" ON public.user_tickets;
DROP POLICY IF EXISTS "Users can insert own tickets" ON public.user_tickets;
DROP POLICY IF EXISTS "Admins full access tickets" ON public.user_tickets;
CREATE POLICY "Users can view own tickets"
  ON public.user_tickets FOR SELECT
  TO authenticated
  USING ((SELECT auth.uid()) = user_id OR public.is_admin());
CREATE POLICY "Admins full access tickets"
  ON public.user_tickets FOR ALL
  TO authenticated
  USING (public.is_admin())
  WITH CHECK (public.is_admin());
REVOKE INSERT, UPDATE, DELETE ON public.user_tickets FROM anon;

-- 6d. subscriptions — re-enable RLS! Users can NEVER set status = 'active' or extend expires_at
ALTER TABLE public.subscriptions ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Admins full access on subscriptions" ON public.subscriptions;
DROP POLICY IF EXISTS "Users can view own subscriptions" ON public.subscriptions;
DROP POLICY IF EXISTS "Users can insert pending subscriptions" ON public.subscriptions;
DROP POLICY IF EXISTS "Users can upload proof on pending subscriptions" ON public.subscriptions;
CREATE POLICY "Users can view own subscriptions"
  ON public.subscriptions FOR SELECT
  TO authenticated
  USING ((SELECT auth.uid()) = user_id OR public.is_admin());
CREATE POLICY "Users can insert pending subscriptions"
  ON public.subscriptions FOR INSERT
  TO authenticated
  WITH CHECK (((SELECT auth.uid()) = user_id AND status = 'pending') OR public.is_admin());
CREATE POLICY "Users can upload proof on pending subscriptions"
  ON public.subscriptions FOR UPDATE
  TO authenticated
  USING (((SELECT auth.uid()) = user_id AND status IN ('pending', 'cancelled')) OR public.is_admin())
  WITH CHECK (((SELECT auth.uid()) = user_id AND status = 'pending') OR public.is_admin());
CREATE POLICY "Admins full access on subscriptions"
  ON public.subscriptions FOR ALL
  TO authenticated
  USING (public.is_admin())
  WITH CHECK (public.is_admin());
REVOKE ALL ON public.subscriptions FROM anon;

-- 6e. manual_payments — users can NEVER set status = 'approved'
ALTER TABLE public.manual_payments ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Users can view own manual payments" ON public.manual_payments;
DROP POLICY IF EXISTS "Users can insert own manual payments" ON public.manual_payments;
DROP POLICY IF EXISTS "Users can update own pending manual payments" ON public.manual_payments;
DROP POLICY IF EXISTS "Admins full access on manual_payments" ON public.manual_payments;
CREATE POLICY "Users can view own manual payments"
  ON public.manual_payments FOR SELECT
  TO authenticated
  USING ((SELECT auth.uid()) = user_id OR public.is_admin());
CREATE POLICY "Users can insert own manual payments"
  ON public.manual_payments FOR INSERT
  TO authenticated
  WITH CHECK (((SELECT auth.uid()) = user_id AND status = 'pending') OR public.is_admin());
CREATE POLICY "Users can update own pending manual payments"
  ON public.manual_payments FOR UPDATE
  TO authenticated
  USING (((SELECT auth.uid()) = user_id AND status IN ('pending', 'rejected')) OR public.is_admin())
  WITH CHECK (((SELECT auth.uid()) = user_id AND status = 'pending') OR public.is_admin());
CREATE POLICY "Admins full access on manual_payments"
  ON public.manual_payments FOR ALL
  TO authenticated
  USING (public.is_admin())
  WITH CHECK (public.is_admin());
REVOKE ALL ON public.manual_payments FROM anon;

-- Verify RLS is enabled on all 5 critical tables
SELECT tablename, rowsecurity
FROM pg_tables
WHERE schemaname = 'public'
  AND tablename IN ('vip_packages', 'vip_package_fixtures', 'user_tickets', 'subscriptions', 'manual_payments')
ORDER BY tablename;
