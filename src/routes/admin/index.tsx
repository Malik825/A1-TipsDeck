import { createFileRoute, Link } from "@tanstack/react-router";
import { useState, useMemo } from "react";
import { supabase } from "@/lib/supabase";
import { useAuth } from "@/lib/auth-context";
import { useQuery } from "@tanstack/react-query";

const GHS_TO_NGN = 115;
const SUPER_ADMIN_EMAIL = "abdulmaliksuleman75@gmail.com";

export const Route = createFileRoute("/admin/")({
  component: AdminDashboardIndex,
});

function isMoolre(p: any): boolean {
  if (!p) return false;
  const ref = (p.reference_code || "").toLowerCase();
  const net = (p.network || "").toLowerCase();
  const tx = (p.transaction_id || "").toLowerCase();
  const rawAmount = Number(p.amount || 0);
  if (rawAmount >= 5000) return false;
  if (tx.startsWith("test_")) return false;
  if (tx.startsWith("9375") || tx.includes("moolre")) return true;
  if (ref.startsWith("moolre_") && !tx.startsWith("test_")) return true;
  if (net.includes("moolre") && !net.includes("sandbox") && !tx.startsWith("test_")) return true;
  return false;
}

function isNigerianPayment(p: any): boolean {
  if (!p || isMoolre(p)) return false;
  const net = (p.network || "").toLowerCase();
  const ref = (p.reference_code || "").toLowerCase();
  return (
    ref.startsWith("ng-") ||
    net.includes("nigeria") ||
    net.includes("moniepoint") ||
    net.includes("🇳🇬") ||
    net.includes("ngn") ||
    (net.includes("bank transfer") && !net.includes("ghana"))
  );
}

