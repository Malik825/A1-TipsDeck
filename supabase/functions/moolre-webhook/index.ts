import { createClient } from "npm:@supabase/supabase-js@2";

// ============================================================
// Moolre Payment Webhook Handler
// ============================================================

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers":
    "authorization, x-client-info, apikey, content-type, x-moolre-signature",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

function toUuidIfHex32(id: string | null): string | null {
  if (!id) return null;
  if (/^[0-9a-f]{32}$/i.test(id)) {
    return `${id.slice(0, 8)}-${id.slice(8, 12)}-${id.slice(12, 16)}-${id.slice(16, 20)}-${id.slice(20)}`;
  }
  return id;
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }

  if (req.method !== "POST") {
    return new Response("Method not allowed", { status: 405, headers: corsHeaders });
  }

  try {
    const rawBody = await req.text();
    const payload = JSON.parse(rawBody);

    console.log("Moolre webhook payload:", JSON.stringify(payload));

    // ── Status check ──────────────────────────────────────────
    // Moolre sends:
    //   { status: 1, code: "P01", event: "payment.succeeded", data: { txstatus: 1, externalref: "...", transactionid: "...", amount: "25.00", payer: "233..." } }
    // Also support legacy status: 200 payloads just in case.
    const txStatus = payload.data?.txstatus;
    const isFailed =
      txStatus === 2 ||
      txStatus === "2" ||
      payload.code === "P02" ||
      payload.event === "payment.failed";

    const isSuccess =
      !isFailed &&
      (
        txStatus === 1 ||
        txStatus === "1" ||
        payload.event === "payment.succeeded" ||
        payload.code === "P01" ||
        (
          (payload.status === 200 || payload.status === "200") &&
          (
            payload.message?.toLowerCase()?.includes("success") ||
            payload.data?.status?.toLowerCase() === "successful"
          )
        )
      );

    if (isFailed) {
      const failedRef = String(
        payload.data?.externalref ||
        payload.externalref ||
        payload.data?.reference ||
        payload.reference ||
        ""
      ).trim();

      if (failedRef) {
        const supabaseUrl = Deno.env.get("SUPABASE_URL")!;
        const serviceRoleKey =
          Deno.env.get("SUPABASE_SECRET_KEY") ||
          Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
        const supabaseAdmin = createClient(supabaseUrl, serviceRoleKey, {
          auth: { autoRefreshToken: false, persistSession: false },
        });

        await supabaseAdmin
          .from("manual_payments")
          .update({
            status: "rejected",
            rejection_reason: String(payload.data?.reason || payload.message || "Payment failed or cancelled on MoMo"),
            updated_at: new Date().toISOString(),
          })
          .eq("reference_code", failedRef)
          .eq("status", "pending");

        console.log(`Marked pending Moolre payment as rejected (failed): ref=${failedRef}`);
      }

      return new Response(JSON.stringify({ message: "Failed payment recorded" }), {
        status: 200,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    if (!isSuccess) {
      console.log("Payment not successful, ignoring:", payload.status, payload.code, payload.event, txStatus, payload.message);
      return new Response(JSON.stringify({ message: "Non-success event ignored" }), {
        status: 200,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    // ── Extract identifiers ───────────────────────────────────
    // Moolre returns our tracking ref in `data.externalref` (NOT `data.reference`, which is the narration).
    const reference: string = String(
      payload.data?.externalref ||
      payload.externalref ||
      payload.data?.reference ||
      payload.reference ||
      ""
    ).trim();
    const transactionId: string = String(
      payload.data?.transactionid ||
      payload.data?.transaction_id ||
      payload.data?.transid ||
      payload.data?.thirdpartyref ||
      "moolre_verified"
    ).trim();
    const amountPaid: number = Number(payload.data?.amount || payload.amount || 0);
    const phoneNumber: string = String(
      payload.data?.payer ||
      payload.data?.phone ||
      payload.data?.msisdn ||
      ""
    ).trim();
    const payerName: string = String(payload.data?.payername || "Moolre MoMo").trim();
    const payerNetwork: string = String(payload.data?.payernetwork || "MoMo").trim();

    if (!reference) {
      console.warn("No externalref/reference in Moolre webhook payload");
      return new Response(JSON.stringify({ message: "No reference" }), {
        status: 200,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    // Parse our embedded reference: moolre_{packageId}_{userId32}_{timestamp}
    let packageId: string | null = null;
    let userId: string | null = null;

    if (reference.startsWith("moolre_")) {
      const parts = reference.split("_");
      if (parts.length >= 4) {
        userId = toUuidIfHex32(parts[parts.length - 2]);
        packageId = parts.slice(1, parts.length - 2).join("_");
      }
    }

    const supabaseUrl = Deno.env.get("SUPABASE_URL")!;
    const serviceRoleKey =
      Deno.env.get("SUPABASE_SECRET_KEY") ||
      Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
    const supabaseAdmin = createClient(supabaseUrl, serviceRoleKey, {
      auth: { autoRefreshToken: false, persistSession: false },
    });

    // ── Re-verify transaction directly with Moolre API (prevents forged webhooks!) ──
    const { data: dbSettings } = await supabaseAdmin
      .from("admin_settings")
      .select("moolre_api_user, moolre_pub_key, moolre_account_number, moolre_webhook_secret")
      .eq("id", 1)
      .maybeSingle();

    const webhookSecret = dbSettings?.moolre_webhook_secret || Deno.env.get("MOOLRE_WEBHOOK_SECRET") || "";
    const providedSig = req.headers.get("x-moolre-signature") || "";
    if (webhookSecret && providedSig && providedSig !== webhookSecret) {
      console.error("Invalid Moolre webhook secret header");
      return new Response(JSON.stringify({ error: "Invalid webhook signature" }), {
        status: 401,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    const apiUser = dbSettings?.moolre_api_user || Deno.env.get("MOOLRE_API_USER") || "";
    const pubKey = dbSettings?.moolre_pub_key || Deno.env.get("MOOLRE_PUB_KEY") || "";
    const accountNumber = dbSettings?.moolre_account_number || Deno.env.get("MOOLRE_ACCOUNT_NUMBER") || "";

    if (!apiUser || !pubKey || !accountNumber) {
      console.error("Missing Moolre verification credentials on server");
      return new Response(JSON.stringify({ error: "Server verification misconfigured" }), {
        status: 500,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    const verifyRes = await fetch("https://api.moolre.com/open/transact/status", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-API-USER": apiUser,
        "X-API-PUBKEY": pubKey,
      },
      body: JSON.stringify({
        type: 1,
        idtype: 1,
        id: reference,
        accountnumber: accountNumber,
      }),
    });

    const verifyData = await verifyRes.json().catch(() => ({}));
    const verifiedSuccess =
      verifyData?.data?.txstatus === 1 ||
      verifyData?.data?.txstatus === "1" ||
      (typeof verifyData?.data?.status === "string" && verifyData.data.status.toLowerCase() === "successful");

    if (!verifiedSuccess) {
      console.error(`Moolre webhook verification FAILED for ref=${reference}`, JSON.stringify(verifyData));
      return new Response(JSON.stringify({ error: "Transaction not verified with Moolre" }), {
        status: 403,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    const verifiedAmount = Number(verifyData?.data?.amount || 0);

    // ── Idempotency check ─────────────────────────────────────
    const { data: existingPayment } = await supabaseAdmin
      .from("manual_payments")
      .select("id, user_id, package_id, status, amount")
      .eq("reference_code", reference)
      .maybeSingle();

    const finalUserId = existingPayment?.user_id || userId;
    const finalPackageId = existingPayment?.package_id || packageId;

    if (!finalPackageId || !finalUserId) {
      console.warn("Could not resolve packageId/userId from reference:", reference);
      return new Response(JSON.stringify({ message: "Unparseable reference" }), {
        status: 200,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    // ── Verify paid amount covers package price ───────────────
    const FALLBACK_SUB_PRICES: Record<string, number> = {
      sub_all_access: 350,
      sub_supreme_vvip: 280,
      sub_supreme: 280,
      sub_vvip_combo: 220,
      sub_vip_combo: 120,
      sub_vip_1: 70,
      sub_vip_2: 70,
      sub_vvip_1: 130,
      sub_vvip_2: 130,
      sub_silver: 100,
      sub_gold: 180,
      sub_platinum: 250,
      sub_vip1: 70,
      sub_vip2: 70,
      sub_vip3: 70,
    };
    let expectedPrice: number | null = null;
    if (finalPackageId.startsWith("sub_")) {
      const { data: subPlan } = await supabaseAdmin
        .from("subscription_plans")
        .select("price")
        .eq("id", finalPackageId)
        .maybeSingle();
      expectedPrice = subPlan && Number(subPlan.price) > 0
        ? Number(subPlan.price)
        : (FALLBACK_SUB_PRICES[finalPackageId] ?? null);
    } else {
      const { data: vipPkg } = await supabaseAdmin
        .from("vip_packages")
        .select("price")
        .eq("id", finalPackageId)
        .maybeSingle();
      expectedPrice = vipPkg && Number(vipPkg.price) > 0 ? Number(vipPkg.price) : null;
    }

    if (expectedPrice !== null && verifiedAmount + 0.01 < expectedPrice) {
      console.error(`Moolre webhook underpayment blocked: ref=${reference}, paid=${verifiedAmount}, expected=${expectedPrice}`);
      return new Response(JSON.stringify({ error: "Paid amount is less than package price" }), {
        status: 400,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    if (existingPayment && existingPayment.status === "approved") {
      console.log("Already processed reference:", reference);
      return new Response(JSON.stringify({ message: "Already processed" }), {
        status: 200,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    if (existingPayment) {
      await supabaseAdmin
        .from("manual_payments")
        .update({
          status: "approved",
          transaction_id: transactionId || "moolre_verified",
          amount: verifiedAmount > 0 ? verifiedAmount : existingPayment.amount,
          updated_at: new Date().toISOString(),
        })
        .eq("id", existingPayment.id);
    } else {
      const { error: paymentError } = await supabaseAdmin.from("manual_payments").insert({
        user_id: finalUserId,
        package_id: finalPackageId,
        amount: verifiedAmount > 0 ? verifiedAmount : amountPaid,
        sender_name: payerName,
        sender_phone: phoneNumber || "N/A",
        reference_code: reference,
        transaction_id: transactionId,
        network: `🇬🇭 Moolre MoMo (${payerNetwork})`,
        proof_url: null,
        status: "approved",
      });

      if (paymentError) {
        console.error("Failed to insert manual_payment:", paymentError);
      }
    }

    // ── Grant ticket (idempotent) ─────────────────────────────
    const isSubscription = finalPackageId.startsWith("sub_");
    const { data: existingTicket } = await supabaseAdmin
      .from("user_tickets")
      .select("id")
      .eq("payment_ref", reference)
      .maybeSingle();

    let ticketId = existingTicket?.id;
    if (!ticketId) {
      ticketId = `ticket_moolre_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
      const { error: ticketError } = await supabaseAdmin.from("user_tickets").insert({
        id: ticketId,
        user_id: finalUserId,
        package_id: finalPackageId,
        payment_ref: reference,
      });

      if (ticketError) {
        console.error("Failed to insert user_ticket:", ticketError);
        return new Response(JSON.stringify({ error: ticketError.message }), {
          status: 500,
          headers: { ...corsHeaders, "Content-Type": "application/json" },
        });
      }
    }

    // ── If subscription — activate subscription row (idempotent) ──
    if (isSubscription) {
      const { data: existingSub } = await supabaseAdmin
        .from("subscriptions")
        .select("id")
        .eq("payment_ref", reference)
        .maybeSingle();

      if (!existingSub) {
        const subscriptionType = finalPackageId.replace("sub_", "");
        const expiresAt = new Date();
        expiresAt.setDate(expiresAt.getDate() + 30);

        const { error: subError } = await supabaseAdmin.from("subscriptions").insert({
          user_id: finalUserId,
          subscription_type: subscriptionType,
          status: "active",
          amount_paid: verifiedAmount > 0 ? verifiedAmount : Number(existingPayment?.amount || 0),
          payment_ref: reference,
          proof_url: null,
          expires_at: expiresAt.toISOString(),
        });

        if (subError) {
          console.warn("Could not create subscription row:", subError);
        }
      }
    }

    console.log(`✅ Moolre webhook fulfilled: user=${finalUserId}, package=${finalPackageId}, ref=${reference}, amount=${amountPaid}`);

    return new Response(JSON.stringify({ status: "success", ticketId }), {
      status: 200,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  } catch (err: any) {
    console.error("Moolre webhook error:", err);
    return new Response(JSON.stringify({ error: err.message }), {
      status: 500,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  }
});

