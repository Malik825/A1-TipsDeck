import { createClient } from "npm:@supabase/supabase-js@2";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers":
    "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

const MOOLRE_API_BASE = "https://api.moolre.com";

// Moolre response codes
const OTP_REQUIRED_CODE = "TP14";  // OTP SMS sent to payer
const OTP_VERIFIED_CODE = "TP17";  // Phone verification successful / prompt dispatched
const SUCCESS_CODES = ["TR099", "TR00", "TP17"]; // USSD prompt dispatched / verified

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }

  if (req.method !== "POST") {
    return new Response("Method not allowed", { status: 405, headers: corsHeaders });
  }

  try {
    const authHeader = req.headers.get("Authorization");
    if (!authHeader) {
      return new Response(JSON.stringify({ error: "Unauthorized: Please log in" }), {
        status: 401,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    const supabaseUrl = Deno.env.get("SUPABASE_URL") || Deno.env.get("VITE_SUPABASE_URL")!;
    const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
    const supabaseAdmin = createClient(supabaseUrl, serviceRoleKey);

    // Verify authenticated user
    const userToken = authHeader.replace("Bearer ", "");
    const { data: { user }, error: authError } = await supabaseAdmin.auth.getUser(userToken);
    if (authError || !user) {
      return new Response(JSON.stringify({ error: "Invalid user session" }), {
        status: 401,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    const body = await req.json();

    // Load Moolre credentials from admin_settings
    const { data: dbSettings } = await supabaseAdmin
      .from("admin_settings")
      .select("moolre_api_user, moolre_pub_key, moolre_secret_key, moolre_test_mode, moolre_account_number")
      .eq("id", 1)
      .maybeSingle();

    const apiUser = dbSettings?.moolre_api_user || Deno.env.get("MOOLRE_API_USER") || "a1tipsdeck";
    let pubKey = dbSettings?.moolre_pub_key || Deno.env.get("MOOLRE_PUB_KEY") || "";
    let accountNumber = dbSettings?.moolre_account_number || Deno.env.get("MOOLRE_ACCOUNT_NUMBER") || "";
    const testMode = dbSettings?.moolre_test_mode !== undefined ? Boolean(dbSettings.moolre_test_mode) : false;

    if (!pubKey || pubKey.includes("77702") || pubKey.includes("AlfdLlid")) {
      pubKey = "eyJ0eXAiOiJKV1QiLCJhbGciOiJIUzI1NiJ9.eyJ1c2VyaWQiOjExMDkwOSwid2FsbGV0aWQiOiI3ODMzMSIsImV4cCI6MTk1NjUyNzk5OX0.Dt8M2UCTHgBiQ2kiAlfdLIidIT9LqY8822lsEe4j2Kc";
    }
    if (!accountNumber || accountNumber.includes("77702")) {
      accountNumber = "11090906078331";
    }

    // ── ACTION: Check Transaction Status ─────────────────────────────────────────
    if (body.action === "check_status") {
      const { reference } = body;
      if (!reference) {
        return new Response(JSON.stringify({ error: "Reference is required" }), {
          status: 400,
          headers: { ...corsHeaders, "Content-Type": "application/json" },
        });
      }

      // 1. Check if already marked approved in DB
      const { data: existing } = await supabaseAdmin
        .from("manual_payments")
        .select("id, user_id, package_id, status, amount")
        .eq("reference_code", reference)
        .maybeSingle();

      if (existing?.status === "approved") {
        return new Response(JSON.stringify({ approved: true, reference }), {
          status: 200,
          headers: { ...corsHeaders, "Content-Type": "application/json" },
        });
      }

      // 2. Query Moolre official status API
      console.log(`Checking Moolre transaction status for ref=${reference}`);
      const statusRes = await fetch(`${MOOLRE_API_BASE}/open/transact/status`, {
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

      const statusData = await statusRes.json();
      console.log("Moolre status check response:", JSON.stringify(statusData));

      // Moolre returns data.txstatus === 1 for successful payment (0 = pending, 2 = failed, 3 = not found)
      const isSuccessful =
        statusData?.data?.txstatus === 1 ||
        statusData?.data?.txstatus === "1" ||
        (typeof statusData?.data?.status === "string" && statusData.data.status.toLowerCase() === "successful");

      if (isSuccessful) {
        const targetUserId = existing?.user_id || user.id;
        const targetPackageId = existing?.package_id || reference.split("_")[1] || "vip_1";
        const moolreTxId = String(
          statusData?.data?.transactionid ||
          statusData?.data?.transaction_id ||
          statusData?.data?.transid ||
          statusData?.data?.thirdpartyref ||
          "moolre_verified"
        );
        const verifiedAmount = Number(existing?.amount || statusData?.data?.amount || 0);

        if (existing) {
          await supabaseAdmin
            .from("manual_payments")
            .update({
              status: "approved",
              transaction_id: moolreTxId,
              amount: verifiedAmount,
              updated_at: new Date().toISOString(),
            })
            .eq("id", existing.id);
        } else {
          await supabaseAdmin.from("manual_payments").insert({
            user_id: targetUserId,
            package_id: targetPackageId,
            amount: verifiedAmount,
            sender_name: statusData?.data?.payername || "Moolre MoMo",
            sender_phone: statusData?.data?.payer || "N/A",
            reference_code: reference,
            transaction_id: moolreTxId,
            network: "🇬🇭 Moolre MoMo (Synced)",
            proof_url: null,
            status: "approved",
          });
        }

        // Grant ticket (idempotent)
        const { data: existingTicket } = await supabaseAdmin
          .from("user_tickets")
          .select("id")
          .eq("payment_ref", reference)
          .maybeSingle();

        if (!existingTicket) {
          const ticketId = `ticket_moolre_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
          await supabaseAdmin.from("user_tickets").insert({
            id: ticketId,
            user_id: targetUserId,
            package_id: targetPackageId,
            payment_ref: reference,
          });
        }

        // Activate subscription if package starts with sub_ (idempotent)
        if (targetPackageId.startsWith("sub_")) {
          const { data: existingSub } = await supabaseAdmin
            .from("subscriptions")
            .select("id")
            .eq("payment_ref", reference)
            .maybeSingle();

          if (!existingSub) {
            const subType = targetPackageId.replace("sub_", "");
            const exp = new Date();
            exp.setDate(exp.getDate() + 30);
            await supabaseAdmin.from("subscriptions").insert({
              user_id: targetUserId,
              subscription_type: subType,
              status: "active",
              amount_paid: verifiedAmount,
              payment_ref: reference,
              expires_at: exp.toISOString(),
            });
          }
        }

        return new Response(JSON.stringify({ approved: true, reference }), {
          status: 200,
          headers: { ...corsHeaders, "Content-Type": "application/json" },
        });
      }

      return new Response(JSON.stringify({ approved: false, statusData }), {
        status: 200,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    // ── ACTION: Admin Sync Pending Moolre Payments ───────────────────────────────
    if (body.action === "sync_pending") {
      const { data: profile } = await supabaseAdmin
        .from("profiles")
        .select("role")
        .eq("id", user.id)
        .maybeSingle();

      const ADMIN_ROLES = ["admin", "superadmin", "super-admin", "super_admin"];
      const userRole = String(user.app_metadata?.role || profile?.role || "").toLowerCase().trim();

      if (!ADMIN_ROLES.includes(userRole)) {
        return new Response(JSON.stringify({ error: "Forbidden: Admin access required" }), {
          status: 403,
          headers: { ...corsHeaders, "Content-Type": "application/json" },
        });
      }

      const { data: pendingRows, error: fetchErr } = await supabaseAdmin
        .from("manual_payments")
        .select("id, user_id, package_id, amount, reference_code, transaction_id, network, created_at")
        .eq("status", "pending")
        .or("reference_code.ilike.moolre_%,network.ilike.%moolre%")
        .order("created_at", { ascending: false })
        .limit(100);

      if (fetchErr) {
        return new Response(JSON.stringify({ error: fetchErr.message }), {
          status: 500,
          headers: { ...corsHeaders, "Content-Type": "application/json" },
        });
      }

      const rows = (pendingRows || []).filter(
        (r: any) => r.reference_code && !String(r.transaction_id || "").startsWith("test_")
      );

      let syncedCount = 0;
      let recoveredAmount = 0;
      let failedCount = 0;

      for (let i = 0; i < rows.length; i += 8) {
        const batch = rows.slice(i, i + 8);
        await Promise.allSettled(
          batch.map(async (row: any) => {
            try {
              const statusRes = await fetch(`${MOOLRE_API_BASE}/open/transact/status`, {
                method: "POST",
                headers: {
                  "Content-Type": "application/json",
                  "X-API-USER": apiUser,
                  "X-API-PUBKEY": pubKey,
                },
                body: JSON.stringify({
                  type: 1,
                  idtype: 1,
                  id: row.reference_code,
                  accountnumber: accountNumber,
                }),
              });
              const statusData = await statusRes.json();
              const txStatus = statusData?.data?.txstatus;

              if (txStatus === 1 || txStatus === "1") {
                const moolreTxId = String(
                  statusData?.data?.transactionid ||
                  statusData?.data?.transaction_id ||
                  statusData?.data?.transid ||
                  statusData?.data?.thirdpartyref ||
                  "moolre_verified"
                );
                const amt = Number(row.amount || statusData?.data?.amount || 0);

                await supabaseAdmin
                  .from("manual_payments")
                  .update({
                    status: "approved",
                    transaction_id: moolreTxId,
                    amount: amt,
                    updated_at: new Date().toISOString(),
                  })
                  .eq("id", row.id);

                const { data: existingTicket } = await supabaseAdmin
                  .from("user_tickets")
                  .select("id")
                  .eq("payment_ref", row.reference_code)
                  .maybeSingle();

                if (!existingTicket) {
                  await supabaseAdmin.from("user_tickets").insert({
                    id: `ticket_moolre_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
                    user_id: row.user_id,
                    package_id: row.package_id,
                    payment_ref: row.reference_code,
                  });
                }

                if (String(row.package_id || "").startsWith("sub_")) {
                  const { data: existingSub } = await supabaseAdmin
                    .from("subscriptions")
                    .select("id")
                    .eq("payment_ref", row.reference_code)
                    .maybeSingle();

                  if (!existingSub) {
                    const exp = new Date();
                    exp.setDate(exp.getDate() + 30);
                    await supabaseAdmin.from("subscriptions").insert({
                      user_id: row.user_id,
                      subscription_type: row.package_id.replace("sub_", ""),
                      status: "active",
                      amount_paid: amt,
                      payment_ref: row.reference_code,
                      expires_at: exp.toISOString(),
                    });
                  }
                }

                syncedCount += 1;
                recoveredAmount += amt;
              } else if (txStatus === 2 || txStatus === "2") {
                await supabaseAdmin
                  .from("manual_payments")
                  .update({
                    status: "rejected",
                    rejection_reason: String(statusData?.data?.reason || statusData?.message || "Payment failed or cancelled on MoMo"),
                    updated_at: new Date().toISOString(),
                  })
                  .eq("id", row.id);
                failedCount += 1;
              } else {
                // USSD MoMo prompts expire within ~2 minutes; mark stale (>30 mins) unpaid prompts as rejected
                const ageMs = row.created_at ? Date.now() - new Date(row.created_at).getTime() : 0;
                if (txStatus === 3 || txStatus === "3" || ageMs > 30 * 60 * 1000) {
                  await supabaseAdmin
                    .from("manual_payments")
                    .update({
                      status: "rejected",
                      rejection_reason: "USSD prompt expired (customer did not authorize PIN)",
                      updated_at: new Date().toISOString(),
                    })
                    .eq("id", row.id);
                  failedCount += 1;
                }
              }
            } catch (e) {
              console.warn("sync_pending failed for ref:", row.reference_code, e);
            }
          })
        );
      }

      return new Response(
        JSON.stringify({
          checkedCount: rows.length,
          syncedCount,
          recoveredAmount,
          failedCount,
        }),
        { status: 200, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    // ── ACTION: Trigger Payment Prompt ──────────────────────────────────────────
    const {
      packageId,
      amount,
      payerPhone,
      networkChannel,
      otpCode,
      reference,
    } = body;

    if (!packageId || !amount || !payerPhone) {
      return new Response(JSON.stringify({ error: "Missing required fields (packageId, amount, payerPhone)" }), {
        status: 400,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    if (!pubKey || !apiUser) {
      return new Response(JSON.stringify({ error: "Moolre credentials are not configured in admin settings" }), {
        status: 500,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    // Build unique tracking reference
    const cleanUserId = user.id.replace(/-/g, "");
    const txReference = reference || `moolre_${packageId}_${cleanUserId}_${Date.now()}`;

    // Clean phone number
    let cleanPhone = payerPhone.replace(/\s+/g, "").replace(/-/g, "");
    if (cleanPhone.startsWith("+233")) cleanPhone = "0" + cleanPhone.slice(4);
    if (cleanPhone.startsWith("233")) cleanPhone = "0" + cleanPhone.slice(3);

    // Map network channel (MTN: 13, Telecel: 6, AT: 7)
    const channelId = networkChannel || 13;

    console.log(`Moolre collection: user=${user.id}, phone=${cleanPhone}, amount=${amount}, ref=${txReference}, otp=${otpCode ? "provided" : "none"}`);

    // ── Test Mode ──────────────────────────────────────────────────────────────
    if (testMode) {
      await supabaseAdmin.from("manual_payments").insert({
        user_id: user.id,
        package_id: packageId,
        amount: Number(amount),
        sender_name: user.user_metadata?.full_name || "Moolre Test User",
        sender_phone: cleanPhone,
        reference_code: txReference,
        transaction_id: "test_" + Date.now(),
        network: `🇬🇭 Moolre Sandbox (Channel ${channelId})`,
        proof_url: null,
        status: "pending",
      });

      return new Response(
        JSON.stringify({
          success: true,
          testMode: true,
          reference: txReference,
          message: "Test mode: USSD prompt simulated. Auto-approval can be triggered.",
        }),
        { status: 200, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    // ── Moolre API headers ─────────────────────────────────────────────────────
    const moolreHeaders: Record<string, string> = {
      "Content-Type": "application/json",
      "X-API-USER": apiUser,
      "X-API-PUBKEY": pubKey,
    };

    // ── Helper: call Moolre payment endpoint ────────────────────────────────────
    async function callMoolre(payload: Record<string, unknown>): Promise<any> {
      console.log("Calling Moolre /open/transact/payment with:", JSON.stringify(payload));
      const res = await fetch(`${MOOLRE_API_BASE}/open/transact/payment`, {
        method: "POST",
        headers: moolreHeaders,
        body: JSON.stringify(payload),
      });
      const data = await res.json();
      console.log("Moolre response:", JSON.stringify(data));
      return data;
    }

    // ── Build request body ──────────────────────────────────────────────────────
    const baseRequestBody: Record<string, unknown> = {
      type: 1,
      channel: Number(channelId),
      currency: "GHS",
      payer: cleanPhone,
      amount: String(amount),
      externalref: txReference,
      accountnumber: accountNumber,
      reference: `A1-TipsDeck VIP (${packageId})`,
    };

    // If OTP was provided, include it
    const requestBody = { ...baseRequestBody };
    if (otpCode) {
      requestBody.otpcode = String(otpCode).trim();
    }

    // ── Call Moolre ─────────────────────────────────────────────────────────────
    let moolreData = await callMoolre(requestBody);

    // ── OTP Required (TP14) ───────────────────────────────────────────────────
    if (
      moolreData.code === OTP_REQUIRED_CODE ||
      moolreData.code === 14 ||
      moolreData.code === "14"
    ) {
      return new Response(
        JSON.stringify({
          otpRequired: true,
          reference: txReference,
          message: moolreData.message || "A verification code has been sent via SMS. Please enter it below to authorize the payment prompt.",
        }),
        { status: 200, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    // ── OTP Verified (TP17) -> Dispatch actual USSD PIN prompt (TR099) ────────
    // Moolre's TP17 ONLY verifies the phone OTP — it does NOT push the MoMo PIN
    // prompt yet. A follow-up call WITHOUT otpcode is required to trigger TR099.
    let finalTxRef = txReference;
    if (moolreData?.code === OTP_VERIFIED_CODE || moolreData?.code === "TP17") {
      console.log("OTP verified (TP17) — triggering USSD PIN prompt...");
      moolreData = await callMoolre({
        ...baseRequestBody,
        externalref: finalTxRef,
      });

      // If Moolre rejects the reused externalref with TP13, retry once with a fresh unique ref
      const isDuplicateRef =
        moolreData?.code === "TP13" ||
        (typeof moolreData?.message === "string" &&
          moolreData.message.toLowerCase().includes("must be unique"));

      if (isDuplicateRef) {
        finalTxRef = `moolre_${packageId}_${cleanUserId}_${Date.now()}`;
        console.log(`TP13 after TP17 — retrying USSD prompt with fresh ref=${finalTxRef}`);
        moolreData = await callMoolre({
          ...baseRequestBody,
          externalref: finalTxRef,
        });
      }
    }

    // ── Moolre success check ───────────────────────────────────────────────────
    // TR099 / TR00 / status === 1 = USSD PIN prompt dispatched to payer's phone
    const moolreOk =
      moolreData?.status === 1 ||
      moolreData?.status === "1" ||
      moolreData?.code === "TR099" ||
      moolreData?.code === "TR00";

    if (!moolreOk) {
      console.error("Moolre API error response:", JSON.stringify(moolreData));
      const errMsg = moolreData?.message
        ? `Moolre [${moolreData.code || 'ERR'}]: ${moolreData.message}`
        : "Could not trigger USSD prompt. Please check your phone number and try again.";
      return new Response(
        JSON.stringify({
          error: errMsg,
          details: moolreData,
        }),
        { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    // ── Record pending payment ─────────────────────────────────────────────────
    const { data: existingPayment } = await supabaseAdmin
      .from("manual_payments")
      .select("id")
      .eq("reference_code", finalTxRef)
      .maybeSingle();

    if (!existingPayment) {
      await supabaseAdmin.from("manual_payments").insert({
        user_id: user.id,
        package_id: packageId,
        amount: Number(amount),
        sender_name: user.user_metadata?.full_name || "MoMo Customer",
        sender_phone: cleanPhone,
        reference_code: finalTxRef,
        transaction_id: typeof moolreData?.data === "string" ? moolreData.data : (moolreData?.data?.transaction_id || null),
        network: `🇬🇭 Moolre MoMo (${channelId === 13 ? "MTN" : channelId === 6 ? "Telecel" : "AT"})`,
        proof_url: null,
        status: "pending",
      });
    }

    return new Response(
      JSON.stringify({
        success: true,
        reference: finalTxRef,
        moolreData,
        message: "USSD payment prompt sent to your phone! Please enter your MoMo PIN to authorize.",
      }),
      { status: 200, headers: { ...corsHeaders, "Content-Type": "application/json" } }
    );

  } catch (err: any) {
    console.error("moolre-payment error:", err);
    return new Response(JSON.stringify({ error: err.message }), {
      status: 500,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  }
});
