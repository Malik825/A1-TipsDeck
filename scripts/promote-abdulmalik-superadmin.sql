-- ============================================================
-- PROMOTE abdulmaliksuleman75@gmail.com TO SUPERADMIN
-- Run this in: Supabase Dashboard -> SQL Editor
-- ============================================================

DO $$
DECLARE
  v_email TEXT := 'abdulmaliksuleman75@gmail.com';
  v_user_id UUID;
BEGIN
  SELECT id INTO v_user_id
  FROM auth.users
  WHERE LOWER(email) = LOWER(v_email);

  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'No user found with email: %', v_email;
  END IF;

  -- 1. Set superadmin role in auth.users app_metadata (JWT claim)
  UPDATE auth.users
  SET
    raw_app_meta_data = COALESCE(raw_app_meta_data, '{}'::jsonb) || '{"role": "superadmin"}'::jsonb,
    email_confirmed_at = COALESCE(email_confirmed_at, NOW()),
    updated_at = NOW()
  WHERE id = v_user_id;

  -- 2. Set superadmin role in public.profiles (checked by RLS is_admin())
  INSERT INTO public.profiles (id, email, role, created_at)
  VALUES (v_user_id, v_email, 'superadmin', NOW())
  ON CONFLICT (id) DO UPDATE
    SET role = 'superadmin', email = EXCLUDED.email;

  RAISE NOTICE 'SUCCESS! % (ID: %) promoted to superadmin.', v_email, v_user_id;
END;
$$;

-- Verify promotion
SELECT
  u.id,
  u.email,
  u.raw_app_meta_data->>'role' AS auth_role,
  p.role                       AS profile_role
FROM auth.users u
LEFT JOIN public.profiles p ON p.id = u.id
WHERE LOWER(u.email) = LOWER('abdulmaliksuleman75@gmail.com');
