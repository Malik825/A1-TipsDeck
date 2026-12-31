-- ============================================================
-- IN-APP CUSTOMER CARE / SUPPORT MESSAGES
-- Run in: Supabase Dashboard -> SQL Editor
-- ============================================================

CREATE TABLE IF NOT EXISTS public.support_messages (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  sender_role TEXT NOT NULL CHECK (sender_role IN ('user', 'admin')),
  sender_email TEXT,
  message TEXT NOT NULL CHECK (char_length(trim(message)) > 0 AND char_length(message) <= 2000),
  is_read BOOLEAN NOT NULL DEFAULT false,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_support_messages_user_created
  ON public.support_messages(user_id, created_at ASC);

ALTER TABLE public.support_messages ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Users view own support messages" ON public.support_messages;
CREATE POLICY "Users view own support messages"
  ON public.support_messages FOR SELECT
  TO authenticated
  USING ((SELECT auth.uid()) = user_id OR public.is_admin());

DROP POLICY IF EXISTS "Users send own support messages" ON public.support_messages;
CREATE POLICY "Users send own support messages"
  ON public.support_messages FOR INSERT
  TO authenticated
  WITH CHECK (
    ((SELECT auth.uid()) = user_id AND sender_role = 'user')
    OR public.is_admin()
  );

DROP POLICY IF EXISTS "Users mark own support messages read" ON public.support_messages;
CREATE POLICY "Users mark own support messages read"
  ON public.support_messages FOR UPDATE
  TO authenticated
  USING ((SELECT auth.uid()) = user_id OR public.is_admin())
  WITH CHECK ((SELECT auth.uid()) = user_id OR public.is_admin());

DROP POLICY IF EXISTS "Admins full access support messages" ON public.support_messages;
CREATE POLICY "Admins full access support messages"
  ON public.support_messages FOR ALL
  TO authenticated
  USING (public.is_admin())
  WITH CHECK (public.is_admin());

GRANT SELECT, INSERT, UPDATE ON public.support_messages TO authenticated;

NOTIFY pgrst, 'reload schema';
