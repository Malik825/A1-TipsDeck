import { serve } from "https://deno.land/std@0.168.0/http/server.ts";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function stripHeaderBreaks(value: string): string {
  return value.replace(/[\r\n]+/g, " ").trim();
}

serve(async (req) => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }

  if (req.method !== "POST") {
    return new Response("Method not allowed", { status: 405, headers: corsHeaders });
  }

  try {
    const raw = await req.json();
    const rawName = stripHeaderBreaks(String(raw.name || "")).slice(0, 120);
    const rawEmail = stripHeaderBreaks(String(raw.email || "")).slice(0, 200);
    const rawSubject = stripHeaderBreaks(String(raw.subject || "General Inquiry")).slice(0, 160);
    const rawMessage = String(raw.message || "").trim().slice(0, 5000);

    if (!rawName || !rawEmail || !rawMessage) {
      return new Response(
        JSON.stringify({ error: "Name, email, and message are required." }),
        { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(rawEmail)) {
      return new Response(
        JSON.stringify({ error: "Please provide a valid email address." }),
        { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    const name = escapeHtml(rawName);
    const email = escapeHtml(rawEmail);
    const subject = escapeHtml(rawSubject);
    const message = escapeHtml(rawMessage);

    const resendApiKey = Deno.env.get("RESEND_API_KEY");
    const recipient = Deno.env.get("CONTACT_NOTIFICATION_EMAIL") || "aone1group00@gmail.com";
    const fromEmail = Deno.env.get("RESEND_FROM_EMAIL") || "A1-TipsDeck <onboarding@resend.dev>";

    if (!resendApiKey) {
      console.warn("RESEND_API_KEY is not configured in Supabase secrets.");
      return new Response(
        JSON.stringify({
          success: true,
          simulated: true,
          message: "RESEND_API_KEY not configured. Message simulated.",
        }),
        { headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    const htmlContent = `
      <div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; max-width: 600px; margin: 0 auto; padding: 24px; border: 1px solid #e2e8f0; border-radius: 12px; background: #ffffff;">
        <div style="border-bottom: 2px solid #22c55e; padding-bottom: 16px; margin-bottom: 20px;">
          <h2 style="color: #0f172a; margin: 0; font-size: 20px;">A1-TIPSDECK</h2>
          <p style="color: #64748b; font-size: 13px; margin: 4px 0 0;">New inquiry received from website contact form</p>
        </div>

        <div style="background: #f8fafc; border-radius: 8px; padding: 16px; margin-bottom: 20px;">
          <p style="margin: 0 0 8px; font-size: 14px; color: #334155;"><strong>Sender:</strong> ${name}</p>
          <p style="margin: 0 0 8px; font-size: 14px; color: #334155;"><strong>Email:</strong> <a href="mailto:${email}" style="color: #16a34a; text-decoration: underline;">${email}</a></p>
          <p style="margin: 0; font-size: 14px; color: #334155;"><strong>Subject:</strong> ${subject}</p>
        </div>

        <div style="margin-bottom: 24px;">
          <p style="font-size: 14px; font-weight: bold; color: #0f172a; margin-bottom: 8px;">Message:</p>
          <div style="background: #ffffff; border: 1px solid #e2e8f0; border-radius: 8px; padding: 16px; font-size: 14px; line-height: 1.6; color: #1e293b; white-space: pre-wrap;">
${message}
          </div>
        </div>

        <div style="border-top: 1px solid #e2e8f0; padding-top: 16px; font-size: 12px; color: #94a3b8; text-align: center;">
          Sent to <strong>${escapeHtml(recipient)}</strong> via A1-TipsDeck Contact Form &bull; Reply directly to this email to respond to ${name}.
        </div>
      </div>
    `;

    const res = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: {
        "Authorization": `Bearer ${resendApiKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        from: fromEmail,
        to: [recipient],
        reply_to: rawEmail,
        subject: `[Contact Inquiry] ${rawSubject} — ${rawName}`,
        html: htmlContent,
      }),
    });

    const data = await res.json();
    return new Response(JSON.stringify(data), {
      status: res.status,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  } catch (err: any) {
    return new Response(JSON.stringify({ error: err.message }), {
      status: 500,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  }
});
