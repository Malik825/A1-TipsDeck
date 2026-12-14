import { createFileRoute, Link } from "@tanstack/react-router";
import { useState, useMemo } from "react";
import {
  Users,
  CreditCard,
  Gamepad2,
  Crown,
  Zap,
  ArrowUpRight,
  Clock,
  CheckCircle2,
  TrendingUp,
  ShieldCheck,
  Package,
  BarChart3,
} from "lucide-react";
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
      const { data, error } = await supabase
        .from("manual_payments")
        .select("*")
        .order("created_at", { ascending: false });
      if (error) {
        console.error("Error fetching manual_payments:", error);
        return [];
      }
      return data || [];
    },
  });

  // Filter payments by selected dashboard range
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

  // Ghana Moolre metrics
  const moolreApproved = rangedPayments.filter((p) => isMoolre(p) && p.status === "approved");
  const moolrePending = (manualPayments as any[]).filter((p) => isMoolre(p) && p.status === "pending").length;
  const moolreRevenueGHS = moolreApproved.reduce((sum, p) => {
    const amt = Number(p.amount || 0);
    return sum + (amt < 5000 ? amt : 0);
  }, 0);

  // Nigeria Bank metrics
  const nigeriaApproved = rangedPayments.filter((p) => isNigerianPayment(p) && p.status === "approved");
  const nigeriaPending = (manualPayments as any[]).filter((p) => isNigerianPayment(p) && p.status === "pending").length;
  const nigeriaRevenueNGN = nigeriaApproved.reduce((sum, p) => sum + Number(p.amount || 0), 0);
  const nigeriaRevenueGHS = nigeriaRevenueNGN / GHS_TO_NGN;

  // Combined verified totals (in GHS + NGN)
  const combinedRevenueGHS = moolreRevenueGHS + nigeriaRevenueGHS;
  const combinedRevenueNGN = Math.ceil(moolreRevenueGHS * GHS_TO_NGN) + nigeriaRevenueNGN;
  const ghanaSharePct = combinedRevenueGHS > 0 ? Math.round((moolreRevenueGHS / combinedRevenueGHS) * 100) : 0;
  const nigeriaSharePct = combinedRevenueGHS > 0 ? 100 - ghanaSharePct : 0;
  const totalPendingAll = moolrePending + nigeriaPending;

  // Daily revenue series (last 7 or 14 days for the chart)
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

  // Package performance breakdown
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
          price: Number(pkg.price || 0),
          published: Boolean(pkg.is_published),
          orders: matching.length,
          revGHS,
        };
      })
      .sort((a, b) => b.revGHS - a.revGHS);
  }, [vipPackages, rangedPayments]);

  const maxPkgRev = Math.max(1, ...packageStats.map((p) => p.revGHS));

  // Platform counts
  const totalUsers = allUsers.length;
  const realTickets = (userTickets as any[]).filter((t) => !t.payment_ref?.startsWith("test_ref_"));
  const activeGamesCount = (vipSelections as any[]).filter((s) => s.result_status === "pending").length;
  const publishedPkgCount = (vipPackages as any[]).filter((p) => p.id !== "recovery" && p.is_published).length;
  const totalPaidPkgCount = (vipPackages as any[]).filter((p) => p.id !== "recovery").length;

  // Recent verified payments (directly from manual_payments for accurate channel & currency)
  const recentPayments = useMemo(() => {
    return (manualPayments as any[])
      .filter((p) => p.status === "approved" && (isMoolre(p) || isNigerianPayment(p)))
      .slice(0, 8)
      .map((p) => {
        const isNg = isNigerianPayment(p);
        const pkg = (vipPackages as any[]).find((pk) => pk.id === p.package_id);
        const profile = (allUsers as any[]).find((u) => u.id === p.user_id);
        const displayName = p.sender_name && p.sender_name !== "MoMo Customer" && p.sender_name !== "Moolre MoMo"
          ? p.sender_name
          : profile?.username || profile?.email || `user_${String(p.user_id || "").slice(0, 6)}`;
        const amt = Number(p.amount || 0);
        return {
          id: p.id,
          name: displayName,
          email: profile?.email || p.sender_phone || "",
          pkgName: pkg?.name || p.package_id || "VIP Package",
          isNg,
          amountText: isNg ? `₦${amt.toLocaleString()}` : `GH₵ ${amt.toFixed(2)}`,
          subAmountText: isNg ? `≈ GH₵ ${(amt / GHS_TO_NGN).toFixed(2)}` : `≈ ₦${Math.ceil(amt * GHS_TO_NGN).toLocaleString()}`,
          date: formatCompactDate(p.created_at),
          initials: String(displayName).slice(0, 2).toUpperCase(),
        };
      });
  }, [manualPayments, vipPackages, allUsers]);

  const todayLabel = new Date().toLocaleDateString("en-GB", {
    weekday: "short",
    day: "numeric",
    month: "short",
    year: "numeric",
  });

  return (
    <div className="space-y-6 pb-8">
      {/* ── Top Command Header ── */}
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="text-xs font-semibold text-muted-foreground mb-1">{todayLabel}</p>
          <h1 className="text-2xl sm:text-3xl font-black tracking-tight text-foreground m-0">
            Command Center
          </h1>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Link
            to="/admin/payments"
            className="inline-flex items-center gap-2 px-3.5 py-2 rounded-xl border border-border bg-card hover:bg-section text-xs font-bold text-foreground no-underline transition-colors shadow-xs"
          >
            <CreditCard size={14} className="text-emerald-500" />
            <span>Payments Desk</span>
            {totalPendingAll > 0 && (
              <span className="px-1.5 py-0.5 rounded-full text-[10px] font-black bg-amber-500 text-black">
                {totalPendingAll}
              </span>
            )}
          </Link>

          <Link
            to="/admin/games"
            className="inline-flex items-center gap-2 px-3.5 py-2 rounded-xl bg-foreground text-background hover:opacity-90 text-xs font-bold no-underline transition-opacity shadow-xs"
          >
            <Gamepad2 size={14} />
            <span>Manage Games</span>
          </Link>

          {isSuperAdmin && (
            <Link
              to="/super-admin"
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-emerald-500/15 hover:bg-emerald-500/25 border border-emerald-500/30 text-emerald-600 dark:text-emerald-400 text-xs font-extrabold no-underline transition-colors"
            >
              <ShieldCheck size={14} />
              <span>Billing Console</span>
            </Link>
          )}
        </div>
      </div>

      {/* ── Hero Bento Grid (12 Columns) ── */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
        {/* Left 7 cols: Combined Verified Revenue + Daily Trend Chart */}
        <div className="lg:col-span-7 rounded-2xl border border-border bg-card p-5 sm:p-6 flex flex-col justify-between gap-5 shadow-xs">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <div className="flex items-center gap-2 text-xs font-bold text-muted-foreground uppercase tracking-wider">
                <TrendingUp size={13} className="text-emerald-500" />
                <span>Verified Platform Revenue</span>
              </div>
              <div className="mt-2 flex flex-wrap items-baseline gap-3">
                <span className="text-3xl sm:text-4xl font-black tracking-tight text-foreground tabular-nums">
                  GH₵ {combinedRevenueGHS.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                </span>
                <span className="text-sm font-bold text-emerald-600 dark:text-emerald-400 tabular-nums">
                  ≈ ₦{combinedRevenueNGN.toLocaleString()}
                </span>
              </div>
              <p className="text-xs text-muted-foreground mt-1">
                {moolreApproved.length + nigeriaApproved.length} verified orders across Ghana &amp; Nigeria
              </p>
            </div>

            {/* Range Toggle */}
            <div className="flex items-center gap-1 p-1 rounded-xl bg-section/60 border border-border">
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
                  className={`px-3 py-1 rounded-lg text-xs font-bold transition-all cursor-pointer border-none ${
                    range === opt.id
                      ? "bg-foreground text-background shadow-xs"
                      : "bg-transparent text-muted-foreground hover:text-foreground"
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>

          {/* Crisp Interactive Daily Revenue Bar Chart */}
          <div className="space-y-2">
            <div className="flex items-center justify-between text-[11px] text-muted-foreground">
              <span className="font-semibold flex items-center gap-1.5">
                <BarChart3 size={12} /> Daily Collections ({range === "7d" ? "Last 7 days" : "Last 14 days"})
              </span>
              {hoveredDay !== null && dailySeries[hoveredDay] ? (
                <span className="font-bold text-foreground tabular-nums">
                  {dailySeries[hoveredDay].label}: GH₵ {dailySeries[hoveredDay].ghs.toFixed(2)} ({dailySeries[hoveredDay].count} paid)
                </span>
              ) : (
                <span className="tabular-nums">Peak: GH₵ {maxDailyGhs.toFixed(0)}</span>
              )}
            </div>

            <div className="h-32 flex items-end gap-1.5 pt-2">
              {dailySeries.map((day, idx) => {
                const heightPct = day.ghs > 0 ? Math.max(8, Math.round((day.ghs / maxDailyGhs) * 100)) : 4;
                const isHovered = hoveredDay === idx;
                return (
                  <div
                    key={day.key}
                    onMouseEnter={() => setHoveredDay(idx)}
                    onMouseLeave={() => setHoveredDay(null)}
                    className="flex-1 flex flex-col items-center gap-1.5 h-full justify-end group cursor-pointer"
                  >
                    <div
                      style={{ height: `${heightPct}%` }}
                      className={`w-full rounded-t-md transition-all duration-200 ${
                        day.ghs > 0
                          ? isHovered
                            ? "bg-emerald-400"
                            : "bg-emerald-500/80 group-hover:bg-emerald-400"
                          : "bg-border/60"
                      }`}
                    />
                    <span className="text-[9px] font-semibold text-muted-foreground truncate max-w-full">
                      {idx === 0 || idx === dailySeries.length - 1 || idx % 3 === 0 ? day.label.split(" ")[0] : ""}
                    </span>
                  </div>
                );
              })}
            </div>
          </div>

          {/* Channel Split Proportion Bar */}
          <div className="pt-3 border-t border-border space-y-2">
            <div className="flex items-center justify-between text-xs font-bold">
              <span className="text-amber-600 dark:text-amber-400">
                🇬🇭 Ghana Moolre · {ghanaSharePct}%
              </span>
              <span className="text-purple-500">
                🇳🇬 Nigeria Bank · {nigeriaSharePct}%
              </span>
            </div>
            <div className="h-2 w-full rounded-full bg-section overflow-hidden flex">
              <div
                style={{ width: `${ghanaSharePct}%` }}
                className="h-full bg-amber-500 transition-all duration-500"
              />
              <div
                style={{ width: `${nigeriaSharePct}%` }}
                className="h-full bg-purple-500 transition-all duration-500"
              />
            </div>
          </div>
        </div>

        {/* Right 5 cols: 2x2 Operational KPI Bento */}
        <div className="lg:col-span-5 grid grid-cols-1 sm:grid-cols-2 gap-4">
          {/* Ghana Moolre */}
          <Link
            to="/admin/payments"
            search={{ country: "ghana", tab: undefined }}
            className="rounded-2xl border border-border hover:border-amber-500/40 bg-card p-5 flex flex-col justify-between gap-3 no-underline transition-all group shadow-xs"
          >
            <div className="flex items-center justify-between">
              <div className="w-9 h-9 rounded-xl bg-amber-500/15 text-amber-500 flex items-center justify-center">
                <Zap size={17} />
              </div>
              <ArrowUpRight size={15} className="text-muted-foreground group-hover:text-amber-500 transition-colors" />
            </div>
            <div>
              <p className="text-[11px] font-bold uppercase tracking-wider text-muted-foreground">
                🇬🇭 Ghana Moolre
              </p>
              <h3 className="text-xl font-black text-foreground mt-1 tabular-nums">
                GH₵ {moolreRevenueGHS.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
              </h3>
              <p className="text-xs text-muted-foreground mt-1">
                <span className="font-bold text-emerald-500">{moolreApproved.length} paid</span>
                {moolrePending > 0 && (
                  <span className="ml-1.5 text-amber-500 font-semibold">· {moolrePending} pending</span>
                )}
              </p>
            </div>
          </Link>

          {/* Nigeria Bank */}
          <Link
            to="/admin/payments"
            search={{ country: "nigeria", tab: undefined }}
            className="rounded-2xl border border-border hover:border-purple-500/40 bg-card p-5 flex flex-col justify-between gap-3 no-underline transition-all group shadow-xs"
          >
            <div className="flex items-center justify-between">
              <div className="w-9 h-9 rounded-xl bg-purple-500/15 text-purple-500 flex items-center justify-center">
                <CreditCard size={17} />
              </div>
              <ArrowUpRight size={15} className="text-muted-foreground group-hover:text-purple-500 transition-colors" />
            </div>
            <div>
              <p className="text-[11px] font-bold uppercase tracking-wider text-muted-foreground">
                🇳🇬 Nigeria Bank
              </p>
              <h3 className="text-xl font-black text-foreground mt-1 tabular-nums">
                ₦{nigeriaRevenueNGN.toLocaleString()}
              </h3>
              <p className="text-xs text-muted-foreground mt-1">
                <span className="font-bold text-purple-500">{nigeriaApproved.length} slips</span>
                {nigeriaPending > 0 && (
                  <span className="ml-1.5 text-amber-500 font-semibold">· {nigeriaPending} pending</span>
                )}
              </p>
            </div>
          </Link>

          {/* Users & VIP Conversions */}
          <Link
            to="/admin/users"
            className="rounded-2xl border border-border hover:border-blue-500/40 bg-card p-5 flex flex-col justify-between gap-3 no-underline transition-all group shadow-xs"
          >
            <div className="flex items-center justify-between">
              <div className="w-9 h-9 rounded-xl bg-blue-500/15 text-blue-500 flex items-center justify-center">
                <Users size={17} />
              </div>
              <ArrowUpRight size={15} className="text-muted-foreground group-hover:text-blue-500 transition-colors" />
            </div>
            <div>
              <p className="text-[11px] font-bold uppercase tracking-wider text-muted-foreground">
                Registered Users
              </p>
              <h3 className="text-xl font-black text-foreground mt-1 tabular-nums">
                {totalUsers.toLocaleString()}
              </h3>
              <p className="text-xs text-muted-foreground mt-1 flex items-center gap-1">
                <Crown size={11} className="text-amber-500" />
                <span>{realTickets.length} VIP passes issued</span>
              </p>
            </div>
          </Link>

          {/* Games & Packages */}
          <Link
            to="/admin/games"
            className="rounded-2xl border border-border hover:border-emerald-500/40 bg-card p-5 flex flex-col justify-between gap-3 no-underline transition-all group shadow-xs"
          >
            <div className="flex items-center justify-between">
              <div className="w-9 h-9 rounded-xl bg-emerald-500/15 text-emerald-500 flex items-center justify-center">
                <Gamepad2 size={17} />
              </div>
              <ArrowUpRight size={15} className="text-muted-foreground group-hover:text-emerald-500 transition-colors" />
            </div>
            <div>
              <p className="text-[11px] font-bold uppercase tracking-wider text-muted-foreground">
                Active Predictions
              </p>
              <h3 className="text-xl font-black text-foreground mt-1 tabular-nums">
                {activeGamesCount}
              </h3>
              <p className="text-xs text-muted-foreground mt-1">
                {publishedPkgCount}/{totalPaidPkgCount} packages live
              </p>
            </div>
          </Link>
        </div>
      </div>

      {/* ── Bottom Split: Package Performance (5 cols) + Recent Verified Feed (7 cols) ── */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
        {/* Package Performance */}
        <div className="lg:col-span-5 rounded-2xl border border-border bg-card p-5 flex flex-col gap-4 shadow-xs">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <Package size={15} className="text-primary" />
              <h2 className="text-sm font-black text-foreground m-0">Package Breakdown</h2>
            </div>
            <Link
              to="/admin/games"
              className="text-xs font-bold text-muted-foreground hover:text-foreground no-underline"
            >
              Edit Tiers →
            </Link>
          </div>

          <div className="space-y-3.5">
            {packageStats.length === 0 ? (
              <p className="text-xs text-muted-foreground py-8 text-center">No VIP packages configured.</p>
            ) : (
              packageStats.map((pkg) => {
                const widthPct = pkg.revGHS > 0 ? Math.max(6, Math.round((pkg.revGHS / maxPkgRev) * 100)) : 0;
                return (
                  <div key={pkg.id} className="space-y-1.5">
                    <div className="flex items-center justify-between text-xs">
                      <div className="flex items-center gap-2 min-w-0">
                        <span
                          className={`w-2 h-2 rounded-full shrink-0 ${
                            pkg.published ? "bg-emerald-500" : "bg-muted-foreground/40"
                          }`}
                          title={pkg.published ? "Published" : "Draft"}
                        />
                        <span className="font-bold text-foreground truncate">{pkg.name}</span>
                        <span className="text-[11px] text-muted-foreground">({pkg.orders})</span>
                      </div>
                      <span className="font-black text-foreground tabular-nums shrink-0">
                        GH₵ {pkg.revGHS.toFixed(0)}
                      </span>
                    </div>
                    <div className="h-1.5 w-full rounded-full bg-section overflow-hidden">
                      <div
                        style={{ width: `${widthPct}%` }}
                        className="h-full rounded-full bg-emerald-500 transition-all duration-500"
                      />
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </div>

        {/* Recent Verified Transactions */}
        <div className="lg:col-span-7 rounded-2xl border border-border bg-card overflow-hidden shadow-xs flex flex-col">
          <div className="px-5 py-4 border-b border-border flex items-center justify-between">
            <div className="flex items-center gap-2">
              <CheckCircle2 size={15} className="text-emerald-500" />
              <h2 className="text-sm font-black text-foreground m-0">Recent Verified Payments</h2>
            </div>
            <Link
              to="/admin/payments"
              className="text-xs font-bold text-emerald-600 dark:text-emerald-400 hover:underline no-underline"
            >
              View Ledger →
            </Link>
          </div>

          <div className="divide-y divide-border">
            {recentPayments.length === 0 ? (
              <div className="py-12 text-center text-xs text-muted-foreground flex flex-col items-center gap-2">
                <Clock size={18} className="opacity-50" />
                <span>No verified payments recorded yet.</span>
              </div>
            ) : (
              recentPayments.map((tx) => (
                <div
                  key={tx.id}
                  className="px-5 py-3.5 flex items-center justify-between gap-3 hover:bg-section/30 transition-colors"
                >
                  <div className="flex items-center gap-3 min-w-0">
                    <div
                      className={`w-9 h-9 rounded-xl text-xs font-black flex items-center justify-center shrink-0 ${
                        tx.isNg
                          ? "bg-purple-500/15 text-purple-500"
                          : "bg-amber-500/15 text-amber-600 dark:text-amber-400"
                      }`}
                    >
                      {tx.initials}
                    </div>
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <span className="text-xs font-bold text-foreground truncate">{tx.name}</span>
                        <span
                          className={`px-1.5 py-0.5 rounded text-[10px] font-bold shrink-0 ${
                            tx.isNg
                              ? "bg-purple-500/15 text-purple-500"
                              : "bg-amber-500/15 text-amber-600 dark:text-amber-400"
                          }`}
                        >
                          {tx.isNg ? "🇳🇬 Bank" : "🇬🇭 Moolre"}
                        </span>
                      </div>
                      <p className="text-[11px] text-muted-foreground truncate m-0 mt-0.5">
                        {tx.pkgName} · {tx.date}
                      </p>
                    </div>
                  </div>

                  <div className="text-right shrink-0">
                    <div className="text-xs font-black text-foreground tabular-nums">{tx.amountText}</div>
                    <div className="text-[10px] font-semibold text-muted-foreground tabular-nums">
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
