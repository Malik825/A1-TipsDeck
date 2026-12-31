-- ============================================================
-- READ-ONLY FORENSIC AUDIT: ALL USERS, ROLES, ACCESS & PAYMENTS
-- Run in: Supabase Dashboard -> SQL Editor
-- ============================================================

-- 1. OVERALL SUMMARY
SELECT
  (SELECT COUNT(*) FROM auth.users) AS total_auth_users,
  (SELECT COUNT(*) FROM public.profiles) AS total_profiles,
  (SELECT COUNT(*) FROM public.profiles WHERE LOWER(COALESCE(role, '')) IN ('admin', 'superadmin', 'super-admin', 'super_admin')) AS profile_admins,
  (SELECT COUNT(*) FROM auth.users WHERE LOWER(COALESCE(raw_app_meta_data->>'role', '')) IN ('admin', 'superadmin', 'super-admin', 'super_admin')) AS jwt_admins,
  (SELECT COUNT(*) FROM public.subscriptions WHERE status = 'active' AND (expires_at IS NULL OR expires_at > NOW())) AS active_subscriptions,
  (SELECT COUNT(*) FROM public.user_tickets) AS total_tickets,
  (SELECT COUNT(*) FROM public.manual_payments WHERE status = 'approved') AS approved_payments,
  (SELECT COUNT(*) FROM public.manual_payments WHERE status = 'pending') AS pending_payments;

-- 2. ALL ADMINS / SUPERADMINS (Verify EVERY row is legitimately yours!)
SELECT
  u.email,
  u.raw_app_meta_data->>'role'  AS jwt_role,
  p.role                        AS profile_role,
  (to_jsonb(p)->>'is_admin')    AS profile_is_admin,
  u.raw_user_meta_data->>'role' AS user_meta_role_untrusted,
  u.last_sign_in_at,
  u.created_at
FROM auth.users u
LEFT JOIN public.profiles p ON p.id = u.id
WHERE LOWER(COALESCE(p.role, '')) IN ('admin', 'superadmin', 'super-admin', 'super_admin')
   OR LOWER(COALESCE(u.raw_app_meta_data->>'role', '')) IN ('admin', 'superadmin', 'super-admin', 'super_admin')
   OR LOWER(COALESCE(u.raw_user_meta_data->>'role', '')) IN ('admin', 'superadmin', 'super-admin', 'super_admin')
   OR (to_jsonb(p)->>'is_admin') = 'true'
ORDER BY u.created_at ASC;

-- 3. ACTIVE SUBSCRIPTIONS (Flag any with NO matching approved payment)
SELECT
  u.email,
  s.subscription_type,
  s.status,
  s.amount_paid,
  s.payment_ref,
  s.starts_at,
  s.expires_at,
  mp.status AS matching_payment_status,
  mp.amount AS matching_payment_amount,
  CASE
    WHEN mp.id IS NULL THEN 'NO_MATCHING_PAYMENT_CHECK'
    WHEN mp.status <> 'approved' THEN 'PAYMENT_NOT_APPROVED'
    ELSE 'OK'
  END AS audit_flag
FROM public.subscriptions s
LEFT JOIN auth.users u ON u.id = s.user_id
LEFT JOIN public.manual_payments mp
  ON (s.payment_ref IS NOT NULL AND mp.reference_code = s.payment_ref)
WHERE s.status = 'active'
  AND (s.expires_at IS NULL OR s.expires_at > NOW())
ORDER BY s.created_at DESC;

-- 4. SUSPICIOUS TICKETS (Simulated, free-claimed paid pkg, or no approved payment)
SELECT
  u.email,
  t.id AS ticket_id,
  t.package_id,
  t.payment_ref,
  t.purchased_at,
  vp.price AS current_pkg_price,
  mp.status AS payment_status,
  mp.amount AS payment_amount,
  CASE
    WHEN t.id LIKE 'ticket_sim_%' THEN 'SIMULATED_TICKET'
    WHEN t.payment_ref = 'free_claim' AND COALESCE(vp.price, 0) > 0 THEN 'FREE_CLAIM_ON_PAID_PKG'
    WHEN mp.id IS NULL AND COALESCE(vp.price, 0) > 0 THEN 'NO_PAYMENT_RECORD'
    WHEN mp.status IS DISTINCT FROM 'approved' AND COALESCE(vp.price, 0) > 0 THEN 'UNAPPROVED_PAYMENT'
    WHEN mp.amount IS NOT NULL AND COALESCE(vp.price, 0) > 0 AND mp.amount + 0.01 < vp.price
         AND COALESCE(mp.reference_code, '') NOT LIKE 'NG-%' THEN 'POSSIBLE_UNDERPAYMENT'
    ELSE 'OK'
  END AS audit_flag
FROM public.user_tickets t
LEFT JOIN auth.users u ON u.id = t.user_id
LEFT JOIN public.vip_packages vp ON vp.id = t.package_id
LEFT JOIN public.manual_payments mp
  ON (t.payment_ref IS NOT NULL AND mp.reference_code = t.payment_ref)
WHERE t.purchased_at >= NOW() - INTERVAL '30 days'
ORDER BY t.purchased_at DESC;

-- 5. FULL USER STATUS SNAPSHOT (Most recent 100 users)
SELECT
  u.email,
  COALESCE(p.role, 'user') AS role,
  u.email_confirmed_at IS NOT NULL AS email_verified,
  u.last_sign_in_at,
  (SELECT COUNT(*) FROM public.subscriptions s
   WHERE s.user_id = u.id AND s.status = 'active' AND (s.expires_at IS NULL OR s.expires_at > NOW())) AS active_subs,
  (SELECT COUNT(*) FROM public.user_tickets t
   WHERE t.user_id = u.id) AS total_tickets,
  (SELECT COALESCE(SUM(mp.amount), 0) FROM public.manual_payments mp
   WHERE mp.user_id = u.id AND mp.status = 'approved'
     AND COALESCE(mp.reference_code, '') NOT LIKE 'NG-%'
     AND mp.amount < 10000) AS total_paid_ghs,
  u.created_at
FROM auth.users u
LEFT JOIN public.profiles p ON p.id = u.id
ORDER BY u.created_at DESC
LIMIT 100;
