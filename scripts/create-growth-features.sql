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
