-- ============================================================
-- ADD "3+ Odds" 7-DAY PASS (GHS 125.00)
-- Run in: Supabase Dashboard -> SQL Editor
-- ============================================================

INSERT INTO public.vip_packages (
  id,
  name,
  price,
  availability_status,
  result_status,
  is_published
)
VALUES (
  'three_plus_odds',
  '3+ Odds',
  125,
  'draft',
  'pending',
  false
)
ON CONFLICT (id) DO UPDATE
SET name = EXCLUDED.name,
    price = 125;

-- Update has_paid_access so 3+ Odds tickets grant 7 full days of access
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
        -- 7-Day Pass for 3+ Odds
        (
          p_package_id = 'three_plus_odds'
          AND EXISTS (
            SELECT 1
            FROM public.user_tickets ut
            WHERE ut.user_id = (SELECT auth.uid())
              AND ut.package_id = 'three_plus_odds'
              AND ut.purchased_at >= (NOW() - INTERVAL '7 days')
          )
        )
        -- Valid ticket for the CURRENT active batch (standard daily packages)
        OR EXISTS (
          SELECT 1
          FROM public.user_tickets ut
          JOIN public.vip_packages vp ON vp.id = ut.package_id
          WHERE ut.user_id = (SELECT auth.uid())
            AND ut.package_id = p_package_id
            AND p_package_id <> 'three_plus_odds'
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

SELECT id, name, price, availability_status, result_status
FROM public.vip_packages
WHERE id = 'three_plus_odds';
