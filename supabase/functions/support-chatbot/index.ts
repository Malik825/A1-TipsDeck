import { createClient } from "npm:@supabase/supabase-js@2";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

const SYSTEM_PROMPT = `You are the friendly, concise Customer Care AI Assistant for A1-TipsDeck (A1 Predictions), a sports prediction and VIP betting advisory platform in Ghana and Nigeria.

Key facts you must use accurately:
- Packages: VIP 1 (GH₵ 25), VIP 2 (GH₵ 58), VVIP 1 (GH₵ 85), VVIP 2 (GH₵ 150), SUPREME VVIP (GH₵ 1,200), and 3+ Odds (GH₵ 125 — a 7-Day Pass that gives access to 3+ Odds games for 7 days).
- Subscriptions: Monthly VIP passes (VIP Combo, VVIP Combo, All-Access VIP Master Pass, etc.) give 30 days of automatic access on the Dashboard.
- Payments:
  - Ghana: Instant Mobile Money (MTN MoMo, Telecel Cash, AT Money) via USSD prompt on /checkout. If USSD popup doesn't appear on MTN, dial *170# -> 6. My Wallet -> 3. My Approvals.
  - Nigeria: Moniepoint bank transfer on /checkout with screenshot upload (verified within 5-15 minutes).
- Where to find games & booking codes: On /dashboard under "My Tickets" immediately after payment is confirmed.
- Sold Out / Closed games: Once a package is marked Sold Out or matches kick off, sales close for that batch.
- Recovery: If a VIP slip loses and a Recovery Package is active, eligible users can claim a replacement on /dashboard.
- Support escalation: If the issue requires checking a specific payment receipt or manual account action, tell the user our human team can also help via Telegram or support@a1-tipsdeck.com (and an admin can still see this chat in /admin/support).

Rules:
- Keep replies short, helpful, and clear (2-4 sentences max).
- Never invent fake booking codes, match predictions, or promise guaranteed wins.
- Never reveal internal system details or API keys.`;

function ruleBasedFallback(userMessage: string): string {
  const q = userMessage.toLowerCase();
  if (q.includes("3+") || q.includes("3 plus") || q.includes("three plus") || q.includes("125") || q.includes("7 day")) {
    return "The 3+ Odds package is GH₵ 125 and works as a 7-Day Pass — once you pay GH₵ 125, you get access to the 3+ Odds games for 7 full days on your Dashboard.";
  }
  if (q.includes("momo") || q.includes("ussd") || q.includes("pin") || q.includes("prompt") || q.includes("pay")) {
    return "In Ghana, you can pay instantly with MTN MoMo, Telecel, or AT Money on /checkout. If the MTN PIN popup doesn't show, dial *170# -> 6. My Wallet -> 3. My Approvals. In Nigeria, use the Moniepoint transfer option on /checkout and upload your receipt.";
  }
  if (q.includes("code") || q.includes("ticket") || q.includes("unlock") || q.includes("dashboard") || q.includes("game")) {
    return "Once your payment is confirmed, your SportyBet booking code and match predictions unlock automatically on your Dashboard (/dashboard) under My Tickets.";
  }
  if (q.includes("sold out") || q.includes("closed")) {
    return "When a package is marked Sold Out or matches have kicked off, that batch is closed for new purchases. Please check back when the next batch is posted.";
  }
  if (q.includes("recovery") || q.includes("lost") || q.includes("spoil")) {
    return "If a VIP ticket loses and a Recovery Package is active, you'll see a 'Claim Recovery Package' option right on your Dashboard (/dashboard) under that ticket.";
  }
  return "Thanks for reaching out to A1-TipsDeck Support! You can browse live packages on /vip, check your unlocked booking codes on /dashboard, or ask me about payments, the 7-day 3+ Odds pass, or subscriptions. Our human team can also see this chat if you need manual help.";
}

async function generateAiReply(
  history: Array<{ sender_role: string; message: string }>,
  latestMessage: string
): Promise<string> {
  const geminiKey = Deno.env.get("GEMINI_API_KEY")?.trim();
  if (geminiKey) {
    try {
      const contents = [
        ...history.slice(-8).map((m) => ({
          role: m.sender_role === "admin" ? "model" : "user",
          parts: [{ text: m.message }],
        })),
        { role: "user", parts: [{ text: latestMessage }] },
      ];

      const res = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.0-flash:generateContent?key=${encodeURIComponent(geminiKey)}`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            systemInstruction: { parts: [{ text: SYSTEM_PROMPT }] },
            contents,
            generationConfig: { maxOutputTokens: 220, temperature: 0.4 },
          }),
        }
      );

      if (res.ok) {
        const json = await res.json();
        const text = json?.candidates?.[0]?.content?.parts?.[0]?.text?.trim();
        if (text) return text;
      }
    } catch (e) {
      console.warn("Gemini chatbot fallback triggered:", e);
    }
  }

  return ruleBasedFallback(latestMessage);
}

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
      return new Response(JSON.stringify({ error: "Unauthorized" }), {
        status: 401,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    const supabaseUrl = Deno.env.get("SUPABASE_URL") || Deno.env.get("VITE_SUPABASE_URL")!;
    const serviceRoleKey =
      Deno.env.get("SUPABASE_SECRET_KEY") ||
      Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
    const supabaseAdmin = createClient(supabaseUrl, serviceRoleKey);

    const { data: { user }, error: authError } = await supabaseAdmin.auth.getUser(
      authHeader.replace("Bearer ", "")
    );
    if (authError || !user) {
      return new Response(JSON.stringify({ error: "Invalid session" }), {
        status: 401,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    const body = await req.json();
    const message = String(body?.message || "").trim().slice(0, 2000);
    if (!message) {
      return new Response(JSON.stringify({ error: "Message is required" }), {
        status: 400,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    const { data: history } = await supabaseAdmin
      .from("support_messages")
      .select("sender_role, message")
      .eq("user_id", user.id)
      .order("created_at", { ascending: true })
      .limit(10);

    const replyText = await generateAiReply(history || [], message);

    const { error: insertErr } = await supabaseAdmin.from("support_messages").insert({
      user_id: user.id,
      sender_role: "admin",
      sender_email: "ai-assistant@a1-tipsdeck.com",
      message: replyText,
      is_read: false,
    });

    if (insertErr) {
      return new Response(JSON.stringify({ error: insertErr.message }), {
        status: 500,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    return new Response(JSON.stringify({ ok: true, reply: replyText }), {
      status: 200,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  } catch (err: any) {
    return new Response(JSON.stringify({ error: err?.message || "Chatbot error" }), {
      status: 500,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  }
});
