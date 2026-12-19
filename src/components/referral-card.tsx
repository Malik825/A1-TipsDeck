import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Copy, Check, Share2, Users } from "lucide-react";
import { supabase } from "@/lib/supabase";
import { toast } from "sonner";

export function getUserReferralCode(userId: string): string {
  return `A1-${userId.replace(/-/g, "").slice(0, 6).toUpperCase()}`;
}

export function ReferralCard({ userId }: { userId: string }) {
  const [copied, setCopied] = useState(false);
  const code = getUserReferralCode(userId);
  const origin =
    typeof window !== "undefined" ? window.location.origin : "https://www.a1-tipsdeck.com";
  const shareUrl = `${origin}/register?ref=${code}`;

  const { data: referrals = [] } = useQuery({
    queryKey: ["user_referrals", code],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("referrals")
        .select("id, status, created_at")
        .eq("referral_code", code);
      if (error) return [];
      return data || [];
    },
    enabled: Boolean(userId),
  });

  const totalSignedUp = referrals.length;
  const convertedCount = referrals.filter(
    (r: any) => r.status === "converted" || r.status === "rewarded"
  ).length;
  const progressPct = Math.min(100, Math.round((convertedCount / 3) * 100));

  const copyLink = () => {
    navigator.clipboard.writeText(shareUrl);
    setCopied(true);
    toast.success("Referral link copied");
    setTimeout(() => setCopied(false), 2000);
  };

  const shareWhatsApp = () => {
    const text = encodeURIComponent(
      `Join me on A1-TIPSDECK for daily football predictions and SportyBet booking codes: ${shareUrl}`
    );
    window.open(`https://wa.me/?text=${text}`, "_blank", "noopener,noreferrer");
  };

  return (
    <div className="rounded-xl border border-border bg-card p-5 space-y-4 shadow-xs">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h3 className="text-sm font-semibold text-foreground m-0">
            Invite friends, earn free VIP
          </h3>
          <p className="text-xs text-muted-foreground mt-1 m-0">
            Invite 3 paying friends to unlock a free VIP 1 pass.
          </p>
        </div>
        <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-section text-xs font-semibold text-foreground tabular-nums">
          <Users size={13} />
          {convertedCount}/3 paid ({totalSignedUp} joined)
        </span>
      </div>

      {/* Progress bar */}
      <div className="h-1.5 w-full rounded-full bg-section overflow-hidden">
        <div
          style={{ width: `${progressPct}%` }}
          className="h-full rounded-full bg-emerald-600 dark:bg-emerald-500"
        />
      </div>

      {/* Share Link + Actions */}
      <div className="flex flex-wrap items-center gap-2">
        <code className="flex-1 min-w-[200px] px-3 py-2 rounded-lg border border-border bg-section/60 text-xs font-mono text-foreground truncate">
          {shareUrl}
        </code>
        <button
          type="button"
          onClick={copyLink}
          className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-border bg-card hover:bg-section text-xs font-semibold text-foreground cursor-pointer transition-colors duration-150"
        >
          {copied ? <Check size={13} className="text-emerald-600" /> : <Copy size={13} />}
          <span>{copied ? "Copied" : "Copy link"}</span>
        </button>
        <button
          type="button"
          onClick={shareWhatsApp}
          className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-semibold cursor-pointer border-none transition-colors duration-150"
        >
          <Share2 size={13} />
          <span>Share</span>
        </button>
      </div>
    </div>
  );
}
