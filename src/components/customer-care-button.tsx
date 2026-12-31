import { useState } from "react";
import { Link, useRouterState } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { MessageCircle, Send, Mail, X, Headphones } from "lucide-react";
import { supabase } from "@/lib/supabase";

export function CustomerCareButton() {
  const [open, setOpen] = useState(false);
  const pathname = useRouterState({ select: (s) => s.location.pathname });

  // Hide on admin/super-admin routes so it never overlaps admin tables or action buttons
  if (pathname.startsWith("/admin") || pathname.startsWith("/super-admin")) {
    return null;
  }

  const { data: settings } = useQuery({
    queryKey: ["public_admin_settings_care"],
    queryFn: async () => {
      const { data } = await supabase
        .from("public_admin_settings")
        .select("whatsapp_number, telegram_link, support_email")
        .eq("id", 1)
        .maybeSingle();
      return data;
    },
    staleTime: 1000 * 60 * 10,
  });

  const rawWhatsapp = String(settings?.whatsapp_number || "").replace(/\D/g, "");
  const whatsappUrl = rawWhatsapp
    ? `https://wa.me/${rawWhatsapp.startsWith("0") ? "233" + rawWhatsapp.slice(1) : rawWhatsapp}?text=${encodeURIComponent("Hello A1-TipsDeck Support, I need assistance.")}`
    : null;
  const telegramUrl = settings?.telegram_link || "https://t.me/+S6zQhRKDOV02YjJk";
  const supportEmail = settings?.support_email || "emmanuelapp053@gmail.com";

  return (
    <div className="fixed bottom-20 lg:bottom-5 right-4 lg:right-5 z-50 flex flex-col items-end gap-2.5">
      {open && (
        <div className="w-72 rounded-2xl border border-slate-200 dark:border-white/10 bg-white dark:bg-slate-900 shadow-2xl p-4 animate-in fade-in slide-in-from-bottom-2 duration-150">
          <div className="flex items-center justify-between pb-3 border-b border-slate-100 dark:border-white/10">
            <div className="flex items-center gap-2">
              <div className="w-8 h-8 rounded-lg bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 flex items-center justify-center">
                <Headphones className="w-4 h-4" />
              </div>
              <div>
                <p className="text-xs font-bold text-slate-900 dark:text-white m-0">Customer Care</p>
                <p className="text-[11px] text-slate-500 dark:text-slate-400 m-0">We reply fast</p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => setOpen(false)}
              aria-label="Close customer care"
              className="w-7 h-7 rounded-lg flex items-center justify-center text-slate-400 hover:text-slate-700 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-white/10 transition-colors cursor-pointer bg-transparent border-none"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          <div className="mt-3 space-y-2">
            {whatsappUrl && (
              <a
                href={whatsappUrl}
                target="_blank"
                rel="noopener noreferrer"
                onClick={() => setOpen(false)}
                className="flex items-center gap-3 p-2.5 rounded-xl bg-emerald-50 dark:bg-emerald-500/10 hover:bg-emerald-100 dark:hover:bg-emerald-500/20 text-emerald-800 dark:text-emerald-300 text-xs font-semibold transition-colors no-underline"
              >
                <MessageCircle className="w-4 h-4 shrink-0" />
                <span>Chat on WhatsApp</span>
              </a>
            )}

            <a
              href={telegramUrl}
              target="_blank"
              rel="noopener noreferrer"
              onClick={() => setOpen(false)}
              className="flex items-center gap-3 p-2.5 rounded-xl bg-sky-50 dark:bg-sky-500/10 hover:bg-sky-100 dark:hover:bg-sky-500/20 text-sky-800 dark:text-sky-300 text-xs font-semibold transition-colors no-underline"
            >
              <Send className="w-4 h-4 shrink-0" />
              <span>Join Telegram Support</span>
            </a>

            <a
              href={`https://mail.google.com/mail/?view=cm&fs=1&to=${encodeURIComponent(supportEmail)}&su=${encodeURIComponent("A1-TipsDeck Support")}`}
              target="_blank"
              rel="noopener noreferrer"
              className="flex items-center gap-3 p-2.5 rounded-xl bg-slate-50 dark:bg-white/5 hover:bg-slate-100 dark:hover:bg-white/10 text-slate-700 dark:text-slate-200 text-xs font-semibold transition-colors no-underline"
            >
              <Mail className="w-4 h-4 shrink-0" />
              <span>support@a1-tipsdeck.com</span>
            </a>

            <Link
              to="/contact"
              onClick={() => setOpen(false)}
              className="block text-center py-2 rounded-xl border border-slate-200 dark:border-white/10 text-xs font-semibold text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-white/5 transition-colors no-underline"
            >
              Open Contact Page
            </Link>
          </div>
        </div>
      )}

      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold shadow-lg shadow-emerald-600/25 transition-all cursor-pointer border-none"
      >
        <MessageCircle className="w-4 h-4" />
        <span>Customer Care</span>
      </button>
    </div>
  );
}
