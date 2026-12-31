import { useEffect, useMemo, useRef, useState } from "react";
import { createFileRoute } from "@tanstack/react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Headphones, Send, Loader2, Search, CheckCheck } from "lucide-react";
import { toast } from "sonner";
import { supabase } from "@/lib/supabase";
import { useAuth } from "@/lib/auth-context";

export const Route = createFileRoute("/admin/support")({
  component: AdminSupportPage,
});

interface SupportMessage {
  id: string;
  user_id: string;
  sender_role: "user" | "admin";
  sender_email: string | null;
  message: string;
  is_read: boolean;
  created_at: string;
}

function AdminSupportPage() {
  const { user: adminUser } = useAuth();
  const queryClient = useQueryClient();
  const [selectedUserId, setSelectedUserId] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  const [reply, setReply] = useState("");
  const scrollRef = useRef<HTMLDivElement>(null);

  const { data: allMessages = [], isLoading } = useQuery<SupportMessage[]>({
    queryKey: ["admin_support_messages"],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("support_messages")
        .select("id, user_id, sender_role, sender_email, message, is_read, created_at")
        .order("created_at", { ascending: true })
        .limit(1000);
      if (error) throw error;
      return (data as SupportMessage[]) || [];
    },
    refetchInterval: 10000,
  });

  const threads = useMemo(() => {
    const map = new Map<
      string,
      {
        userId: string;
        email: string;
        messages: SupportMessage[];
        unreadCount: number;
        lastMessage: SupportMessage;
      }
    >();

    for (const m of allMessages) {
      const existing = map.get(m.user_id);
      if (!existing) {
        map.set(m.user_id, {
          userId: m.user_id,
          email: m.sender_role === "user" && m.sender_email ? m.sender_email : m.user_id.slice(0, 8),
          messages: [m],
          unreadCount: m.sender_role === "user" && !m.is_read ? 1 : 0,
          lastMessage: m,
        });
      } else {
        existing.messages.push(m);
        if (m.sender_role === "user" && m.sender_email) {
          existing.email = m.sender_email;
        }
        if (m.sender_role === "user" && !m.is_read) {
          existing.unreadCount += 1;
        }
        existing.lastMessage = m;
      }
    }

    const q = search.trim().toLowerCase();
    return Array.from(map.values())
      .filter((t) => !q || t.email.toLowerCase().includes(q) || t.lastMessage.message.toLowerCase().includes(q))
      .sort(
        (a, b) =>
          new Date(b.lastMessage.created_at).getTime() -
          new Date(a.lastMessage.created_at).getTime()
      );
  }, [allMessages, search]);

  useEffect(() => {
    if (!selectedUserId && threads.length > 0) {
      setSelectedUserId(threads[0].userId);
    }
  }, [threads, selectedUserId]);

  const activeThread = threads.find((t) => t.userId === selectedUserId) || null;

  // Mark user messages as read when admin opens the thread
  useEffect(() => {
    if (!activeThread || activeThread.unreadCount === 0) return;
    supabase
      .from("support_messages")
      .update({ is_read: true })
      .eq("user_id", activeThread.userId)
      .eq("sender_role", "user")
      .eq("is_read", false)
      .then(() => {
        queryClient.invalidateQueries({ queryKey: ["admin_support_messages"] });
      });
  }, [activeThread, queryClient]);

  useEffect(() => {
    if (scrollRef.current) {
      scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
    }
  }, [activeThread?.messages.length]);

  const replyMutation = useMutation({
    mutationFn: async (text: string) => {
      if (!activeThread) throw new Error("Select a conversation first.");
      const clean = text.trim();
      if (!clean) throw new Error("Please enter a reply.");

      const { error } = await supabase.from("support_messages").insert({
        user_id: activeThread.userId,
        sender_role: "admin",
        sender_email: adminUser?.email || "support@a1-tipsdeck.com",
        message: clean,
        is_read: false,
      });
      if (error) throw error;

      // Also drop an in-app notification bell alert for the user
      await supabase.from("app_notifications").insert({
        user_id: activeThread.userId,
        title: "New reply from Support",
        body: clean.slice(0, 140),
        type: "support_reply",
        is_read: false,
      });
    },
    onSuccess: () => {
      setReply("");
      toast.success("Reply sent.");
      queryClient.invalidateQueries({ queryKey: ["admin_support_messages"] });
    },
    onError: (err: any) => {
      toast.error(err?.message || "Failed to send reply.");
    },
  });

  return (
    <div className="space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-foreground m-0 flex items-center gap-2">
            <Headphones className="w-5 h-5 text-emerald-500" />
            Customer Support Inbox
          </h1>
          <p className="text-xs text-muted-foreground mt-1 m-0">
            Reply directly to in-app customer care messages.
          </p>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-[320px_1fr] gap-4 min-h-[540px]">
        {/* Threads List */}
        <div className="rounded-xl border border-border bg-card flex flex-col overflow-hidden">
          <div className="p-3 border-b border-border">
            <div className="relative">
              <Search className="w-4 h-4 text-muted-foreground absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search customer email..."
                className="w-full pl-9 pr-3 py-2 rounded-lg border border-border bg-background text-xs text-foreground outline-none focus:ring-2 focus:ring-emerald-500/30"
              />
            </div>
          </div>

          <div className="flex-1 overflow-y-auto divide-y divide-border">
            {isLoading ? (
              <div className="p-6 text-center text-xs text-muted-foreground">Loading...</div>
            ) : threads.length === 0 ? (
              <div className="p-6 text-center text-xs text-muted-foreground">No support messages yet.</div>
            ) : (
              threads.map((t) => {
                const isSelected = t.userId === activeThread?.userId;
                return (
                  <button
                    key={t.userId}
                    type="button"
                    onClick={() => setSelectedUserId(t.userId)}
                    className={`w-full text-left p-3.5 transition-colors cursor-pointer border-none ${
                      isSelected ? "bg-emerald-500/10" : "bg-transparent hover:bg-muted/40"
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-semibold text-foreground truncate">
                        {t.email}
                      </span>
                      {t.unreadCount > 0 && (
                        <span className="px-1.5 py-0.5 rounded-full bg-emerald-600 text-white text-[10px] font-bold">
                          {t.unreadCount}
                        </span>
                      )}
                    </div>
                    <p className="text-[11px] text-muted-foreground truncate mt-1 mb-0">
                      {t.lastMessage.sender_role === "admin" ? "You: " : ""}
                      {t.lastMessage.message}
                    </p>
                  </button>
                );
              })
            )}
          </div>
        </div>

        {/* Active Conversation */}
        <div className="rounded-xl border border-border bg-card flex flex-col overflow-hidden">
          {!activeThread ? (
            <div className="flex-1 flex items-center justify-center p-8 text-xs text-muted-foreground">
              Select a conversation to reply.
            </div>
          ) : (
            <>
              <div className="px-4 py-3 border-b border-border flex items-center justify-between">
                <div>
                  <div className="text-sm font-semibold text-foreground">{activeThread.email}</div>
                  <div className="text-[11px] text-muted-foreground">
                    {activeThread.messages.length} message{activeThread.messages.length === 1 ? "" : "s"}
                  </div>
                </div>
                <span className="inline-flex items-center gap-1 text-[11px] text-emerald-600 dark:text-emerald-400 font-medium">
                  <CheckCheck className="w-3.5 h-3.5" /> In-App Thread
                </span>
              </div>

              <div ref={scrollRef} className="flex-1 overflow-y-auto p-4 space-y-3 max-h-[420px]">
                {activeThread.messages.map((m) => (
                  <div
                    key={m.id}
                    className={`flex flex-col ${m.sender_role === "admin" ? "items-end" : "items-start"}`}
                  >
                    <div
                      className={`max-w-[78%] rounded-xl px-3.5 py-2.5 text-xs leading-relaxed ${
                        m.sender_role === "admin"
                          ? "bg-emerald-600 text-white"
                          : "bg-muted text-foreground"
                      }`}
                    >
                      {m.message}
                    </div>
                    <span className="text-[10px] text-muted-foreground mt-1 px-1">
                      {m.sender_role === "admin" ? "You (Support)" : activeThread.email} ·{" "}
                      {new Date(m.created_at).toLocaleString([], {
                        day: "numeric",
                        month: "short",
                        hour: "2-digit",
                        minute: "2-digit",
                      })}
                    </span>
                  </div>
                ))}
              </div>

              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  if (!replyMutation.isPending && reply.trim()) {
                    replyMutation.mutate(reply);
                  }
                }}
                className="p-3 border-t border-border flex items-center gap-2"
              >
                <input
                  type="text"
                  value={reply}
                  onChange={(e) => setReply(e.target.value)}
                  placeholder="Write your reply to the customer..."
                  maxLength={2000}
                  className="flex-1 px-3.5 py-2.5 rounded-xl border border-border bg-background text-xs text-foreground outline-none focus:ring-2 focus:ring-emerald-500/30"
                />
                <button
                  type="submit"
                  disabled={replyMutation.isPending || !reply.trim()}
                  className="px-4 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white text-xs font-semibold cursor-pointer border-none inline-flex items-center gap-1.5"
                >
                  {replyMutation.isPending ? <Loader2 className="w-4 h-4 animate-spin" /> : <Send className="w-4 h-4" />}
                  <span>Send Reply</span>
                </button>
              </form>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
