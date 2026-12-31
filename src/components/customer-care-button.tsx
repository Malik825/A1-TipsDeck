import { useEffect, useRef, useState } from "react";
import { Link, useRouterState } from "@tanstack/react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { MessageCircle, Send, Mail, X, Headphones, ArrowLeft, Loader2 } from "lucide-react";
import { toast } from "sonner";
import { supabase } from "@/lib/supabase";
import { useAuth } from "@/lib/auth-context";

interface SupportMessage {
  id: string;
  user_id: string;
  sender_role: "user" | "admin";
  sender_email: string | null;
  message: string;
  is_read: boolean;
  created_at: string;
}

export function CustomerCareButton() {
  const [open, setOpen] = useState(false);
  const [view, setView] = useState<"menu" | "chat">("menu");
  const [draft, setDraft] = useState("");
  const { user } = useAuth();
  const queryClient = useQueryClient();
  const scrollRef = useRef<HTMLDivElement>(null);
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

  const { data: messages = [] } = useQuery<SupportMessage[]>({
    queryKey: ["user_support_messages", user?.id],
    queryFn: async () => {
      if (!user) return [];
      const { data, error } = await supabase
        .from("support_messages")
        .select("id, user_id, sender_role, sender_email, message, is_read, created_at")
        .eq("user_id", user.id)
        .order("created_at", { ascending: true })
        .limit(50);
      if (error) return [];
      return (data as SupportMessage[]) || [];
    },
    enabled: !!user,
    refetchInterval: open && view === "chat" ? 10000 : 30000,
  });

  const unreadReplies = messages.filter((m) => m.sender_role === "admin" && !m.is_read).length;

  // Mark admin replies as read when chat is open
  useEffect(() => {
    if (!open || view !== "chat" || !user || unreadReplies === 0) return;
    supabase
      .from("support_messages")
      .update({ is_read: true })
      .eq("user_id", user.id)
      .eq("sender_role", "admin")
      .eq("is_read", false)
      .then(() => {
        queryClient.invalidateQueries({ queryKey: ["user_support_messages", user.id] });
      });
  }, [open, view, user, unreadReplies, queryClient]);

  useEffect(() => {
    if (open && view === "chat" && scrollRef.current) {
      scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
    }
  }, [open, view, messages.length]);

  const sendMutation = useMutation({
    mutationFn: async (text: string) => {
      if (!user) throw new Error("Please sign in to send an in-app message.");
      const clean = text.trim();
      if (!clean) throw new Error("Please enter a message.");
      const { error } = await supabase.from("support_messages").insert({
        user_id: user.id,
        sender_role: "user",
        sender_email: user.email || null,
        message: clean,
        is_read: false,
      });
      if (error) throw error;

      // Trigger AI chatbot auto-reply in the background
      try {
        const { data: { session } } = await supabase.auth.getSession();
        if (session?.access_token) {
          await fetch(`${import.meta.env.VITE_SUPABASE_URL}/functions/v1/support-chatbot`, {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              "Authorization": `Bearer ${session.access_token}`,
              "apikey": import.meta.env.VITE_SUPABASE_ANON_KEY,
            },
            body: JSON.stringify({ message: clean }),
          });
        }
      } catch (botErr) {
        console.warn("Support chatbot unavailable:", botErr);
      }
    },
    onSuccess: () => {
      setDraft("");
      queryClient.invalidateQueries({ queryKey: ["user_support_messages", user?.id] });
    },
    onError: (err: any) => {
      toast.error(err?.message || "Could not send message.");
    },
  });

  const rawWhatsapp = String(settings?.whatsapp_number || "").replace(/\D/g, "");
  const whatsappUrl = rawWhatsapp
    ? `https://wa.me/${rawWhatsapp.startsWith("0") ? "233" + rawWhatsapp.slice(1) : rawWhatsapp}?text=${encodeURIComponent("Hello A1-TipsDeck Support, I need assistance.")}`
    : null;
  const telegramUrl = settings?.telegram_link || "https://t.me/+S6zQhRKDOV02YjJk";
  const supportEmail = settings?.support_email || "aone1group00@gmail.com";
  const isMobileDevice =
    typeof navigator !== "undefined" && /Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent);
  const emailHref = isMobileDevice
    ? `mailto:${supportEmail}?subject=${encodeURIComponent("A1-TipsDeck Support")}`
    : `https://mail.google.com/mail/?view=cm&fs=1&to=${encodeURIComponent(supportEmail)}&su=${encodeURIComponent("A1-TipsDeck Support")}`;

  return (
    <div className="fixed bottom-20 lg:bottom-5 right-4 lg:right-5 z-50 flex flex-col items-end gap-2.5">
      {open && (
        <div className="w-80 rounded-2xl border border-slate-200 dark:border-white/10 bg-white dark:bg-slate-900 shadow-2xl p-4 animate-in fade-in slide-in-from-bottom-2 duration-150">
          <div className="flex items-center justify-between pb-3 border-b border-slate-100 dark:border-white/10">
            <div className="flex items-center gap-2">
              {view === "chat" ? (
                <button
                  type="button"
                  onClick={() => setView("menu")}
                  aria-label="Back to support options"
                  className="w-8 h-8 rounded-lg bg-slate-100 dark:bg-white/10 text-slate-700 dark:text-slate-200 flex items-center justify-center cursor-pointer border-none"
                >
                  <ArrowLeft className="w-4 h-4" />
                </button>
              ) : (
                <div className="w-8 h-8 rounded-lg bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 flex items-center justify-center">
                  <Headphones className="w-4 h-4" />
                </div>
              )}
              <div>
                <p className="text-xs font-bold text-slate-900 dark:text-white m-0">
                  {view === "chat" ? "Live Support Chat" : "Customer Care"}
                </p>
                <p className="text-[11px] text-slate-500 dark:text-slate-400 m-0">
                  {view === "chat" ? "Replies appear here" : "We reply fast"}
                </p>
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

          {view === "chat" ? (
            <div className="mt-3 flex flex-col gap-3">
              <div
                ref={scrollRef}
                className="h-56 overflow-y-auto space-y-2 pr-1"
              >
                {messages.length === 0 ? (
                  <p className="text-xs text-slate-500 dark:text-slate-400 text-center py-10 m-0">
                    Send us a message below and our team will reply right here.
                  </p>
                ) : (
                  messages.map((m) => (
                    <div
                      key={m.id}
                      className={`flex flex-col ${m.sender_role === "user" ? "items-end" : "items-start"}`}
                    >
                      <div
                        className={`max-w-[85%] rounded-xl px-3 py-2 text-xs leading-relaxed ${
                          m.sender_role === "user"
                            ? "bg-emerald-600 text-white"
                            : "bg-slate-100 dark:bg-white/10 text-slate-800 dark:text-slate-100"
                        }`}
                      >
                        {m.message}
                      </div>
                      <span className="text-[10px] text-slate-400 mt-0.5 px-1">
                        {m.sender_role === "admin" ? "Support" : "You"} ·{" "}
                        {new Date(m.created_at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}
                      </span>
                    </div>
                  ))
                )}
              </div>

              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  if (!sendMutation.isPending && draft.trim()) {
                    sendMutation.mutate(draft);
                  }
                }}
                className="flex items-center gap-2"
              >
                <input
                  type="text"
                  value={draft}
                  onChange={(e) => setDraft(e.target.value)}
                  placeholder="Type your message..."
                  maxLength={2000}
                  className="flex-1 px-3 py-2 rounded-xl border border-slate-200 dark:border-white/10 bg-slate-50 dark:bg-white/5 text-xs text-slate-900 dark:text-white outline-none focus:ring-2 focus:ring-emerald-500/40"
                />
                <button
                  type="submit"
                  disabled={sendMutation.isPending || !draft.trim()}
                  className="px-3 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white text-xs font-semibold cursor-pointer border-none flex items-center justify-center"
                >
                  {sendMutation.isPending ? <Loader2 className="w-4 h-4 animate-spin" /> : <Send className="w-4 h-4" />}
                </button>
              </form>
            </div>
          ) : (
            <div className="mt-3 space-y-2">
              {user ? (
                <button
                  type="button"
                  onClick={() => setView("chat")}
                  className="w-full flex items-center justify-between gap-3 p-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold transition-colors cursor-pointer border-none text-left"
                >
                  <span className="flex items-center gap-2.5">
                    <MessageCircle className="w-4 h-4 shrink-0" />
                    <span>Message Support In-App</span>
                  </span>
                  {unreadReplies > 0 && (
                    <span className="px-1.5 py-0.5 rounded-full bg-white text-emerald-700 text-[10px] font-bold">
                      {unreadReplies}
                    </span>
                  )}
                </button>
              ) : (
                <Link
                  to="/login"
                  onClick={() => setOpen(false)}
                  className="flex items-center gap-3 p-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold transition-colors no-underline"
                >
                  <MessageCircle className="w-4 h-4 shrink-0" />
                  <span>Sign in to Chat In-App</span>
                </Link>
              )}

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
                href={emailHref}
                target={isMobileDevice ? undefined : "_blank"}
                rel={isMobileDevice ? undefined : "noopener noreferrer"}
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
          )}
        </div>
      )}

      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className="relative inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold shadow-lg shadow-emerald-600/25 transition-all cursor-pointer border-none"
      >
        <MessageCircle className="w-4 h-4" />
        <span>Customer Care</span>
        {unreadReplies > 0 && (
          <span className="px-1.5 py-0.5 rounded-full bg-red-500 text-white text-[10px] font-bold leading-none">
            {unreadReplies}
          </span>
        )}
      </button>
    </div>
  );
}
