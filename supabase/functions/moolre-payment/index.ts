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
    const serviceRoleKey =
      Deno.env.get("SUPABASE_SECRET_KEY") ||
      Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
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

    const apiUser = String(dbSettings?.moolre_api_user || Deno.env.get("MOOLRE_API_USER") || "a1tipsdeck").trim();
    const pubKey = String(dbSettings?.moolre_pub_key || Deno.env.get("MOOLRE_PUB_KEY") || "").trim();
    const secretKey = String(dbSettings?.moolre_secret_key || Deno.env.get("MOOLRE_SECRET_KEY") || "").trim();
    const accountNumber = String(dbSettings?.moolre_account_number || Deno.env.get("MOOLRE_ACCOUNT_NUMBER") || "").trim();
    const testMode = dbSettings?.moolre_test_mode !== undefined ? Boolean(dbSettings.moolre_test_mode) : false;

    // Server-side fallback prices matching checkout.tsx (only used if subscription_plans table lacks the row)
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

    const resolvePackageForCheckout = async (
      pkgId: string
    ): Promise<{ price: number | null; openForSale: boolean; reason?: string }> => {
      if (pkgId === "recovery") {
        return { price: null, openForSale: false, reason: "Recovery packages cannot be purchased." };
      }
      if (pkgId.startsWith("sub_")) {
        const { data: subPlan } = await supabaseAdmin
          .from("subscription_plans")
          .select("price, is_active")
          .eq("id", pkgId)
          .maybeSingle();
        if (subPlan) {
          if (subPlan.is_active === false) {
            return { price: Number(subPlan.price), openForSale: false, reason: "This subscription plan is currently unavailable." };
          }
          if (Number(subPlan.price) > 0) {
            return { price: Number(subPlan.price), openForSale: true };
          }
        }
        const fallbackPrice = FALLBACK_SUB_PRICES[pkgId] ?? null;
        return { price: fallbackPrice, openForSale: fallbackPrice !== null };
      }
      const { data: vipPkg } = await supabaseAdmin
        .from("vip_packages")
        .select("price, availability_status, result_status, expires_at")
        .eq("id", pkgId)
        .maybeSingle();
      if (!vipPkg) {
        return { price: null, openForSale: false, reason: "Package not found." };
      }
      if (vipPkg.availability_status !== "available") {
        const label =
          vipPkg.availability_status === "sold_out"
            ? "This package is sold out and no longer accepting payments."
            : vipPkg.availability_status === "expired"
              ? "This package has expired and is no longer accepting payments."
              : "This package is not currently available for purchase.";
        return { price: Number(vipPkg.price), openForSale: false, reason: label };
      }
      if (vipPkg.result_status && vipPkg.result_status !== "pending") {
        return { price: Number(vipPkg.price), openForSale: false, reason: "This package has already been settled." };
      }
      if (vipPkg.expires_at && new Date(vipPkg.expires_at).getTime() < Date.now()) {
        return { price: Number(vipPkg.price), openForSale: false, reason: "This package has expired." };
      }
      return { price: Number(vipPkg.price) > 0 ? Number(vipPkg.price) : null, openForSale: Number(vipPkg.price) > 0 };
    };

    const resolveExpectedPrice = async (pkgId: string): Promise<number | null> => {
      const info = await resolvePackageForCheckout(pkgId);
      return info.price;
    };

    const ADMIN_ROLES = ["admin", "superadmin", "super-admin", "super_admin"];
    const checkIsAdmin = async () => {
      const jwtRole = String(user.app_metadata?.role || "").toLowerCase().trim();
      if (ADMIN_ROLES.includes(jwtRole)) return true;
      const { data: prof } = await supabaseAdmin
        .from("profiles")
        .select("role")
        .eq("id", user.id)
        .maybeSingle();
      return ADMIN_ROLES.includes(String(prof?.role || "").toLowerCase().trim());
    };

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

      // IDOR protection: users may only check their own payment references
      const isAdminCaller = await checkIsAdmin();
      if (existing && existing.user_id !== user.id && !isAdminCaller) {
        return new Response(JSON.stringify({ error: "Forbidden" }), {
          status: 403,
          headers: { ...corsHeaders, "Content-Type": "application/json" },
        });
      }

      if (!existing && typeof reference === "string" && reference.startsWith("moolre_")) {
        const parts = reference.split("_");
        const refUserHex = parts.length >= 4 ? parts[parts.length - 2] : "";
        const callerHex = user.id.replace(/-/g, "").toLowerCase();
        if (refUserHex && refUserHex.toLowerCase() !== callerHex && !isAdminCaller) {
          return new Response(JSON.stringify({ error: "Forbidden" }), {
            status: 403,
            headers: { ...corsHeaders, "Content-Type": "application/json" },
          });
        }
      }

      if (existing?.status === "approved") {
        return new Response(JSON.stringify({ approved: true, reference }), {
          status: 200,
          headers: { ...corsHeaders, "Content-Type": "application/json" },
        });
      }

      if (!pubKey || !accountNumber) {
        return new Response(JSON.stringify({ error: "Moolre credentials are not configured" }), {
          status: 500,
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
        const parsedPkgFromRef =
          typeof reference === "string" && reference.startsWith("moolre_") && reference.split("_").length >= 4
            ? reference.split("_").slice(1, reference.split("_").length - 2).join("_")
            : "vip_1";
        const targetPackageId = existing?.package_id || parsedPkgFromRef || "vip_1";
        const moolreTxId = String(
          statusData?.data?.transactionid ||
          statusData?.data?.transaction_id ||
          statusData?.data?.transid ||
          statusData?.data?.thirdpartyref ||
          "moolre_verified"
        );
        const verifiedAmount = Number(statusData?.data?.amount || existing?.amount || 0);
        const expectedPrice = await resolveExpectedPrice(targetPackageId);
        if (expectedPrice !== null && verifiedAmount + 0.01 < expectedPrice) {
          console.error(`Underpayment detected on check_status: ref=${reference}, paid=${verifiedAmount}, expected=${expectedPrice}`);
          return new Response(JSON.stringify({ approved: false, error: "Verified amount is less than package price" }), {
            status: 400,
            headers: { ...corsHeaders, "Content-Type": "application/json" },
          });
        }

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
      let importedFromStatement = 0;
      let statementTotalGHS = 0;
      let recoveredAmount = 0;
      let failedCount = 0;
      let statementError: string | null = null;

      // ── STEP 1: Pull authoritative successful collections from Moolre Account Statement API ──
      // Endpoint: POST /open/account/status (type: 2, status: 1) requires private X-API-KEY
      if (secretKey) {
        try {
          let cursor: string | null = null;
          const allMoolreTxs: any[] = [];

          for (let page = 0; page < 15; page++) {
            const stmtBody: Record<string, unknown> = {
              type: 2,
              accountnumber: accountNumber,
              status: 1,
              limit: "100",
            };
            if (cursor) stmtBody.starting_after = cursor;

            const stmtRes = await fetch(`${MOOLRE_API_BASE}/open/account/status`, {
              method: "POST",
              headers: {
                "Content-Type": "application/json",
                "X-API-USER": apiUser,
                "X-API-KEY": secretKey,
              },
              body: JSON.stringify(stmtBody),
            });

            const stmtData = await stmtRes.json().catch(() => ({}));
            if (!stmtRes.ok || stmtData?.status === 0 || stmtData?.code === "AIN12") {
              statementError = stmtData?.message || `Moolre statement API returned ${stmtRes.status}`;
              break;
            }

            const txs = Array.isArray(stmtData?.data)
              ? stmtData.data
              : Array.isArray(stmtData?.data?.transactions)
                ? stmtData.data.transactions
                : Array.isArray(stmtData?.data?.data)
                  ? stmtData.data.data
                  : [];

            if (txs.length === 0) break;
            allMoolreTxs.push(...txs);

            const nextCursor = stmtData?.data?.next_cursor || stmtData?.next_cursor || null;
            if (!nextCursor || txs.length < 100) break;
            cursor = String(nextCursor);
          }

          // Load existing manual_payments refs & tx IDs to avoid duplicates
          const existingRefs = new Set<string>();
          const existingTxIds = new Set<string>();
          const existingByRef = new Map<string, any>();

          for (let offset = 0; offset < 5000; offset += 1000) {
            const { data: chunk } = await supabaseAdmin
              .from("manual_payments")
              .select("id, reference_code, transaction_id, status, amount")
              .range(offset, offset + 999);
            if (!chunk || chunk.length === 0) break;
            for (const row of chunk) {
              if (row.reference_code) {
                existingRefs.add(String(row.reference_code));
                existingByRef.set(String(row.reference_code), row);
              }
              if (row.transaction_id) existingTxIds.add(String(row.transaction_id));
            }
            if (chunk.length < 1000) break;
          }

          const toUuidIfHex32 = (id: string | null): string | null => {
            if (!id) return null;
            if (/^[0-9a-f]{32}$/i.test(id)) {
              return `${id.slice(0, 8)}-${id.slice(8, 12)}-${id.slice(12, 16)}-${id.slice(16, 20)}-${id.slice(20)}`;
            }
            if (/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)) return id;
            return null;
          };

          for (const tx of allMoolreTxs) {
            // Only count successful incoming collections (txtype === 1 or positive amount, txstatus === 1)
            const txType = Number(tx.txtype ?? 1);
            const txStatus = Number(tx.txstatus ?? 1);
            const amt = Number(tx.amount || tx.value || 0);
            if (txStatus !== 1 || amt <= 0) continue;
            if (txType === 2) continue; // Skip outgoing payouts/transfers

            statementTotalGHS += amt;

            const moolreTxId = String(tx.transactionid || tx.transaction_id || tx.id || "").trim();
            const extRef = String(tx.externalref || "").trim();
            const refToUse = extRef || (moolreTxId ? `moolre_stmt_${moolreTxId}` : `moolre_stmt_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`);

            const matchedRow = extRef ? existingByRef.get(extRef) : undefined;

            if (matchedRow) {
              if (matchedRow.status !== "approved") {
                await supabaseAdmin
                  .from("manual_payments")
                  .update({
                    status: "approved",
                    transaction_id: moolreTxId || matchedRow.transaction_id || "moolre_verified",
                    amount: amt,
                    updated_at: new Date().toISOString(),
                  })
                  .eq("id", matchedRow.id);
                syncedCount += 1;
                recoveredAmount += amt;
              }
              continue;
            }

            if (existingRefs.has(refToUse) || (moolreTxId && existingTxIds.has(moolreTxId))) {
              continue;
            }

            // Parse packageId & userId from moolre_{pkgId}_{userId32}_{ts} if present
            let parsedPkg = "vip_1";
            let parsedUserId: string | null = null;
            if (extRef.startsWith("moolre_")) {
              const parts = extRef.split("_");
              if (parts.length >= 4) {
                parsedUserId = toUuidIfHex32(parts[parts.length - 2]);
                parsedPkg = parts.slice(1, parts.length - 2).join("_") || "vip_1";
              }
            }

            // Parse original Moolre timestamp so it falls into the right billing cycle & month
            let createdIso = new Date().toISOString();
            const rawTs = tx.created_at || tx.ts;
            if (rawTs) {
              const d = new Date(String(rawTs).includes("T") ? String(rawTs) : String(rawTs).replace(" ", "T") + "Z");
              if (!isNaN(d.getTime())) createdIso = d.toISOString();
            }

            const { error: insErr } = await supabaseAdmin.from("manual_payments").insert({
              user_id: parsedUserId || user.id,
              package_id: parsedPkg,
              amount: amt,
              sender_name: String(tx.payername || "Moolre MoMo").trim(),
              sender_phone: String(tx.payer || "N/A").trim(),
              reference_code: refToUse,
              transaction_id: moolreTxId || "moolre_verified",
              network: `🇬🇭 Moolre MoMo (${tx.payernetwork || "Synced"})`,
              proof_url: null,
              status: "approved",
              created_at: createdIso,
              updated_at: new Date().toISOString(),
            });

            if (!insErr) {
              existingRefs.add(refToUse);
              if (moolreTxId) existingTxIds.add(moolreTxId);
              importedFromStatement += 1;
              recoveredAmount += amt;
            } else {
              console.warn("Failed to import Moolre statement tx:", refToUse, insErr.message);
            }
          }
        } catch (stmtErr: any) {
          statementError = stmtErr?.message || "Could not fetch Moolre statement";
        }
      } else {
        statementError = "Moolre Private API Key (moolre_secret_key) not set in Admin Settings — only pending rows were checked.";
      }

      // ── STEP 2: Reconcile any remaining pending rows via /open/transact/status ──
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
          importedFromStatement,
          statementTotalGHS,
          recoveredAmount,
          failedCount,
          statementError,
        }),
        { status: 200, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    // ── ACTION: Trigger Payment Prompt ──────────────────────────────────────────
    const {
      packageId,
      payerPhone,
      networkChannel,
      otpCode,
      reference,
    } = body;

    if (!packageId || !payerPhone) {
      return new Response(JSON.stringify({ error: "Missing required fields (packageId, payerPhone)" }), {
        status: 400,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    if (!pubKey || !apiUser || !accountNumber) {
      return new Response(JSON.stringify({ error: "Moolre credentials are not configured in admin settings" }), {
        status: 500,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    // Authoritative server-side price & availability lookup (NEVER trust client-supplied amount or open tabs!)
    const checkoutPkg = await resolvePackageForCheckout(String(packageId));
    if (!checkoutPkg.openForSale) {
      return new Response(
        JSON.stringify({ error: checkoutPkg.reason || "This package is no longer available for purchase." }),
        {
          status: 400,
          headers: { ...corsHeaders, "Content-Type": "application/json" },
        }
      );
    }
    const serverAmount = checkoutPkg.price;
    if (serverAmount === null || serverAmount <= 0) {
      return new Response(JSON.stringify({ error: "Invalid package or price not available for checkout" }), {
        status: 400,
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

    console.log(`Moolre collection: user=${user.id}, phone=${cleanPhone}, amount=${serverAmount}, ref=${txReference}, otp=${otpCode ? "provided" : "none"}`);

    // ── Test Mode ──────────────────────────────────────────────────────────────
    if (testMode) {
      await supabaseAdmin.from("manual_payments").insert({
        user_id: user.id,
        package_id: packageId,
        amount: serverAmount,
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
      amount: String(serverAmount),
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
    const moolreCode = String(moolreData?.code || "").trim().toUpperCase();
    if (moolreCode === OTP_REQUIRED_CODE || moolreCode === "14") {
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
    if (moolreCode === OTP_VERIFIED_CODE) {
      console.log("OTP verified (TP17) — triggering USSD PIN prompt...");
      moolreData = await callMoolre({
        ...baseRequestBody,
        externalref: finalTxRef,
      });

      // If Moolre rejects the reused externalref with TP13, retry once with a fresh unique ref
      const retryCode = String(moolreData?.code || "").trim().toUpperCase();
      const isDuplicateRef =
        retryCode === "TP13" ||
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
    // Only treat TR099 / TR00 (or status=1 with a non-TP code) as a dispatched USSD PIN prompt
    const finalCode = String(moolreData?.code || "").trim().toUpperCase();
    const moolreOk =
      finalCode === "TR099" ||
      finalCode === "TR00" ||
      ((moolreData?.status === 1 || moolreData?.status === "1") && !finalCode.startsWith("TP"));

    if (!moolreOk) {
      console.error("Moolre API error response:", JSON.stringify(moolreData));
      const errMsg = moolreData?.message
        ? `Moolre [${finalCode || "ERR"}]: ${moolreData.message}`
        : "Could not trigger USSD prompt. Please check your phone number and try again.";
      return new Response(
        JSON.stringify({
          error: errMsg,
          code: finalCode || null,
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
        amount: serverAmount,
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