function formatCompactDate(dateStr?: string) {
  if (!dateStr) return "—";
  const d = new Date(dateStr);
  if (isNaN(d.getTime())) return "—";
  return d.toLocaleString("en-GB", {
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function AdminDashboardIndex() {
  const { user } = useAuth();
  const [range, setRange] = useState<"7d" | "30d" | "all">("30d");
  const [hoveredDay, setHoveredDay] = useState<number | null>(null);

  const isSuperAdmin =
    user?.email?.toLowerCase().trim() === SUPER_ADMIN_EMAIL;

  const { data: vipPackages = [] } = useQuery({
    queryKey: ["admin_vip_packages"],
    queryFn: async () => {
      const { data, error } = await supabase.from("secure_vip_packages").select("*");
      if (error) throw error;
      return data || [];
    },
  });

  const { data: allUsers = [] } = useQuery({
    queryKey: ["admin_users"],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("profiles")
        .select("id, email, username");
      if (error) throw error;
      return data || [];
    },
  });

  const { data: userTickets = [] } = useQuery({
    queryKey: ["all_user_tickets"],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("user_tickets")
        .select("*")
        .order("purchased_at", { ascending: false });
      if (error) {
        console.error("Error fetching user_tickets:", error);
        return [];
      }
      return data || [];
    },
  });

  const { data: vipSelections = [] } = useQuery({
    queryKey: ["all_vip_package_fixtures"],
    queryFn: async () => {
      const { data, error } = await supabase.from("vip_package_fixtures").select("*");
      if (error) throw error;
      return data || [];
    },
  });

  const { data: manualPayments = [] } = useQuery({
    queryKey: ["admin_manual_payments"],
    queryFn: async () => {
      const all: any[] = [];
      for (let from = 0; from < 10000; from += 1000) {
        const { data, error } = await supabase
          .from("manual_payments")
          .select("*")
          .order("created_at", { ascending: false })
          .range(from, from + 999);
        if (error) {
          console.error("Error fetching manual_payments:", error);
          break;
        }
        if (!data || data.length === 0) break;
        all.push(...data);
        if (data.length < 1000) break;
      }
      return all;
    },
  });

  const rangedPayments = useMemo(() => {
    const list = manualPayments as any[];
    if (range === "all") return list;
    const days = range === "7d" ? 7 : 30;
    const cutoff = new Date();
    cutoff.setHours(0, 0, 0, 0);
    cutoff.setDate(cutoff.getDate() - (days - 1));
    return list.filter((p) => {
      if (!p.created_at) return false;
      const d = new Date(p.created_at);
      return !isNaN(d.getTime()) && d.getTime() >= cutoff.getTime();
    });
  }, [manualPayments, range]);

  const moolreApproved = rangedPayments.filter((p) => isMoolre(p) && p.status === "approved");
  const moolrePending = (manualPayments as any[]).filter((p) => isMoolre(p) && p.status === "pending").length;
  const moolreRevenueGHS = moolreApproved.reduce((sum, p) => {
    const amt = Number(p.amount || 0);
    return sum + (amt < 5000 ? amt : 0);
  }, 0);

  const nigeriaApproved = rangedPayments.filter((p) => isNigerianPayment(p) && p.status === "approved");
  const nigeriaPending = (manualPayments as any[]).filter((p) => isNigerianPayment(p) && p.status === "pending").length;
  const nigeriaRevenueNGN = nigeriaApproved.reduce((sum, p) => sum + Number(p.amount || 0), 0);
  const nigeriaRevenueGHS = nigeriaRevenueNGN / GHS_TO_NGN;

  const combinedRevenueGHS = moolreRevenueGHS + nigeriaRevenueGHS;
  const combinedRevenueNGN = Math.ceil(moolreRevenueGHS * GHS_TO_NGN) + nigeriaRevenueNGN;
  const ghanaSharePct = combinedRevenueGHS > 0 ? Math.round((moolreRevenueGHS / combinedRevenueGHS) * 100) : 0;
  const nigeriaSharePct = combinedRevenueGHS > 0 ? 100 - ghanaSharePct : 0;
  const totalPendingAll = moolrePending + nigeriaPending;

  const dailySeries = useMemo(() => {
    const numDays = range === "7d" ? 7 : 14;
    const buckets: { key: string; label: string; ghs: number; count: number }[] = [];
    const today = new Date();
    today.setHours(0, 0, 0, 0);

    for (let i = numDays - 1; i >= 0; i--) {
      const d = new Date(today);
      d.setDate(today.getDate() - i);
      const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
      buckets.push({
        key,
        label: d.toLocaleDateString("en-GB", { day: "2-digit", month: "short" }),
        ghs: 0,
        count: 0,
      });
    }

    const bucketMap = new Map(buckets.map((b) => [b.key, b]));
    for (const p of manualPayments as any[]) {
      if (p.status !== "approved" || !p.created_at) continue;
      const d = new Date(p.created_at);
      if (isNaN(d.getTime())) continue;
      const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
      const bucket = bucketMap.get(key);
      if (!bucket) continue;
      if (isMoolre(p)) {
        const amt = Number(p.amount || 0);
        if (amt < 5000) {
          bucket.ghs += amt;
          bucket.count += 1;
        }
      } else if (isNigerianPayment(p)) {
        bucket.ghs += Number(p.amount || 0) / GHS_TO_NGN;
        bucket.count += 1;
      }
    }

    return buckets;
  }, [manualPayments, range]);

  const maxDailyGhs = Math.max(1, ...dailySeries.map((b) => b.ghs));

  const packageStats = useMemo(() => {
    const paidPkgs = (vipPackages as any[]).filter((p) => p.id !== "recovery");
    return paidPkgs
      .map((pkg) => {
        const matching = rangedPayments.filter(
          (p) => p.status === "approved" && p.package_id === pkg.id && (isMoolre(p) || isNigerianPayment(p))
        );
        const revGHS = matching.reduce((sum, p) => {
          const amt = Number(p.amount || 0);
          return sum + (isNigerianPayment(p) ? amt / GHS_TO_NGN : amt < 5000 ? amt : 0);
        }, 0);
        return {
          id: pkg.id,
          name: pkg.name,
          published: Boolean(pkg.is_published),
          orders: matching.length,
          revGHS,
        };
      })
      .sort((a, b) => b.revGHS - a.revGHS);
  }, [vipPackages, rangedPayments]);

  const maxPkgRev = Math.max(1, ...packageStats.map((p) => p.revGHS));

  const totalUsers = allUsers.length;
  const realTickets = (userTickets as any[]).filter((t) => !t.payment_ref?.startsWith("test_ref_"));
  const activeGamesCount = (vipSelections as any[]).filter((s) => s.result_status === "pending").length;
  const publishedPkgCount = (vipPackages as any[]).filter((p) => p.id !== "recovery" && p.is_published).length;
  const totalPaidPkgCount = (vipPackages as any[]).filter((p) => p.id !== "recovery").length;

  const recentPayments = useMemo(() => {
    return (manualPayments as any[])
      .filter((p) => p.status === "approved" && (isMoolre(p) || isNigerianPayment(p)))
      .slice(0, 8)
      .map((p) => {
        const isNg = isNigerianPayment(p);
        const pkg = (vipPackages as any[]).find((pk) => pk.id === p.package_id);
        const profile = (allUsers as any[]).find((u) => u.id === p.user_id);
        const displayName =
          p.sender_name && p.sender_name !== "MoMo Customer" && p.sender_name !== "Moolre MoMo"
            ? p.sender_name
            : profile?.username || profile?.email || `user_${String(p.user_id || "").slice(0, 6)}`;
        const amt = Number(p.amount || 0);
        return {
          id: p.id,
          name: displayName,
          pkgName: pkg?.name || p.package_id || "VIP package",
          isNg,
          amountText: isNg ? `₦${amt.toLocaleString()}` : `GH₵ ${amt.toFixed(2)}`,
          subAmountText: isNg ? `≈ GH₵ ${(amt / GHS_TO_NGN).toFixed(2)}` : `≈ ₦${Math.ceil(amt * GHS_TO_NGN).toLocaleString()}`,
          date: formatCompactDate(p.created_at),
        };
      });
  }, [manualPayments, vipPackages, allUsers]);

  return (
    <div className="space-y-6 pb-8">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <h1 className="text-2xl font-semibold tracking-tight text-foreground m-0">
          Dashboard
        </h1>

        <div className="flex flex-wrap items-center gap-2">
          <Link
            to="/admin/payments"
            className="inline-flex items-center gap-2 px-3.5 py-2 rounded-lg border border-border bg-card hover:bg-section text-xs font-medium text-foreground no-underline transition-colors duration-150"
          >
            <span>Payments</span>
            {totalPendingAll > 0 && (
              <span className="px-1.5 py-0.5 rounded-md text-[11px] font-semibold bg-amber-100 text-amber-900 dark:bg-amber-500/20 dark:text-amber-300 tabular-nums">
                {totalPendingAll}
              </span>
            )}
          </Link>

          <Link
            to="/admin/games"
            className="inline-flex items-center px-3.5 py-2 rounded-lg bg-foreground text-background hover:opacity-90 text-xs font-medium no-underline transition-opacity duration-150"
          >
            Manage games
          </Link>

          {isSuperAdmin && (
            <Link
              to="/super-admin"
              className="inline-flex items-center px-3.5 py-2 rounded-lg border border-emerald-700/30 dark:border-emerald-500/30 bg-emerald-50 dark:bg-emerald-500/15 hover:bg-emerald-100 dark:hover:bg-emerald-500/25 text-emerald-800 dark:text-emerald-300 text-xs font-semibold no-underline transition-colors duration-150"
            >
              Billing console
            </Link>
          )}
        </div>
      </div>

      {/* Revenue Hero + Operational KPIs */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
        {/* Left 7 cols: Verified Revenue + Daily Collections */}
        <div className="lg:col-span-7 rounded-xl border border-border bg-card p-6 flex flex-col justify-between gap-6 shadow-xs">
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div>
              <p className="text-xs font-medium text-muted-foreground m-0">
                Verified revenue
              </p>
              <div className="mt-1.5 flex flex-wrap items-baseline gap-3">
                <span className="text-3xl font-semibold tracking-tight text-foreground tabular-nums">
                  GH₵ {combinedRevenueGHS.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                </span>
                <span className="text-sm font-medium text-emerald-700 dark:text-emerald-400 tabular-nums">
                  ≈ ₦{combinedRevenueNGN.toLocaleString()}
                </span>
              </div>
              <p className="text-xs text-muted-foreground mt-1 m-0">
                {moolreApproved.length + nigeriaApproved.length} paid orders
              </p>
            </div>

            <div className="flex items-center gap-1 p-1 rounded-lg bg-section border border-border">
              {(
                [
                  { id: "7d", label: "7D" },
                  { id: "30d", label: "30D" },
                  { id: "all", label: "All" },
                ] as const
              ).map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => setRange(opt.id)}
                  className={`px-3 py-1 rounded-md text-xs font-medium transition-colors duration-150 cursor-pointer border-none ${
                    range === opt.id
                      ? "bg-card text-foreground shadow-xs font-semibold"
                      : "bg-transparent text-muted-foreground hover:text-foreground"
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>

          {/* Daily Collections Chart */}
          <div className="space-y-2">
            <div className="flex items-center justify-between text-xs text-muted-foreground">
              <span className="font-medium">
                {range === "7d" ? "Last 7 days" : "Last 14 days"}
              </span>
              {hoveredDay !== null && dailySeries[hoveredDay] ? (
                <span className="font-semibold text-foreground tabular-nums">
                  {dailySeries[hoveredDay].label}: GH₵ {dailySeries[hoveredDay].ghs.toFixed(2)} ({dailySeries[hoveredDay].count})
                </span>
              ) : (
                <span className="tabular-nums">Peak GH₵ {maxDailyGhs.toFixed(0)}</span>
              )}
            </div>

            <div className="h-32 flex items-end gap-1.5 pt-2 border-b border-border/70 pb-1">
              {dailySeries.map((day, idx) => {
                const heightPct = day.ghs > 0 ? Math.max(8, Math.round((day.ghs / maxDailyGhs) * 100)) : 4;
                const isHovered = hoveredDay === idx;
                return (
                  <div
                    key={day.key}
                    onMouseEnter={() => setHoveredDay(idx)}
                    onMouseLeave={() => setHoveredDay(null)}
                    className="flex-1 flex flex-col items-center gap-1.5 h-full justify-end cursor-pointer"
                  >
                    <div
                      style={{ height: `${heightPct}%` }}
                      className={`w-full rounded-t-sm transition-colors duration-150 ${
                        day.ghs > 0
                          ? isHovered
                            ? "bg-emerald-700 dark:bg-emerald-400"
                            : "bg-emerald-600 dark:bg-emerald-500"
                          : "bg-border"
                      }`}
                    />
                  </div>
                );
              })}
            </div>
            <div className="flex items-center justify-between text-[11px] text-muted-foreground tabular-nums">
              <span>{dailySeries[0]?.label}</span>
              <span>{dailySeries[Math.floor(dailySeries.length / 2)]?.label}</span>
              <span>{dailySeries[dailySeries.length - 1]?.label}</span>
            </div>
          </div>

          {/* Channel Split */}
          <div className="pt-4 border-t border-border space-y-2">
            <div className="flex items-center justify-between text-xs font-medium">
              <span className="text-amber-800 dark:text-amber-400 tabular-nums">
                Ghana Moolre {ghanaSharePct}%
              </span>
              <span className="text-purple-800 dark:text-purple-400 tabular-nums">
                Nigeria bank {nigeriaSharePct}%
              </span>
            </div>
            <div className="h-2 w-full rounded-full bg-section overflow-hidden flex">
              <div style={{ width: `${ghanaSharePct}%` }} className="h-full bg-amber-500" />
              <div style={{ width: `${nigeriaSharePct}%` }} className="h-full bg-purple-600 dark:bg-purple-500" />
            </div>
          </div>
        </div>

        {/* Right 5 cols: 2x2 Operational KPIs */}
        <div className="lg:col-span-5 grid grid-cols-1 sm:grid-cols-2 gap-4">
          <Link
            to="/admin/payments"
            search={{ country: "ghana", tab: undefined }}
            className="rounded-xl border border-border hover:border-foreground/30 bg-card p-5 flex flex-col justify-between gap-4 no-underline transition-colors duration-150 shadow-xs"
          >
            <p className="text-xs font-medium text-muted-foreground m-0">Ghana Moolre</p>
            <div>
              <h3 className="text-xl font-semibold text-foreground m-0 tabular-nums">
                GH₵ {moolreRevenueGHS.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
              </h3>
              <p className="text-xs text-muted-foreground mt-1 m-0 tabular-nums">
                {moolreApproved.length} paid{moolrePending > 0 ? `, ${moolrePending} pending` : ""}
              </p>
            </div>
          </Link>

          <Link
            to="/admin/payments"
            search={{ country: "nigeria", tab: undefined }}
            className="rounded-xl border border-border hover:border-foreground/30 bg-card p-5 flex flex-col justify-between gap-4 no-underline transition-colors duration-150 shadow-xs"
          >
            <p className="text-xs font-medium text-muted-foreground m-0">Nigeria bank</p>
            <div>
              <h3 className="text-xl font-semibold text-foreground m-0 tabular-nums">
                ₦{nigeriaRevenueNGN.toLocaleString()}
              </h3>
              <p className="text-xs text-muted-foreground mt-1 m-0 tabular-nums">
                {nigeriaApproved.length} verified{nigeriaPending > 0 ? `, ${nigeriaPending} pending` : ""}
              </p>
            </div>
          </Link>

          <Link
            to="/admin/users"
            className="rounded-xl border border-border hover:border-foreground/30 bg-card p-5 flex flex-col justify-between gap-4 no-underline transition-colors duration-150 shadow-xs"
          >
            <p className="text-xs font-medium text-muted-foreground m-0">Registered users</p>
            <div>
              <h3 className="text-xl font-semibold text-foreground m-0 tabular-nums">
                {totalUsers.toLocaleString()}
              </h3>
              <p className="text-xs text-muted-foreground mt-1 m-0 tabular-nums">
                {realTickets.length} VIP passes issued
              </p>
            </div>
          </Link>

          <Link
            to="/admin/games"
            className="rounded-xl border border-border hover:border-foreground/30 bg-card p-5 flex flex-col justify-between gap-4 no-underline transition-colors duration-150 shadow-xs"
          >
            <p className="text-xs font-medium text-muted-foreground m-0">Active predictions</p>
            <div>
              <h3 className="text-xl font-semibold text-foreground m-0 tabular-nums">
                {activeGamesCount}
              </h3>
              <p className="text-xs text-muted-foreground mt-1 m-0 tabular-nums">
                {publishedPkgCount} of {totalPaidPkgCount} packages live
              </p>
            </div>
          </Link>
        </div>
      </div>

      {/* Package Breakdown + Recent Verified Payments */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
        <div className="lg:col-span-5 rounded-xl border border-border bg-card p-5 flex flex-col gap-4 shadow-xs">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-semibold text-foreground m-0">Package breakdown</h2>
            <Link
              to="/admin/games"
              className="text-xs font-medium text-muted-foreground hover:text-foreground no-underline transition-colors duration-150"
            >
              Edit tiers
            </Link>
          </div>

          <div className="space-y-4">
            {packageStats.length === 0 ? (
              <p className="text-xs text-muted-foreground py-8 text-center m-0">No VIP packages configured.</p>
            ) : (
              packageStats.map((pkg) => {
                const widthPct = pkg.revGHS > 0 ? Math.max(6, Math.round((pkg.revGHS / maxPkgRev) * 100)) : 0;
                return (
                  <div key={pkg.id} className="space-y-1.5">
                    <div className="flex items-center justify-between text-xs gap-2">
                      <div className="flex items-center gap-2 min-w-0">
                        <span
                          className={`w-2 h-2 rounded-full shrink-0 ${
                            pkg.published ? "bg-emerald-600 dark:bg-emerald-400" : "bg-slate-300 dark:bg-slate-600"
                          }`}
                          title={pkg.published ? "Published" : "Draft"}
                        />
                        <span className="font-medium text-foreground truncate">{pkg.name}</span>
                        <span className="text-muted-foreground tabular-nums">({pkg.orders})</span>
                      </div>
                      <span className="font-semibold text-foreground tabular-nums shrink-0">
                        GH₵ {pkg.revGHS.toFixed(0)}
                      </span>
                    </div>
                    <div className="h-1.5 w-full rounded-full bg-section overflow-hidden">
                      <div
                        style={{ width: `${widthPct}%` }}
                        className="h-full rounded-full bg-emerald-600 dark:bg-emerald-500"
                      />
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </div>

        <div className="lg:col-span-7 rounded-xl border border-border bg-card overflow-hidden shadow-xs flex flex-col">
          <div className="px-5 py-4 border-b border-border flex items-center justify-between">
            <h2 className="text-sm font-semibold text-foreground m-0">Recent verified payments</h2>
            <Link
              to="/admin/payments"
              className="text-xs font-medium text-emerald-700 dark:text-emerald-400 hover:underline no-underline"
            >
              View ledger
            </Link>
          </div>

          <div className="divide-y divide-border">
            {recentPayments.length === 0 ? (
              <div className="py-12 text-center text-xs text-muted-foreground">
                No verified payments yet.
              </div>
            ) : (
              recentPayments.map((tx) => (
                <div
                  key={tx.id}
                  className="px-5 py-3.5 flex items-center justify-between gap-4 hover:bg-section/50 transition-colors duration-150"
                >
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <span className="text-xs font-semibold text-foreground truncate">{tx.name}</span>
                      <span
                        className={`px-1.5 py-0.5 rounded text-[11px] font-medium shrink-0 ${
                          tx.isNg
                            ? "bg-purple-100 text-purple-900 dark:bg-purple-500/20 dark:text-purple-300"
                            : "bg-amber-100 text-amber-900 dark:bg-amber-500/20 dark:text-amber-300"
                        }`}
                      >
                        {tx.isNg ? "Nigeria bank" : "Ghana Moolre"}
                      </span>
                    </div>
                    <p className="text-xs text-muted-foreground truncate m-0 mt-0.5">
                      {tx.pkgName}, {tx.date}
                    </p>
                  </div>

                  <div className="text-right shrink-0">
                    <div className="text-xs font-semibold text-foreground tabular-nums">{tx.amountText}</div>
                    <div className="text-[11px] text-muted-foreground tabular-nums">
                      {tx.subAmountText}
                    </div>
                  </div>
                </div>
              ))
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
