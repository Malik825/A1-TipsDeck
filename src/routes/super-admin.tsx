import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useState, useEffect, useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import {
  ShieldCheck,
  Calendar,
  ChevronDown,
  Check,
  X,
  CreditCard,
  Zap,
  Search,
  Download,
  ArrowLeft,
  Lock,
  CheckCircle2,
  Clock,
  XCircle,
  Layers,
} from "lucide-react";
import { supabase } from "@/lib/supabase";
import { useAuth } from "@/lib/auth-context";
import {
  DropdownMenu,
  DropdownMenuTrigger,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
} from "@/components/ui/dropdown-menu";

const SUPER_ADMIN_EMAIL = "abdulmaliksuleman75@gmail.com";
const GHS_TO_NGN_RATE = 115;

export const Route = createFileRoute("/super-admin")({
  head: () => ({
    meta: [
      { title: "Super Admin Billing — A1-TIPSDECK" },
      { name: "robots", content: "noindex, nofollow" },
    ],
  }),
  component: SuperAdminPage,
});

type FilterMode = "billing_cycle" | "all" | "7d" | "month" | "custom";

interface BillingCycle {
  key: string; // YYYY-MM of the cycle start (10th of this month)
  start: Date; // 10th of startMonth 00:00:00
  endExclusive: Date; // 10th of nextMonth 00:00:00 (avoids double-counting the 10th)
  label: string; // e.g. "10 Nov – 10 Dec 2026"
  dueLabel: string; // e.g. "Due 10 Dec 2026"
  isCurrent: boolean;
}

function getCurrentCycleStartKey(now = new Date()): string {
  const year = now.getFullYear();
  const month = now.getMonth(); // 0-indexed
  const startDate = now.getDate() >= 10
    ? new Date(year, month, 10)
    : new Date(year, month - 1, 10);
  return `${startDate.getFullYear()}-${String(startDate.getMonth() + 1).padStart(2, "0")}`;
}

function buildBillingCycle(startKey: string, currentKey: string): BillingCycle {
  const [yStr, mStr] = startKey.split("-");
  const y = Number(yStr);
  const m = Number(mStr) - 1; // 0-indexed
  const start = new Date(y, m, 10, 0, 0, 0, 0);
  const endExclusive = new Date(y, m + 1, 10, 0, 0, 0, 0);

  const fmtShort = (d: Date) =>
    d.toLocaleDateString("en-GB", { day: "2-digit", month: "short" });
  const fmtFull = (d: Date) =>
    d.toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "numeric" });

  return {
    key: startKey,
    start,
    endExclusive,
    label: `${fmtShort(start)} – ${fmtFull(endExclusive)}`,
    dueLabel: `Due ${fmtFull(endExclusive)}`,
    isCurrent: startKey === currentKey,
  };
}

