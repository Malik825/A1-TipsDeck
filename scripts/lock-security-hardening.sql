-- ============================================================
-- FULL SECURITY HARDENING MIGRATION
-- Closes:
--   1. profiles role / is_admin self-promotion (privilege escalation)
--   2. admin_settings secret leak (Moolre keys exposed to anon)
--   3. recovery_requests PII exposure & anon write access
--   4. daily_settings free_booking_code leak to anon
--   5. payment-proofs storage bucket cross-user upload scoping
--
-- Run in: Supabase Dashboard -> SQL Editor
-- ============================================================

-- ── 1. PROFILES: Block self-promotion to admin / superadmin ──
CREATE OR REPLACE FUNCTION public.protect_profile_role_fields()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  -- Allow server / SQL editor / service_role / existing admins
  IF auth.uid() IS NULL OR public.is_admin() THEN
    RETURN NEW;
  END IF;

  IF (to_jsonb(NEW) ->> 'role') IS DISTINCT FROM (to_jsonb(OLD) ->> 'role') THEN
    RAISE EXCEPTION 'Forbidden: cannot modify role';
  END IF;

  IF (to_jsonb(NEW) ->> 'is_admin') IS DISTINCT FROM (to_jsonb(OLD) ->> 'is_admin') THEN
    RAISE EXCEPTION 'Forbidden: cannot modify is_admin';
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_protect_profile_role_fields ON public.profiles;
CREATE TRIGGER trg_protect_profile_role_fields
BEFORE UPDATE ON public.profiles
FOR EACH ROW
EXECUTE FUNCTION public.protect_profile_role_fields();

ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Users can update own profile" ON public.profiles;
CREATE POLICY "Users can update own profile"
  ON public.profiles FOR UPDATE
  TO authenticated
  USING ((SELECT auth.uid()) = id)
  WITH CHECK ((SELECT auth.uid()) = id);

DROP POLICY IF EXISTS "Users can insert own profile" ON public.profiles;
CREATE POLICY "Users can insert own profile"
  ON public.profiles FOR INSERT
  TO authenticated
  WITH CHECK (
    (SELECT auth.uid()) = id
    AND LOWER(COALESCE(role, 'user')) IN ('user', 'customer', 'member', '')
  );

-- ── 2. ADMIN_SETTINGS: Lock secrets & expose safe public view ─
ALTER TABLE public.admin_settings ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Anyone can read admin_settings" ON public.admin_settings;
DROP POLICY IF EXISTS "Public read admin_settings" ON public.admin_settings;
DROP POLICY IF EXISTS "Allow public read" ON public.admin_settings;
DROP POLICY IF EXISTS "Admins full access admin_settings" ON public.admin_settings;
CREATE POLICY "Admins full access admin_settings"
  ON public.admin_settings FOR ALL
  TO authenticated
  USING (public.is_admin())
  WITH CHECK (public.is_admin());

REVOKE ALL ON public.admin_settings FROM anon;

-- Safe read-only view with NO secret keys
DROP VIEW IF EXISTS public.public_admin_settings;
CREATE VIEW public.public_admin_settings AS
SELECT
  id,
  maintenance_mode,
  site_name,
  whatsapp_number,
  support_email,
  telegram_link,
  twitter_link,
  paystack_public_key,
  payment_gateway,
  momo_number,
  momo_name,
  momo_network,
  momo_instructions,
  manual_payment_enabled,
  kora_public_key,
  moolre_test_mode,
  updated_at
FROM public.admin_settings;

GRANT SELECT ON public.public_admin_settings TO anon, authenticated;

-- ── 3. RECOVERY_REQUESTS: Lock PII & block anon access ────────
ALTER TABLE public.recovery_requests ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.recovery_requests FROM anon;

DROP POLICY IF EXISTS "Users view own recovery requests" ON public.recovery_requests;
CREATE POLICY "Users view own recovery requests"
  ON public.recovery_requests FOR SELECT
  TO authenticated
  USING ((SELECT auth.uid()) = user_id OR public.is_admin());

DROP POLICY IF EXISTS "Users insert own pending recovery requests" ON public.recovery_requests;
CREATE POLICY "Users insert own pending recovery requests"
  ON public.recovery_requests FOR INSERT
  TO authenticated
  WITH CHECK (
    ((SELECT auth.uid()) = user_id AND status = 'pending')
    OR public.is_admin()
  );

DROP POLICY IF EXISTS "Admins full access recovery requests" ON public.recovery_requests;
CREATE POLICY "Admins full access recovery requests"
  ON public.recovery_requests FOR ALL
  TO authenticated
  USING (public.is_admin())
  WITH CHECK (public.is_admin());

-- ── 4. DAILY_SETTINGS: Mask free_booking_code from anon ──────
ALTER TABLE public.daily_settings ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.daily_settings FROM anon;

DROP POLICY IF EXISTS "Anyone can read daily_settings" ON public.daily_settings;
DROP POLICY IF EXISTS "Admins full access daily_settings" ON public.daily_settings;
CREATE POLICY "Admins full access daily_settings"
  ON public.daily_settings FOR ALL
  TO authenticated
  USING (public.is_admin())
  WITH CHECK (public.is_admin());

DROP VIEW IF EXISTS public.secure_daily_settings;
CREATE VIEW public.secure_daily_settings AS
SELECT
  date,
  status,
  updated_at,
  CASE
    WHEN (SELECT auth.uid()) IS NOT NULL OR public.is_admin() THEN free_booking_code
    ELSE NULL
  END AS free_booking_code
FROM public.daily_settings;

GRANT SELECT ON public.secure_daily_settings TO anon, authenticated;

-- ── 5. STORAGE: Scope payment-proofs uploads to own folder ───
DROP POLICY IF EXISTS "Users can upload payment proofs" ON storage.objects;
CREATE POLICY "Users can upload payment proofs"
  ON storage.objects FOR INSERT
  TO authenticated
  WITH CHECK (
    bucket_id = 'payment-proofs'
    AND (storage.foldername(name))[1] = (SELECT auth.uid())::TEXT
  );

DROP POLICY IF EXISTS "Users can update own payment proofs" ON storage.objects;
CREATE POLICY "Users can update own payment proofs"
  ON storage.objects FOR UPDATE
  TO authenticated
  USING (
    bucket_id = 'payment-proofs'
    AND (
      (storage.foldername(name))[1] = (SELECT auth.uid())::TEXT
      OR public.is_admin()
    )
  )
  WITH CHECK (
    bucket_id = 'payment-proofs'
    AND (
      (storage.foldername(name))[1] = (SELECT auth.uid())::TEXT
      OR public.is_admin()
    )
  );

DROP POLICY IF EXISTS "Admins can delete payment proofs" ON storage.objects;
CREATE POLICY "Admins can delete payment proofs"
  ON storage.objects FOR DELETE
  TO authenticated
  USING (bucket_id = 'payment-proofs' AND public.is_admin());

-- Force PostgREST schema reload
NOTIFY pgrst, 'reload schema';

-- Verify RLS enabled on all hardened tables
SELECT tablename, rowsecurity
FROM pg_tables
WHERE schemaname = 'public'
  AND tablename IN (
    'profiles',
    'admin_settings',
    'recovery_requests',
    'daily_settings',
    'vip_packages',
    'vip_package_fixtures',
    'user_tickets',
    'subscriptions',
    'manual_payments'
  )
ORDER BY tablename;
