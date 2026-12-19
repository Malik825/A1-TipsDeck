import { useState } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { supabase } from "@/lib/supabase";
import { Award, Check, Loader2, History, ChevronDown, ChevronUp } from "lucide-react";
import { toast } from "sonner";
import { trackEvent } from "@/lib/posthog";

export const POINTS_PER_GHS_REDEEM = 10; // 10 pts = GH₵ 1 (10% cashback on 1 pt / GH₵ 1 earned)

export function pointsRequiredForPrice(priceGhs: number): number {
  return Math.max(10, Math.ceil(Number(priceGhs || 0) * POINTS_PER_GHS_REDEEM));
}

export interface LoyaltyLedgerRow {
  id: string;
  points: number;
  source: string;
  reference: string;
  description: string | null;
  created_at: string;
}

export function LoyaltyPointsCard({ userId }: { userId: string }) {
  const queryClient = useQueryClient();
  const [showHistory, setShowHistory] = useState(false);
  const [redeemingPkgId, setRedeemingPkgId] = useState<string | null>(null);

  const { data: ledger = [], isLoading: ledgerLoading } = useQuery<LoyaltyLedgerRow[]>({
    queryKey: ["loyalty_points", userId],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("loyalty_points_ledger")
        .select("id, points, source, reference, description, created_at")
        .eq("user_id", userId)
        .order("created_at", { ascending: false })
        .limit(50);
      if (error) return [];
      return (data as LoyaltyLedgerRow[]) || [];
    },
    enabled: !!userId,
  });

  const { data: activePackages = [] } = useQuery<Array<{ id: string; name: string; price: number }>>({
    queryKey: ["loyalty_redeem_packages"],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("secure_vip_packages")
        .select("id, name, price, is_active")
        .eq("is_active", true)
        .order("price", { ascending: true });
      if (error) return [];
      return (data || [])
        .filter((p: any) => Number(p.price) > 0)
        .map((p: any) => ({ id: p.id, name: p.name, price: Number(p.price) }));
    },
  });

  const balance = ledger.reduce((sum, r) => sum + Number(r.points || 0), 0);
  const lifetimeEarned = ledger
    .filter((r) => Number(r.points) > 0)
    .reduce((sum, r) => sum + Number(r.points || 0), 0);
  const ghsValue = balance / POINTS_PER_GHS_REDEEM;

  const cheapestPkg = activePackages[0] || { id: "vip_1", name: "VIP 1", price: 25 };
  const cheapestCost = pointsRequiredForPrice(cheapestPkg.price);
  const progressPct = Math.min(100, Math.round((balance / cheapestCost) * 100));

  const redeemMutation = useMutation({
    mutationFn: async (pkgId: string) => {
      setRedeemingPkgId(pkgId);
      const { data, error } = await supabase.rpc("redeem_points_for_package", {
        p_package_id: pkgId,
      });
      if (error) throw new Error(error.message || "Could not redeem points.");
      if (!data?.ok) {
        throw new Error(data?.error || "Could not redeem points.");
      }
      return data as {
        ok: true;
        ticket_id: string;
        package_name: string;
        points_spent: number;
        new_balance: number;
      };
    },
    onSuccess: (res, pkgId) => {
      toast.success(`${res.package_name} activated using ${res.points_spent} pts.`);
      trackEvent("loyalty_points_redeemed", {
        package_id: pkgId,
        points_spent: res.points_spent,
        new_balance: res.new_balance,
      });
      queryClient.invalidateQueries({ queryKey: ["loyalty_points", userId] });
      queryClient.invalidateQueries({ queryKey: ["user_tickets", userId] });
      queryClient.invalidateQueries({ queryKey: ["vip_packages"] });
    },
    onError: (err: Error) => {
      toast.error(err.message || "Redemption failed.");
    },
    onSettled: () => {
      setRedeemingPkgId(null);
    },
  });

  return (
    <section className="rounded-2xl border border-slate-200 dark:border-white/10 bg-white dark:bg-[#0d1421] p-5 sm:p-6 shadow-sm">
      <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-4">
        <div className="flex items-start gap-3">
          <div className="w-10 h-10 rounded-xl bg-amber-500/10 border border-amber-500/20 text-amber-600 dark:text-amber-400 flex items-center justify-center shrink-0">
            <Award className="w-5 h-5" />
          </div>
          <div>
            <h3 className="text-base font-bold text-slate-900 dark:text-white m-0">
              A1 Loyalty Points
            </h3>
            <p className="text-xs text-slate-600 dark:text-slate-400 mt-1 m-0 max-w-md leading-relaxed">
              Earn 1 point for every GH₵ 1 spent on VIP packages (plus 25 pts per converted referral). Redeem 10 pts = GH₵ 1 to activate any live VIP package free.
            </p>
          </div>
        </div>

        <div className="flex items-center gap-4 shrink-0">
          <div className="text-left sm:text-right">
            <div className="text-2xl font-bold tabular-nums text-slate-900 dark:text-white leading-none">
              {ledgerLoading ? "—" : balance.toLocaleString()} <span className="text-xs font-semibold text-amber-600 dark:text-amber-400">pts</span>
            </div>
            <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400 mt-1 tabular-nums">
              ≈ GH₵ {ghsValue.toFixed(2)} value · {lifetimeEarned.toLocaleString()} earned
            </div>
          </div>
        </div>
      </div>

      {/* Progress toward next free VIP */}
      <div className="mt-4">
        <div className="flex items-center justify-between text-[11px] font-medium text-slate-600 dark:text-slate-400 mb-1.5">
          <span>
            {balance >= cheapestCost
              ? `Ready to activate ${cheapestPkg.name} with points`
              : `${(cheapestCost - balance).toLocaleString()} more pts to unlock ${cheapestPkg.name} free`}
          </span>
          <span className="tabular-nums font-semibold text-slate-800 dark:text-slate-200">
            {balance.toLocaleString()} / {cheapestCost.toLocaleString()} pts
          </span>
        </div>
        <div className="h-2 rounded-full bg-slate-100 dark:bg-white/10 overflow-hidden">
          <div
            className="h-full rounded-full bg-amber-500 transition-all duration-500"
            style={{ width: `${progressPct}%` }}
          />
        </div>
      </div>

      {/* Redeemable Live Packages */}
      {activePackages.length > 0 && (
        <div className="mt-5 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
          {activePackages.map((pkg) => {
            const cost = pointsRequiredForPrice(pkg.price);
            const canRedeem = balance >= cost;
            const isRedeeming = redeemingPkgId === pkg.id;

            return (
              <div
                key={pkg.id}
                className="flex items-center justify-between gap-2 rounded-xl border border-slate-200 dark:border-white/10 bg-slate-50 dark:bg-white/[0.03] px-3.5 py-2.5"
              >
                <div className="min-w-0">
                  <div className="text-xs font-semibold text-slate-900 dark:text-white truncate">
                    {pkg.name}
                  </div>
                  <div className="text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
                    {cost.toLocaleString()} pts · GH₵ {pkg.price.toFixed(0)}
                  </div>
                </div>
                <button
                  type="button"
                  disabled={!canRedeem || redeemMutation.isPending}
                  onClick={() => redeemMutation.mutate(pkg.id)}
                  className={
                    canRedeem
                      ? "shrink-0 inline-flex items-center gap-1 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white px-3 py-1.5 text-xs font-semibold transition-colors cursor-pointer disabled:opacity-50"
                      : "shrink-0 inline-flex items-center gap-1 rounded-lg bg-slate-200/80 dark:bg-white/5 text-slate-500 dark:text-slate-400 px-2.5 py-1.5 text-[11px] font-semibold cursor-not-allowed"
                  }
                >
                  {isRedeeming ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : canRedeem ? (
                    <>
                      <Check className="w-3.5 h-3.5" />
                      Activate
                    </>
                  ) : (
                    `Need ${(cost - balance).toLocaleString()}`
                  )}
                </button>
              </div>
            );
          })}
        </div>
      )}

      {/* Points Activity Toggle */}
      {ledger.length > 0 && (
        <div className="mt-4 pt-3 border-t border-slate-100 dark:border-white/5">
          <button
            type="button"
            onClick={() => setShowHistory((v) => !v)}
            className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white transition-colors cursor-pointer bg-transparent border-none p-0"
          >
            <History className="w-3.5 h-3.5" />
            Points history ({ledger.length})
            {showHistory ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
          </button>

          {showHistory && (
            <div className="mt-2.5 space-y-1.5">
              {ledger.slice(0, 8).map((row) => (
                <div
                  key={row.id}
                  className="flex items-center justify-between text-xs py-1.5 px-2.5 rounded-lg bg-slate-50 dark:bg-white/[0.02]"
                >
                  <div className="min-w-0 pr-3">
                    <div className="font-medium text-slate-800 dark:text-slate-200 truncate">
                      {row.description || row.source}
                    </div>
                    <div className="text-[11px] text-slate-500 dark:text-slate-400">
                      {new Date(row.created_at).toLocaleDateString("en-GB", {
                        day: "numeric",
                        month: "short",
                        year: "numeric",
                      })}
                    </div>
                  </div>
                  <span
                    className={`font-semibold tabular-nums shrink-0 ${
                      row.points > 0
                        ? "text-emerald-600 dark:text-emerald-400"
                        : "text-amber-600 dark:text-amber-400"
                    }`}
                  >
                    {row.points > 0 ? `+${row.points}` : row.points} pts
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </section>
  );
}
