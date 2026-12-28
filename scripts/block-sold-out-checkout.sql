-- ============================================================
-- BLOCK CHECKOUT / PROOF SUBMISSION FOR UNAVAILABLE PACKAGES
-- Ensures users can ONLY submit manual payments / proof slips
-- for VIP packages that are currently:
--   - availability_status = 'available'
--   - result_status = 'pending'
--   - NOT expired (expires_at IS NULL OR expires_at >= NOW())
--
-- Also enforces the same check on admins? No — admins retain
-- full access on manual_payments.
--
-- Run in: Supabase Dashboard -> SQL Editor
-- ============================================================

-- 1. SECURITY DEFINER helper (required because vip_packages has strict admin-only RLS)
CREATE OR REPLACE FUNCTION public.is_package_open_for_sale(p_package_id TEXT)
RETURNS BOOLEAN
LANGUAGE sql
SECURITY DEFINER
STABLE
SET search_path = public
AS $$
  SELECT
    CASE
      WHEN p_package_id IS NULL OR TRIM(p_package_id) = '' THEN false
      WHEN p_package_id = 'recovery' THEN false
      WHEN p_package_id LIKE 'sub_%' THEN
        COALESCE(
          (
            SELECT COALESCE(sp.is_active, true)
            FROM public.subscription_plans sp
            WHERE sp.id = p_package_id
            LIMIT 1
          ),
          true
        )
      ELSE
        EXISTS (
          SELECT 1
          FROM public.vip_packages vp
          WHERE vp.id = p_package_id
            AND vp.availability_status = 'available'
            AND COALESCE(vp.result_status, 'pending') = 'pending'
            AND (vp.expires_at IS NULL OR vp.expires_at >= NOW())
        )
    END;
$$;

REVOKE ALL ON FUNCTION public.is_package_open_for_sale(TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.is_package_open_for_sale(TEXT) TO authenticated;

-- 2. Tighten manual_payments INSERT RLS policy
ALTER TABLE public.manual_payments ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Users can insert own manual payments" ON public.manual_payments;
CREATE POLICY "Users can insert own manual payments"
  ON public.manual_payments FOR INSERT
  TO authenticated
  WITH CHECK (
    (
      (SELECT auth.uid()) = user_id
      AND status = 'pending'
      AND public.is_package_open_for_sale(package_id)
    )
    OR public.is_admin()
  );

-- 3. Block users from re-opening rejected payments for packages that are no longer available
DROP POLICY IF EXISTS "Users can update own pending manual payments" ON public.manual_payments;
CREATE POLICY "Users can update own pending manual payments"
  ON public.manual_payments FOR UPDATE
  TO authenticated
  USING (
    ((SELECT auth.uid()) = user_id AND status IN ('pending', 'rejected'))
    OR public.is_admin()
  )
  WITH CHECK (
    (
      (SELECT auth.uid()) = user_id
      AND status = 'pending'
      AND public.is_package_open_for_sale(package_id)
    )
    OR public.is_admin()
  );

-- Reload PostgREST schema cache
NOTIFY pgrst, 'reload schema';

-- Verify current package availability states
SELECT id, name, price, availability_status, result_status, expires_at,
       public.is_package_open_for_sale(id) AS open_for_sale
FROM public.vip_packages
ORDER BY id;