function isMoolrePayment(p: any): boolean {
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
  if (!p || isMoolrePayment(p)) return false;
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

function SuperAdminPage() {
  const { user, isLoading: authLoading } = useAuth();
  const navigate = useNavigate();

  const isSuperAdmin =
    Boolean(user?.email) &&
    user!.email!.toLowerCase().trim() === SUPER_ADMIN_EMAIL;

  useEffect(() => {
    if (!authLoading && !user) {
      navigate({ to: "/login" });
    }
  }, [authLoading, user, navigate]);

  const currentCycleKey = useMemo(() => getCurrentCycleStartKey(), []);
  const [filterMode, setFilterMode] = useState<FilterMode>("billing_cycle");
  const [selectedCycleKey, setSelectedCycleKey] = useState<string>(currentCycleKey);
  const [selectedMonth, setSelectedMonth] = useState<string>(() => {
    const now = new Date();
    return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}`;
  });
  const [customStartDate, setCustomStartDate] = useState<string>(() => {
    const d = new Date();
    d.setDate(d.getDate() - 30);
    return d.toISOString().slice(0, 10);
  });
  const [customEndDate, setCustomEndDate] = useState<string>(() =>
    new Date().toISOString().slice(0, 10)
  );
  const [countryFilter, setCountryFilter] = useState<"all" | "ghana" | "nigeria">("all");
  const [statusFilter, setStatusFilter] = useState<"approved" | "all" | "pending" | "rejected">("approved");
  const [search, setSearch] = useState("");
  const [currentPage, setCurrentPage] = useState(1);
  const [pageSize, setPageSize] = useState(20);

  // Reset to page 1 when any filter or page size changes
  useEffect(() => {
    setCurrentPage(1);
  }, [filterMode, selectedCycleKey, selectedMonth, customStartDate, customEndDate, countryFilter, statusFilter, search, pageSize]);

  // Fetch payments (only when authorized super-admin)
  const { data: payments = [], isLoading: paymentsLoading } = useQuery({
    queryKey: ["super_admin_payments"],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("manual_payments")
        .select("*")
        .order("created_at", { ascending: false });
      if (error) throw error;
      return data || [];
    },
    enabled: isSuperAdmin,
  });

  const { data: profiles = [] } = useQuery({
    queryKey: ["super_admin_profiles"],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("profiles")
        .select("id, email, username");
      if (error) return [];
      return data || [];
    },
    enabled: isSuperAdmin,
  });

  const { data: vipPackages = [] } = useQuery({
    queryKey: ["super_admin_packages"],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("secure_vip_packages")
        .select("id, name, price");
      if (error) return [];
      return data || [];
    },
    enabled: isSuperAdmin,
  });

  // Build available 10th-to-10th billing cycles (past 12 cycles + any cycle found in DB)
  const billingCycles = useMemo(() => {
    const keys = new Set<string>();
    const now = new Date();
    const [curY, curM] = currentCycleKey.split("-").map(Number);
    for (let i = 0; i < 12; i++) {
      const d = new Date(curY, curM - 1 - i, 10);
      keys.add(`${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`);
    }
    for (const p of payments as any[]) {
      if (!p?.created_at) continue;
      const d = new Date(p.created_at);
      if (!isNaN(d.getTime())) {
        keys.add(getCurrentCycleStartKey(d));
      }
    }
    return Array.from(keys)
      .sort((a, b) => b.localeCompare(a))
      .map((k) => buildBillingCycle(k, currentCycleKey));
  }, [payments, currentCycleKey]);

  const availableMonths = useMemo(() => {
    const keys = new Set<string>();
    const now = new Date();
    for (let i = 0; i < 12; i++) {
      const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
      keys.add(`${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`);
    }
    for (const p of payments as any[]) {
      if (!p?.created_at) continue;
      const d = new Date(p.created_at);
      if (!isNaN(d.getTime())) {
        keys.add(`${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`);
      }
    }
    return Array.from(keys)
      .sort((a, b) => b.localeCompare(a))
      .map((key) => {
        const [yStr, mStr] = key.split("-");
        const d = new Date(Number(yStr), Number(mStr) - 1, 1);
        return {
          key,
          label: d.toLocaleDateString("en-GB", { month: "long", year: "numeric" }),
        };
      });
  }, [payments]);

  const activeCycle = useMemo(
    () =>
      billingCycles.find((c) => c.key === selectedCycleKey) ||
      buildBillingCycle(selectedCycleKey, currentCycleKey),
    [billingCycles, selectedCycleKey, currentCycleKey]
  );

  const matchesDate = (dateStr?: string | null): boolean => {
    if (filterMode === "all") return true;
    if (!dateStr) return false;
    const d = new Date(dateStr);
    if (isNaN(d.getTime())) return false;

    if (filterMode === "billing_cycle") {
      return d.getTime() >= activeCycle.start.getTime() && d.getTime() < activeCycle.endExclusive.getTime();
    }

    if (filterMode === "7d") {
      const cutoff = new Date();
      cutoff.setHours(0, 0, 0, 0);
      cutoff.setDate(cutoff.getDate() - 6);
      return d.getTime() >= cutoff.getTime();
    }

    if (filterMode === "month") {
      const [yStr, mStr] = selectedMonth.split("-");
      return d.getFullYear() === Number(yStr) && d.getMonth() === Number(mStr) - 1;
    }

    if (filterMode === "custom") {
      if (customStartDate) {
        const start = new Date(`${customStartDate}T00:00:00`);
        if (!isNaN(start.getTime()) && d.getTime() < start.getTime()) return false;
      }
      if (customEndDate) {
        const end = new Date(`${customEndDate}T23:59:59.999`);
        if (!isNaN(end.getTime()) && d.getTime() > end.getTime()) return false;
      }
      return true;
    }

    return true;
  };

  const activePeriodLabel = useMemo(() => {
    if (filterMode === "billing_cycle") return `Cycle: ${activeCycle.label}`;
    if (filterMode === "all") return "All Time";
    if (filterMode === "7d") return "Last 7 Days";
    if (filterMode === "month") {
      return availableMonths.find((m) => m.key === selectedMonth)?.label || selectedMonth;
    }
    const fmt = (s: string) => {
      const d = new Date(`${s}T00:00:00`);
      return isNaN(d.getTime()) ? s : d.toLocaleDateString("en-GB", { day: "2-digit", month: "short" });
    };
    if (customStartDate && customEndDate) return `${fmt(customStartDate)} – ${fmt(customEndDate)}`;
    if (customStartDate) return `From ${fmt(customStartDate)}`;
    if (customEndDate) return `Until ${fmt(customEndDate)}`;
    return "Custom Range";
  }, [filterMode, activeCycle, availableMonths, selectedMonth, customStartDate, customEndDate]);

  // Filter all real (non-test) payments by period
  const periodPayments = useMemo(() => {
    return (payments as any[]).filter((p) => {
      const tx = (p.transaction_id || "").toLowerCase();
      if (tx.startsWith("test_")) return false;
      if (p.package_id === "recovery" || String(p.reference_code || "").startsWith("RECOVERY-")) return false;
      return matchesDate(p.created_at);
    });
  }, [payments, filterMode, activeCycle, selectedMonth, customStartDate, customEndDate]);

  const ghanaApproved = periodPayments.filter((p) => isMoolrePayment(p) && p.status === "approved");
  const nigeriaApproved = periodPayments.filter((p) => isNigerianPayment(p) && p.status === "approved");

  const ghanaRevenueGHS = ghanaApproved.reduce((sum, p) => {
    const amt = Number(p.amount || 0);
    return sum + (amt < 5000 ? amt : 0);
  }, 0);

  const nigeriaRevenueNGN = nigeriaApproved.reduce((sum, p) => sum + Number(p.amount || 0), 0);
  const nigeriaRevenueGHS = nigeriaRevenueNGN / GHS_TO_NGN_RATE;

  const combinedRevenueGHS = ghanaRevenueGHS + nigeriaRevenueGHS;
  const combinedRevenueNGN = Math.ceil(ghanaRevenueGHS * GHS_TO_NGN_RATE) + nigeriaRevenueNGN;
  const totalApprovedCount = ghanaApproved.length + nigeriaApproved.length;
  const totalPendingCount = periodPayments.filter((p) => p.status === "pending").length;

  // Filtered table rows
  const tableRows = useMemo(() => {
    return periodPayments.filter((p) => {
      if (countryFilter === "ghana" && !isMoolrePayment(p)) return false;
      if (countryFilter === "nigeria" && !isNigerianPayment(p)) return false;
      if (statusFilter !== "all" && p.status !== statusFilter) return false;
      if (!search.trim()) return true;

      const term = search.toLowerCase();
      const profile = (profiles as any[]).find((u) => u.id === p.user_id);
      const pkg = (vipPackages as any[]).find((pk) => pk.id === p.package_id);
      return (
        String(p.reference_code || "").toLowerCase().includes(term) ||
        String(p.transaction_id || "").toLowerCase().includes(term) ||
        String(p.sender_name || "").toLowerCase().includes(term) ||
        String(p.sender_phone || "").toLowerCase().includes(term) ||
        String(profile?.email || "").toLowerCase().includes(term) ||
        String(pkg?.name || p.package_id || "").toLowerCase().includes(term)
      );
    });
  }, [periodPayments, countryFilter, statusFilter, search, profiles, vipPackages]);

  const totalPages = Math.max(1, Math.ceil(tableRows.length / pageSize));
  const safePage = Math.min(currentPage, totalPages);
  const paginatedRows = useMemo(() => {
    const start = (safePage - 1) * pageSize;
    return tableRows.slice(start, start + pageSize);
  }, [tableRows, safePage, pageSize]);

  const exportCsv = () => {
    const headers = ["Date", "Country", "Customer", "Package", "Currency", "Amount", "GHS_Equivalent", "Reference", "Status"];
    const lines = tableRows.map((p: any) => {
      const isNg = isNigerianPayment(p);
      const profile = (profiles as any[]).find((u) => u.id === p.user_id);
      const pkg = (vipPackages as any[]).find((pk) => pk.id === p.package_id);
      const amt = Number(p.amount || 0);
      const ghsEq = isNg ? (amt / GHS_TO_NGN_RATE).toFixed(2) : amt.toFixed(2);
      const cols = [
        p.created_at ? new Date(p.created_at).toISOString() : "",
        isNg ? "Nigeria" : "Ghana",
        profile?.email || p.sender_name || p.user_id || "",
        pkg?.name || p.package_id || "",
        isNg ? "NGN" : "GHS",
        amt.toFixed(2),
        ghsEq,
        p.reference_code || "",
        p.status || "",
      ];
      return cols.map((v) => `"${String(v).replace(/"/g, '""')}"`).join(",");
    });
    const csv = [headers.join(","), ...lines].join("\n");
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `a1-billing-${filterMode === "billing_cycle" ? activeCycle.key : filterMode}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  // Loading state
  if (authLoading) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-background text-muted-foreground text-sm font-semibold">
        Verifying Super Admin clearance…
      </div>
    );
  }

  // Strictly block anyone other than abdulmaliksuleman75@gmail.com
  if (!user || !isSuperAdmin) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-background p-6">
        <div className="max-w-md w-full bg-card border border-border rounded-2xl p-8 text-center space-y-4 shadow-lg">
          <div className="w-14 h-14 rounded-2xl bg-destructive/15 text-destructive flex items-center justify-center mx-auto">
            <Lock size={26} />
          </div>
          <h1 className="text-xl font-black text-foreground">Super Admin Only</h1>
          <p className="text-sm text-muted-foreground leading-relaxed">
            This financial billing console is restricted to the authorized Super Admin account.
          </p>
          <div className="pt-2 flex items-center justify-center gap-3">
            <Link
              to="/dashboard"
              className="px-4 py-2.5 rounded-xl bg-foreground text-background text-xs font-bold no-underline hover:opacity-90 transition-opacity"
            >
              Back to Dashboard
            </Link>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-background text-foreground">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-6 sm:py-8 space-y-6">
        {/* Top Bar */}
        <div className="flex flex-wrap items-center justify-between gap-4 border-b border-border pb-5">
          <div className="space-y-1">
            <div className="flex items-center gap-2">
              <Link
                to="/admin"
                className="inline-flex items-center gap-1.5 text-xs font-bold text-muted-foreground hover:text-foreground no-underline transition-colors"
              >
                <ArrowLeft size={14} /> Admin Dashboard
              </Link>
              <span className="text-muted-foreground/50">·</span>
              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-black uppercase tracking-wider bg-emerald-500/15 text-emerald-500 border border-emerald-500/30">
                <ShieldCheck size={11} /> Super Admin
              </span>
            </div>
            <h1 className="text-2xl font-black tracking-tight text-foreground">
              Maintenance Billing & Revenue Console
            </h1>
            <p className="text-xs text-muted-foreground">
              Track verified collections per <span className="font-bold text-foreground">10th-to-10th billing cycle</span>, calendar month, or custom range. Signed in as <span className="font-mono font-semibold text-foreground">{user.email}</span>.
            </p>
          </div>

          {/* Billing Period Dropdown + Export */}
          <div className="flex flex-wrap items-center gap-2">
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <button
                  type="button"
                  className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl border border-emerald-500/40 bg-emerald-500/10 hover:bg-emerald-500/20 text-foreground text-xs font-black transition-all cursor-pointer shadow-xs"
                >
                  <Calendar size={14} className="text-emerald-500" />
                  <span>{activePeriodLabel}</span>
                  <ChevronDown size={14} className="opacity-70" />
                </button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="w-72 max-h-96 overflow-y-auto">
                <div className="px-2 py-1.5 text-[10px] font-black uppercase tracking-wider text-emerald-600 dark:text-emerald-400">
                  Billing Cycles (Due 10th of Month)
                </div>
                {billingCycles.map((cycle) => (
                  <DropdownMenuItem
                    key={cycle.key}
                    onClick={() => {
                      setSelectedCycleKey(cycle.key);
                      setFilterMode("billing_cycle");
                    }}
                    className="flex items-center justify-between cursor-pointer text-xs font-semibold py-2"
                  >
                    <div className="flex flex-col">
                      <span className="font-bold">{cycle.label}</span>
                      <span className="text-[10px] text-muted-foreground">
                        {cycle.isCurrent ? `Current Cycle · ${cycle.dueLabel}` : cycle.dueLabel}
                      </span>
                    </div>
                    {filterMode === "billing_cycle" && selectedCycleKey === cycle.key && (
                      <Check size={14} className="text-emerald-500 shrink-0" />
                    )}
                  </DropdownMenuItem>
                ))}

                <DropdownMenuSeparator />
                <div className="px-2 py-1 text-[10px] font-bold uppercase tracking-wider text-muted-foreground">
                  Quick Ranges
                </div>
                <DropdownMenuItem
                  onClick={() => setFilterMode("7d")}
                  className="flex items-center justify-between cursor-pointer text-xs font-semibold"
                >
                  <span>Last 7 Days</span>
                  {filterMode === "7d" && <Check size={13} className="text-primary" />}
                </DropdownMenuItem>
                <DropdownMenuItem
                  onClick={() => setFilterMode("all")}
                  className="flex items-center justify-between cursor-pointer text-xs font-semibold"
                >
                  <span>All Time</span>
                  {filterMode === "all" && <Check size={13} className="text-primary" />}
                </DropdownMenuItem>
                <DropdownMenuItem
                  onClick={() => setFilterMode("custom")}
                  className="flex items-center justify-between cursor-pointer text-xs font-semibold"
                >
                  <span>Custom Date Range</span>
                  {filterMode === "custom" && <Check size={13} className="text-primary" />}
                </DropdownMenuItem>

                <DropdownMenuSeparator />
                <div className="px-2 py-1 text-[10px] font-bold uppercase tracking-wider text-muted-foreground">
                  Calendar Months
                </div>
                {availableMonths.map((m) => (
                  <DropdownMenuItem
                    key={m.key}
                    onClick={() => {
                      setSelectedMonth(m.key);
                      setFilterMode("month");
                    }}
                    className="flex items-center justify-between cursor-pointer text-xs font-semibold"
                  >
                    <span>{m.label}</span>
                    {filterMode === "month" && selectedMonth === m.key && (
                      <Check size={13} className="text-primary" />
                    )}
                  </DropdownMenuItem>
                ))}
              </DropdownMenuContent>
            </DropdownMenu>

            {filterMode === "custom" && (
              <div className="flex items-center gap-1.5 bg-card border border-border rounded-xl px-2.5 py-2 shadow-xs">
                <input
                  type="date"
                  value={customStartDate}
                  onChange={(e) => setCustomStartDate(e.target.value)}
                  className="bg-transparent text-foreground text-xs font-semibold focus:outline-none"
                />
                <span className="text-[11px] font-bold text-muted-foreground">to</span>
                <input
                  type="date"
                  value={customEndDate}
                  onChange={(e) => setCustomEndDate(e.target.value)}
                  className="bg-transparent text-foreground text-xs font-semibold focus:outline-none"
                />
              </div>
            )}

            <button
              type="button"
              onClick={exportCsv}
              className="inline-flex items-center gap-1.5 px-3.5 py-2.5 rounded-xl border border-border bg-card hover:bg-section text-foreground text-xs font-bold transition-colors cursor-pointer shadow-xs"
            >
              <Download size={13} /> Export CSV
            </button>
          </div>
        </div>

        {/* Active Billing Cycle Banner */}
        {filterMode === "billing_cycle" && (
          <div className="p-4 rounded-xl bg-emerald-500/10 border border-emerald-500/30 flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-3">
              <div className="w-9 h-9 rounded-xl bg-emerald-500/20 text-emerald-500 flex items-center justify-center shrink-0">
                <Layers size={18} />
              </div>
              <div>
                <p className="text-xs font-black text-foreground">
                  Billing Window: {activeCycle.label}{" "}
                  {activeCycle.isCurrent && (
                    <span className="ml-1.5 px-2 py-0.5 rounded-full text-[10px] bg-emerald-500 text-white font-black">
                      CURRENT
                    </span>
                  )}
                </p>
                <p className="text-[11px] text-muted-foreground mt-0.5">
                  Includes all verified payments from{" "}
                  <span className="font-semibold text-foreground">
                    {activeCycle.start.toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "numeric" })} 00:00
                  </span>{" "}
                  up to{" "}
                  <span className="font-semibold text-foreground">
                    {activeCycle.endExclusive.toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "numeric" })} 00:00
                  </span>{" "}
                  ({activeCycle.dueLabel}).
                </p>
              </div>
            </div>
            <div className="text-right">
              <p className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground">
                Combined Cycle Total
              </p>
              <p className="text-xl font-black text-emerald-600 dark:text-emerald-400">
                GH₵ {combinedRevenueGHS.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
              </p>
            </div>
          </div>
        )}

        {/* 4 Executive Summary Cards */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          <div className="bg-card p-5 rounded-xl border border-emerald-500/30 flex items-center justify-between shadow-xs">
            <div>
              <p className="text-[11px] font-bold uppercase tracking-wider text-muted-foreground">
                Combined Revenue
              </p>
              <h3 className="text-2xl font-black text-foreground mt-1">
                GH₵ {combinedRevenueGHS.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
              </h3>
              <p className="text-xs font-bold text-emerald-600 dark:text-emerald-400 mt-0.5">
                ≈ ₦{combinedRevenueNGN.toLocaleString()} NGN
              </p>
            </div>
            <div className="w-10 h-10 rounded-xl bg-emerald-500/15 text-emerald-500 flex items-center justify-center shrink-0">
              <CreditCard size={18} />
            </div>
          </div>

          <div className="bg-card p-5 rounded-xl border border-border flex items-center justify-between shadow-xs">
            <div>
              <p className="text-[11px] font-bold uppercase tracking-wider text-muted-foreground">
                🇬🇭 Ghana (Moolre)
              </p>
              <h3 className="text-2xl font-black text-foreground mt-1">
                GH₵ {ghanaRevenueGHS.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
              </h3>
              <p className="text-xs text-amber-600 dark:text-amber-400 font-semibold mt-0.5">
                {ghanaApproved.length} verified MoMo orders
              </p>
            </div>
            <div className="w-10 h-10 rounded-xl bg-amber-500/15 text-amber-500 flex items-center justify-center shrink-0">
              <Zap size={18} />
            </div>
          </div>

          <div className="bg-card p-5 rounded-xl border border-border flex items-center justify-between shadow-xs">
            <div>
              <p className="text-[11px] font-bold uppercase tracking-wider text-muted-foreground">
                🇳🇬 Nigeria (Bank)
              </p>
              <h3 className="text-2xl font-black text-foreground mt-1">
                ₦{nigeriaRevenueNGN.toLocaleString()}
              </h3>
              <p className="text-xs text-purple-500 font-semibold mt-0.5">
                ≈ GH₵ {nigeriaRevenueGHS.toFixed(2)} ({nigeriaApproved.length} slips)
              </p>
            </div>
            <div className="w-10 h-10 rounded-xl bg-purple-500/15 text-purple-500 flex items-center justify-center shrink-0">
              <CreditCard size={18} />
            </div>
          </div>

          <div className="bg-card p-5 rounded-xl border border-border flex items-center justify-between shadow-xs">
            <div>
              <p className="text-[11px] font-bold uppercase tracking-wider text-muted-foreground">
                Verified Orders
              </p>
              <h3 className="text-2xl font-black text-foreground mt-1">
                {totalApprovedCount}
              </h3>
              <p className="text-xs text-muted-foreground font-semibold mt-0.5">
                {totalPendingCount} pending in period
              </p>
            </div>
            <div className="w-10 h-10 rounded-xl bg-blue-500/15 text-blue-500 flex items-center justify-center shrink-0">
              <CheckCircle2 size={18} />
            </div>
          </div>
        </div>

        {/* Period Transactions Table */}
        <div className="rounded-xl border border-border bg-card overflow-hidden shadow-sm">
          <div className="p-4 border-b border-border flex flex-wrap items-center justify-between gap-3 bg-section/40">
            <div className="flex flex-wrap items-center gap-2">
              {/* Country Filter */}
              <div className="flex gap-1 bg-background p-0.5 rounded-lg border border-border">
                {(
                  [
                    { id: "all", label: "All" },
                    { id: "ghana", label: "🇬🇭 Ghana" },
                    { id: "nigeria", label: "🇳🇬 Nigeria" },
                  ] as const
                ).map((c) => (
                  <button
                    key={c.id}
                    type="button"
                    onClick={() => setCountryFilter(c.id)}
                    className={`px-3 py-1 text-xs font-bold rounded-md cursor-pointer border-none transition-all ${
                      countryFilter === c.id
                        ? "bg-foreground text-background shadow-xs"
                        : "text-muted-foreground hover:text-foreground bg-transparent"
                    }`}
                  >
                    {c.label}
                  </button>
                ))}
              </div>

              {/* Status Filter */}
              <div className="flex gap-1 bg-background p-0.5 rounded-lg border border-border">
                {(["approved", "all", "pending", "rejected"] as const).map((s) => (
                  <button
                    key={s}
                    type="button"
                    onClick={() => setStatusFilter(s)}
                    className={`px-3 py-1 text-xs font-bold capitalize rounded-md cursor-pointer border-none transition-all ${
                      statusFilter === s
                        ? "bg-foreground text-background shadow-xs"
                        : "text-muted-foreground hover:text-foreground bg-transparent"
                    }`}
                  >
                    {s}
                  </button>
                ))}
              </div>
            </div>

            {/* Search */}
            <div className="relative">
              <Search size={13} className="absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground" />
              <input
                type="text"
                placeholder="Search customer, ref, package…"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                className="pl-8 pr-3 py-1.5 rounded-lg border border-border bg-background text-xs text-foreground focus:outline-none focus:ring-1 focus:ring-primary w-60"
              />
              {search && (
                <button
                  type="button"
                  onClick={() => setSearch("")}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground bg-transparent border-none cursor-pointer p-0"
                >
                  <X size={12} />
                </button>
              )}
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-border text-[11px] font-bold uppercase tracking-wider text-muted-foreground bg-section/20">
                  <th className="py-3 px-4">Date</th>
                  <th className="py-3 px-4">Channel</th>
                  <th className="py-3 px-4">Customer</th>
                  <th className="py-3 px-4">Package</th>
                  <th className="py-3 px-4">Amount</th>
                  <th className="py-3 px-4">Reference</th>
                  <th className="py-3 px-4 text-right">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border text-xs">
                {paymentsLoading ? (
                  <tr>
                    <td colSpan={7} className="py-10 text-center text-muted-foreground">
                      Loading billing records…
                    </td>
                  </tr>
                ) : tableRows.length === 0 ? (
                  <tr>
                    <td colSpan={7} className="py-10 text-center text-muted-foreground">
                      No transactions found for <span className="font-bold text-foreground">{activePeriodLabel}</span>.
                    </td>
                  </tr>
                ) : (
                  paginatedRows.map((p: any) => {
                    const isNg = isNigerianPayment(p);
                    const profile = (profiles as any[]).find((u) => u.id === p.user_id);
                    const pkg = (vipPackages as any[]).find((pk) => pk.id === p.package_id);
                    const amt = Number(p.amount || 0);
                    return (
                      <tr key={p.id} className="hover:bg-section/30 transition-colors">
                        <td className="py-3 px-4 whitespace-nowrap font-mono text-[11px] text-muted-foreground">
                          {p.created_at
                            ? new Date(p.created_at).toLocaleString("en-GB", {
                                day: "2-digit",
                                month: "short",
                                year: "2-digit",
                                hour: "2-digit",
                                minute: "2-digit",
                              })
                            : "—"}
                        </td>
                        <td className="py-3 px-4 whitespace-nowrap">
                          {isNg ? (
                            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[10px] font-bold bg-purple-500/15 text-purple-500">
                              🇳🇬 Nigeria Bank
                            </span>
                          ) : (
                            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[10px] font-bold bg-amber-500/15 text-amber-600 dark:text-amber-400">
                              🇬🇭 Ghana Moolre
                            </span>
                          )}
                        </td>
                        <td className="py-3 px-4">
                          <div className="font-bold text-foreground truncate max-w-[200px]">
                            {p.sender_name || profile?.username || "Customer"}
                          </div>
                          <div className="text-[11px] text-muted-foreground truncate max-w-[200px]">
                            {profile?.email || p.sender_phone || "—"}
                          </div>
                        </td>
                        <td className="py-3 px-4 font-semibold text-foreground whitespace-nowrap">
                          {pkg?.name || p.package_id || "—"}
                        </td>
                        <td className="py-3 px-4 whitespace-nowrap">
                          <div className="font-black text-foreground">
                            {isNg ? `₦${amt.toLocaleString()}` : `GH₵ ${amt.toFixed(2)}`}
                          </div>
                          {isNg && (
                            <div className="text-[10px] text-muted-foreground">
                              ≈ GH₵ {(amt / GHS_TO_NGN_RATE).toFixed(2)}
                            </div>
                          )}
                        </td>
                        <td className="py-3 px-4 font-mono text-[11px] text-muted-foreground">
                          {p.reference_code || "—"}
                        </td>
                        <td className="py-3 px-4 text-right whitespace-nowrap">
                          {p.status === "approved" ? (
                            <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[10px] font-bold bg-emerald-500/15 text-emerald-500">
                              <CheckCircle2 size={11} /> Approved
                            </span>
                          ) : p.status === "pending" ? (
                            <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[10px] font-bold bg-amber-500/15 text-amber-500">
                              <Clock size={11} /> Pending
                            </span>
                          ) : (
                            <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[10px] font-bold bg-destructive/15 text-destructive">
                              <XCircle size={11} /> Rejected
                            </span>
                          )}
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>

          {/* Pagination Footer */}
          {tableRows.length > 0 && (
            <div className="px-4 py-3 border-t border-border bg-section/20 flex flex-wrap items-center justify-between gap-3 text-xs">
              <div className="flex items-center gap-3 text-muted-foreground font-medium">
                <span>
                  Showing{" "}
                  <strong className="text-foreground">
                    {(safePage - 1) * pageSize + 1}–{Math.min(safePage * pageSize, tableRows.length)}
                  </strong>{" "}
                  of <strong className="text-foreground">{tableRows.length}</strong>
                </span>
                <select
                  value={pageSize}
                  onChange={(e) => setPageSize(Number(e.target.value))}
                  aria-label="Rows per page"
                  className="px-2 py-1 rounded-lg border border-border bg-background text-foreground text-xs font-bold focus:outline-none cursor-pointer"
                >
                  {[15, 20, 50, 100].map((size) => (
                    <option key={size} value={size}>
                      {size} / page
                    </option>
                  ))}
                </select>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={safePage <= 1}
                  onClick={() => setCurrentPage((p) => Math.max(1, p - 1))}
                  className="px-3 py-1.5 rounded-lg border border-border bg-background hover:bg-section text-foreground font-bold disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer transition-colors"
                >
                  Previous
                </button>
                <span className="px-2 font-bold text-foreground">
                  Page {safePage} / {totalPages}
                </span>
                <button
                  type="button"
                  disabled={safePage >= totalPages}
                  onClick={() => setCurrentPage((p) => Math.min(totalPages, p + 1))}
                  className="px-3 py-1.5 rounded-lg border border-border bg-background hover:bg-section text-foreground font-bold disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer transition-colors"
                >
                  Next
                </button>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
