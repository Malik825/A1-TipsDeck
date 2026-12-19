-- ============================================================
-- GROWTH FEATURES MIGRATION
-- 1. Referrals tracking table
-- 2. Web Push subscriptions table
-- 3. Abandoned checkout recovery tracking column
-- Run in: Supabase Dashboard -> SQL Editor
-- ============================================================

-- 1. Referrals Table
CREATE TABLE IF NOT EXISTS public.referrals (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  referrer_id UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  referred_user_id UUID NOT NULL UNIQUE REFERENCES auth.users(id) ON DELETE CASCADE,
  referral_code TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'signed_up', -- 'signed_up' | 'converted' | 'rewarded'
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  converted_at TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS idx_referrals_code ON public.referrals(referral_code);
CREATE INDEX IF NOT EXISTS idx_referrals_referrer ON public.referrals(referrer_id);

ALTER TABLE public.referrals ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Users can view own referrals" ON public.referrals;
CREATE POLICY "Users can view own referrals"
ON public.referrals FOR SELECT
TO authenticated
USING (
  (select auth.uid()) = referrer_id
  OR (select auth.uid()) = referred_user_id
  OR public.is_admin()
);

DROP POLICY IF EXISTS "Users can insert own referral signup" ON public.referrals;
CREATE POLICY "Users can insert own referral signup"
ON public.referrals FOR INSERT
TO authenticated
WITH CHECK ((select auth.uid()) = referred_user_id);

DROP POLICY IF EXISTS "Admins full access on referrals" ON public.referrals;
CREATE POLICY "Admins full access on referrals"
ON public.referrals FOR ALL
TO authenticated
USING (public.is_admin())
WITH CHECK (public.is_admin());

-- 2. Web Push Subscriptions Table
CREATE TABLE IF NOT EXISTS public.push_subscriptions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID REFERENCES auth.users(id) ON DELETE CASCADE,
  endpoint TEXT NOT NULL UNIQUE,
  p256dh TEXT NOT NULL,
  auth TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE public.push_subscriptions ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Users manage own push subscriptions" ON public.push_subscriptions;
CREATE POLICY "Users manage own push subscriptions"
ON public.push_subscriptions FOR ALL
TO authenticated
USING ((select auth.uid()) = user_id OR public.is_admin())
WITH CHECK ((select auth.uid()) = user_id OR public.is_admin());

-- 3. Abandoned Checkout Recovery tracking on manual_payments
ALTER TABLE public.manual_payments
  ADD COLUMN IF NOT EXISTS recovery_sms_sent_at TIMESTAMPTZ;

-- 4. Loyalty Points Ledger (1 pt per GH₵ 1 spent; 10 pts = GH₵ 1 redeem value)
CREATE TABLE IF NOT EXISTS public.loyalty_points_ledger (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  points INTEGER NOT NULL CHECK (points <> 0),
  source TEXT NOT NULL, -- 'purchase' | 'referral_bonus' | 'redemption' | 'admin_grant'
  reference TEXT NOT NULL,
  description TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT loyalty_points_unique_source_ref UNIQUE (source, reference)
);

CREATE INDEX IF NOT EXISTS idx_loyalty_points_user_created
  ON public.loyalty_points_ledger(user_id, created_at DESC);

ALTER TABLE public.loyalty_points_ledger ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Users view own loyalty points" ON public.loyalty_points_ledger;
CREATE POLICY "Users view own loyalty points"
ON public.loyalty_points_ledger FOR SELECT
TO authenticated
USING ((select auth.uid()) = user_id OR public.is_admin());

DROP POLICY IF EXISTS "Admins manage loyalty points" ON public.loyalty_points_ledger;
CREATE POLICY "Admins manage loyalty points"
ON public.loyalty_points_ledger FOR ALL
TO authenticated
USING (public.is_admin())
WITH CHECK (public.is_admin());

-- 5. Auto-award points on every approved payment (+ referral conversion bonus)
CREATE OR REPLACE FUNCTION public.award_loyalty_points_on_payment()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_is_nigeria BOOLEAN;
  v_ghs_amount NUMERIC;
  v_points INTEGER;
  v_ref TEXT;
  v_referrer_id UUID;
BEGIN
  IF NEW.status <> 'approved' OR NEW.user_id IS NULL THEN
    RETURN NEW;
  END IF;

  IF TG_OP = 'UPDATE' AND OLD.status = 'approved' THEN
    RETURN NEW;
  END IF;

  v_ref := COALESCE(NULLIF(TRIM(NEW.reference_code), ''), NEW.id::TEXT);

  -- Detect Nigeria NGN rows so points are normalized to GHS equivalent
  v_is_nigeria := (
    COALESCE(NEW.reference_code, '') LIKE 'NG-%'
    OR COALESCE(NEW.network, '') ILIKE '%Moniepoint%'
    OR COALESCE(NEW.network, '') LIKE '%₦%'
  );

  IF v_is_nigeria THEN
    SELECT price INTO v_ghs_amount
    FROM public.vip_packages
    WHERE id = NEW.package_id
    LIMIT 1;

    IF v_ghs_amount IS NULL THEN
      v_ghs_amount := ROUND(COALESCE(NEW.amount, 0) / 115.0, 2);
    END IF;
  ELSE
    v_ghs_amount := COALESCE(NEW.amount, 0);
  END IF;

  -- Ignore zero/negative or test-artifact amounts (>= 10000 GHS)
  IF v_ghs_amount > 0 AND v_ghs_amount < 10000 THEN
    v_points := GREATEST(1, FLOOR(v_ghs_amount)::INTEGER);

    INSERT INTO public.loyalty_points_ledger (user_id, points, source, reference, description)
    VALUES (
      NEW.user_id,
      v_points,
      'purchase',
      v_ref,
      'Earned from ' || UPPER(REPLACE(COALESCE(NEW.package_id, 'VIP'), '_', ' '))
    )
    ON CONFLICT (source, reference) DO NOTHING;
  END IF;

  -- Mark pending referral as converted and reward referrer (+25 pts) on first paid order
  UPDATE public.referrals
  SET status = 'converted', converted_at = NOW()
  WHERE referred_user_id = NEW.user_id
    AND status = 'signed_up'
  RETURNING referrer_id INTO v_referrer_id;

  IF v_referrer_id IS NOT NULL AND v_referrer_id <> NEW.user_id THEN
    INSERT INTO public.loyalty_points_ledger (user_id, points, source, reference, description)
    VALUES (
      v_referrer_id,
      25,
      'referral_bonus',
      'ref_' || NEW.user_id::TEXT,
      'Referral bonus — invited friend made their first VIP purchase'
    )
    ON CONFLICT (source, reference) DO NOTHING;
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_award_loyalty_points ON public.manual_payments;
CREATE TRIGGER trg_award_loyalty_points
AFTER INSERT OR UPDATE OF status ON public.manual_payments
FOR EACH ROW
WHEN (NEW.status = 'approved')
EXECUTE FUNCTION public.award_loyalty_points_on_payment();

-- 6. Atomic Points Redemption RPC (10 pts = GH₵ 1)
CREATE OR REPLACE FUNCTION public.redeem_points_for_package(p_package_id TEXT)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_user_id UUID := auth.uid();
  v_pkg_name TEXT;
  v_pkg_price NUMERIC;
  v_points_cost INTEGER;
  v_balance INTEGER;
  v_ref TEXT;
  v_ticket_id TEXT;
  v_is_sub BOOLEAN := (p_package_id LIKE 'sub_%');
BEGIN
  IF v_user_id IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'error', 'Please sign in to redeem points.');
  END IF;

  -- Serialize redemptions per user to prevent double-spending
  PERFORM pg_advisory_xact_lock(hashtext(v_user_id::TEXT));

  IF v_is_sub THEN
    SELECT name, price INTO v_pkg_name, v_pkg_price
    FROM public.subscription_plans
    WHERE id = p_package_id
    LIMIT 1;
  ELSE
    SELECT name, price INTO v_pkg_name, v_pkg_price
    FROM public.vip_packages
    WHERE id = p_package_id
      AND COALESCE(is_active, true) = true
    LIMIT 1;
  END IF;

  IF v_pkg_price IS NULL OR v_pkg_price <= 0 THEN
    RETURN jsonb_build_object('ok', false, 'error', 'This package is not available for points redemption.');
  END IF;

  v_points_cost := CEIL(v_pkg_price * 10)::INTEGER;

  SELECT COALESCE(SUM(points), 0)::INTEGER INTO v_balance
  FROM public.loyalty_points_ledger
  WHERE user_id = v_user_id;

  IF v_balance < v_points_cost THEN
    RETURN jsonb_build_object(
      'ok', false,
      'error', 'Not enough points yet.',
      'balance', v_balance,
      'required', v_points_cost
    );
  END IF;

  v_ref := 'points_' || p_package_id || '_' || replace(v_user_id::TEXT, '-', '') || '_' || floor(extract(epoch from now()) * 1000)::BIGINT::TEXT;
  v_ticket_id := 'ticket_pts_' || floor(extract(epoch from now()) * 1000)::BIGINT::TEXT || '_' || substr(md5(random()::TEXT), 1, 5);

  INSERT INTO public.loyalty_points_ledger (user_id, points, source, reference, description)
  VALUES (
    v_user_id,
    -v_points_cost,
    'redemption',
    v_ref,
    'Activated ' || COALESCE(v_pkg_name, UPPER(REPLACE(p_package_id, '_', ' '))) || ' with points'
  );

  INSERT INTO public.user_tickets (id, user_id, package_id, payment_ref)
  VALUES (v_ticket_id, v_user_id, p_package_id, v_ref);

  IF v_is_sub THEN
    INSERT INTO public.subscriptions (
      user_id,
      subscription_type,
      status,
      amount_paid,
      payment_ref,
      proof_url,
      expires_at
    ) VALUES (
      v_user_id,
      replace(p_package_id, 'sub_', ''),
      'active',
      0,
      v_ref,
      NULL,
      NOW() + INTERVAL '30 days'
    );
  END IF;

  RETURN jsonb_build_object(
    'ok', true,
    'ticket_id', v_ticket_id,
    'package_name', v_pkg_name,
    'points_spent', v_points_cost,
    'new_balance', v_balance - v_points_cost
  );
END;
$$;

REVOKE ALL ON FUNCTION public.redeem_points_for_package(TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.redeem_points_for_package(TEXT) TO authenticated;
