import { createClient } from "npm:@supabase/supabase-js@2";

// ============================================================
// Abandoned Checkout Recovery (SMS Nudge via Moolre SMS API)
// Finds dropped Ghana MoMo checkouts (15m - 24h old) where the
// user never completed payment for that package, sends one
// friendly SMS reminder, and stamps recovery_sms_sent_at.
// ============================================================

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers":
    "authorization, x-client-info, apikey, content-type, x-recovery-secret",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

const MOOLRE_SMS_BASE = "https://api.moolre.com";

function normalizeGhPhone(raw: string): string | null {
  const digits = raw.replace(/\D/g, "");
  if (digits.length === 10 && digits.startsWith("0")) return "233" + digits.slice(1);
  if (digits.length === 12 && digits.startsWith("233")) return digits;
  return null;
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }

  if (req.method !== "POST") {
    return new Response("Method not allowed", { status: 405, headers: corsHeaders });
  }

  try {
    const supabaseUrl = Deno.env.get("SUPABASE_URL")!;
    const adminKey =
      Deno.env.get("SUPABASE_SECRET_KEY") ||
      Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
    const supabaseAdmin = createClient(supabaseUrl, adminKey, {
      auth: { autoRefreshToken: false, persistSession: false },
    });

    // Authorize either via cron secret or authenticated admin JWT
    const cronSecret = Deno.env.get("RECOVERY_CRON_SECRET");
    const providedSecret = req.headers.get("x-recovery-secret");
    const isCronAuth = Boolean(cronSecret && providedSecret && providedSecret === cronSecret);

    if (!isCronAuth) {
      const authHeader = req.headers.get("Authorization");
      if (!authHeader) {
        return new Response(JSON.stringify({ error: "Unauthorized" }), {
          status: 401,
          headers: { ...corsHeaders, "Content-Type": "application/json" },
        });
      }
      const userToken = authHeader.replace(/^Bearer\s+/i, "").trim();
      const { data: { user }, error: authErr } = await supabaseAdmin.auth.getUser(userToken);
      if (authErr || !user) {
        return new Response(JSON.stringify({ error: "Invalid user session" }), {
          status: 401,
          headers: { ...corsHeaders, "Content-Type": "application/json" },
        });
      }

      const { data: profile } = await supabaseAdmin
        .from("profiles")
        .select("role")
        .eq("id", user.id)
        .maybeSingle();

      const ADMIN_ROLES = ["admin", "superadmin", "super-admin", "super_admin"];
      const role = String(user.app_metadata?.role || profile?.role || "").toLowerCase().trim();
      if (!ADMIN_ROLES.includes(role)) {
        return new Response(JSON.stringify({ error: "Forbidden: Admin access required" }), {
          status: 403,
          headers: { ...corsHeaders, "Content-Type": "application/json" },
        });
      }
    }

    const body = await req.json().catch(() => ({}));
    const dryRun = Boolean(body?.dryRun);

    // Load Moolre SMS credentials
    const { data: dbSettings } = await supabaseAdmin
      .from("admin_settings")
      .select("moolre_api_user, moolre_secret_key, moolre_pub_key, moolre_sender_id")
      .eq("id", 1)
      .maybeSingle();

    const apiUser = dbSettings?.moolre_api_user || Deno.env.get("MOOLRE_API_USER") || "a1tipsdeck";
    const vasKey = dbSettings?.moolre_secret_key || Deno.env.get("MOOLRE_SECRET_KEY") || dbSettings?.moolre_pub_key || "";
    const senderId = dbSettings?.moolre_sender_id || Deno.env.get("MOOLRE_SENDER_ID") || "A1TIPSDECK";

    // Window: dropped between 15 minutes ago and 24 hours ago
    const now = Date.now();
    const minCreatedAt = new Date(now - 24 * 60 * 60 * 1000).toISOString();
    const maxCreatedAt = new Date(now - 15 * 60 * 1000).toISOString();

    const { data: candidates, error: fetchErr } = await supabaseAdmin
      .from("manual_payments")
      .select("id, user_id, package_id, amount, sender_phone, reference_code, status, created_at, recovery_sms_sent_at")
      .in("status", ["pending", "rejected"])
      .is("recovery_sms_sent_at", null)
      .gte("created_at", minCreatedAt)
      .lte("created_at", maxCreatedAt)
      .or("reference_code.ilike.moolre_%,network.ilike.%moolre%")
      .order("created_at", { ascending: false })
      .limit(50);

    if (fetchErr) {
      return new Response(JSON.stringify({ error: fetchErr.message }), {
        status: 500,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    // Check which users already succeeded in the last 24h so we never nudge someone who already paid
    const { data: recentApproved } = await supabaseAdmin
      .from("manual_payments")
      .select("user_id, package_id")
      .eq("status", "approved")
      .gte("created_at", minCreatedAt);

    const paidKeys = new Set(
      (recentApproved || []).map((r: any) => `${r.user_id}:${r.package_id}`)
    );

    // Deduplicate by phone so each person receives at most 1 reminder
    const seenPhones = new Set<string>();
    const eligible: any[] = [];

    for (const row of candidates || []) {
      const phone = normalizeGhPhone(String(row.sender_phone || ""));
      if (!phone) continue;
      if (paidKeys.has(`${row.user_id}:${row.package_id}`)) continue;
      if (seenPhones.has(phone)) continue;
      seenPhones.add(phone);
      eligible.push({ ...row, normalizedPhone: phone });
    }

    if (dryRun) {
      return new Response(
        JSON.stringify({ dryRun: true, eligibleCount: eligible.length, sentCount: 0 }),
        { status: 200, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    if (!vasKey) {
      return new Response(
        JSON.stringify({ error: "Moolre SMS key (moolre_secret_key) is not configured in Admin Settings." }),
        { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    let sentCount = 0;
    const nowIso = new Date().toISOString();

    for (const item of eligible) {
      const pkgLabel = String(item.package_id || "VIP").replace(/_/g, " ").toUpperCase();
      const checkoutUrl = `https://www.a1-tipsdeck.com/checkout?pkgId=${encodeURIComponent(item.package_id)}`;
      const msg = `A1-TIPSDECK: Your ${pkgLabel} slip is still live before kickoff. Complete your MoMo checkout here: ${checkoutUrl}`;

      try {
        const smsRes = await fetch(`${MOOLRE_SMS_BASE}/open/sms/send`, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "X-API-USER": apiUser,
            "X-API-VASKEY": vasKey,
          },
          body: JSON.stringify({
            type: 1,
            senderid: senderId,
            messages: [
              {
                recipient: item.normalizedPhone,
                message: msg,
                ref: `rec_${item.id}_${Date.now()}`,
              },
            ],
          }),
        });

        if (smsRes.ok) {
          await supabaseAdmin
            .from("manual_payments")
            .update({ recovery_sms_sent_at: nowIso })
            .eq("id", item.id);
          sentCount += 1;
        }
      } catch (e) {
        console.warn("Recovery SMS failed for:", item.id, e);
      }
    }

    return new Response(
      JSON.stringify({
        eligibleCount: eligible.length,
        sentCount,
      }),
      { status: 200, headers: { ...corsHeaders, "Content-Type": "application/json" } }
    );
  } catch (err: any) {
    console.error("abandoned-checkout-recovery error:", err);
    return new Response(JSON.stringify({ error: err.message }), {
      status: 500,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  }
});
