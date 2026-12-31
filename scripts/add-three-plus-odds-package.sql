-- ============================================================
-- ADD "3+ Odds" VIP PACKAGE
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
  35,
  'draft',
  'pending',
  false
)
ON CONFLICT (id) DO UPDATE
SET name = EXCLUDED.name;

SELECT id, name, price, availability_status, result_status
FROM public.vip_packages
ORDER BY id;
