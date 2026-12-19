import { createFileRoute, useNavigate, Link } from "@tanstack/react-router";
import { useState, useEffect } from "react";
import { SiteHeader } from "@/components/site-header";
import { SiteFooter } from "@/components/site-footer";
import { supabase } from "@/lib/supabase";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { useAuth } from "@/lib/auth-context";
import { Lock, ShoppingCart, Check, Crown, Gift, ArrowRight, Clock, Sparkles, Star, Zap, BadgeCheck, CalendarDays, Repeat } from "lucide-react";
import { PAYSTACK_ENABLED, paystackPay } from "@/lib/paystack";
import { hasUserPurchasedPackage } from "@/lib/ticket-utils";

export const Route = createFileRoute("/vip")({
  head: () => ({
    meta: [
      { title: "VIP Football Packages & SportyBet Booking Codes — A1-TIPSDECK" },
      { name: "description", content: "Unlock daily VIP, VVIP, and Supreme VVIP football predictions with verified SportyBet booking codes. Instant Mobile Money & bank transfer." },
      { property: "og:title", content: "VIP Football Packages — A1-TIPSDECK" },
      { property: "og:description", content: "Daily VIP & VVIP football tips with ready-to-copy SportyBet booking codes." },
      { property: "og:url", content: "https://www.a1-tipsdeck.com/vip" },
    ],
    links: [{ rel: "canonical", href: "https://www.a1-tipsdeck.com/vip" }],
  }),
  component: VipPage,
});

function VipPage() {
  const { user } = useAuth();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [initializingPkg, setInitializingPkg] = useState<string | null>(null);
  const [nowMs, setNowMs] = useState<number>(() => Date.now());

  // 1-second live tick for kickoff countdowns
  useEffect(() => {
    const id = setInterval(() => setNowMs(Date.now()), 1000);
    return () => clearInterval(id);
  }, []);

  const parseFixtureKickoffMs = (fix: any): number | null => {
    if (!fix?.match_date_iso) return null;
    const datePart = String(fix.match_date_iso).slice(0, 10);
    const timeRaw = String(fix.match_time || "").trim();
    if (!timeRaw) return null;
    const match24 = timeRaw.match(/^(\d{1,2}):(\d{2})/);
    if (!match24) return null;
    let hours = Number(match24[1]);
    const mins = Number(match24[2]);
    const lower = timeRaw.toLowerCase();
    if (lower.includes("pm") && hours < 12) hours += 12;
    if (lower.includes("am") && hours === 12) hours = 0;
    const iso = `${datePart}T${String(hours).padStart(2, "0")}:${String(mins).padStart(2, "0")}:00`;
    const ts = new Date(iso).getTime();
    return isNaN(ts) ? null : ts;
  };

  const getPackageCutoffMs = (pkg: any, sels: any[]): number | null => {
    let earliest: number | null = null;
    for (const sel of sels) {
      const fix = resolveFixture(sel);
      const ts = parseFixtureKickoffMs(fix);
      if (ts !== null && (earliest === null || ts < earliest)) {
        earliest = ts;
      }
    }
    if (earliest !== null) return earliest;
    if (pkg?.expires_at) {
      const ts = new Date(pkg.expires_at).getTime();
      if (!isNaN(ts)) return ts;
    }
    return null;
  };

  const formatCountdown = (msRemaining: number): string => {
    const totalSec = Math.max(0, Math.floor(msRemaining / 1000));
    const days = Math.floor(totalSec / 86400);
    const hrs = Math.floor((totalSec % 86400) / 3600);
    const mins = Math.floor((totalSec % 3600) / 60);
    const secs = totalSec % 60;
    const pad = (n: number) => String(n).padStart(2, "0");
    if (days > 0) return `${days}d ${pad(hrs)}h ${pad(mins)}m`;
    if (hrs > 0) return `${hrs}h ${pad(mins)}m ${pad(secs)}s`;
    return `${pad(mins)}m ${pad(secs)}s`;
  };

  const { data: adminSettings } = useQuery({
    queryKey: ["public_admin_settings"],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("admin_settings")
        .select("payment_gateway, paystack_public_key, kora_public_key")
        .eq("id", 1)
        .maybeSingle();
      if (error && error.code !== "PGRST116") return null;
      return data;
    },
  });

  const { data: userPendingPayments = [] } = useQuery({
    queryKey: ["user_manual_payments", user?.id],
    queryFn: async () => {
      if (!user) return [];
      const { data, error } = await supabase
        .from("manual_payments")
        .select("*")
        .eq("user_id", user.id)
        .eq("status", "pending");
      if (error) return [];
      return data || [];
    },
    enabled: !!user,
  });

  const hasPendingPayment = (pkgId: string) => {
    return userPendingPayments.some((p: any) => p.package_id === pkgId);
  };

  const { data: vipPackages = [], isLoading } = useQuery({
    queryKey: ["public_vip_packages"],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("secure_vip_packages")
        .select("id, name, price, availability_status, result_status, booking_code, combined_odds, expires_at, updated_at")
        .in("availability_status", ["available", "sold_out", "expired"])
        .neq("id", "recovery")
        .order("id");
      if (error) throw error;
      // Exclude recovery and subscription virtual packages from the regular grid
      return (data || []).filter((p: any) => p.id !== "recovery" && !p.id.startsWith("sub_"));
    },
  });

  // Fetch user's active subscriptions
  const { data: userSubscriptions = [] } = useQuery({
    queryKey: ["user_subscriptions", user?.id],
    queryFn: async () => {
      if (!user) return [];
      const { data, error } = await supabase
        .from("subscriptions")
        .select("*")
        .eq("user_id", user.id)
        .order("created_at", { ascending: false });
      if (error) return [];
      return data || [];
    },
    enabled: !!user,
  });

  // If user already has an active All-Access VIP pass, redirect them to dashboard
  const activeAllAccess = userSubscriptions.find(
    (s: any) =>
      s.status === "active" &&
      s.subscription_type === "all_access" &&
      s.expires_at &&
      new Date(s.expires_at) > new Date()
  );

  useEffect(() => {
    if (activeAllAccess) {
      toast.info("Your All-Access VIP Pass is active! All games and booking codes are unlocked on your dashboard.");
      navigate({ to: "/dashboard" });
    }
  }, [activeAllAccess, navigate]);

  const { data: vipSelections = [] } = useQuery({
    queryKey: ["vip_package_fixtures"],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("vip_package_fixtures")
        .select(`
          id, package_id, fixture_id, prediction, odds, result_status,
          fixtures (id, home_team, away_team, competition, match_time, match_date_iso)
        `);
      if (error) throw error;
      return data || [];
    },
  });

  // Fallback: fetch all fixtures separately so we can resolve by fixture_id
  // if the PostgREST join doesn't return embedded data
  const { data: allFixtures = [] } = useQuery({
    queryKey: ["fixtures"],
    queryFn: async () => {
      const { data, error } = await supabase.from("fixtures").select("*").limit(10000);
      if (error) throw error;
      return data || [];
    },
  });

  const { data: userTickets = [] } = useQuery({
    queryKey: ["user_tickets", user?.id],
    queryFn: async () => {
      if (!user) return [];
      const { data, error } = await supabase.from("user_tickets").select("*").eq("user_id", user.id);
      if (error) throw error;
      return data || [];
    },
    enabled: !!user,
  });

  // Resolve fixture data: prefer the joined record, fall back to separate query
  const resolveFixture = (sel: any) =>
    sel.fixtures ?? allFixtures.find((f: any) => f.id === sel.fixture_id) ?? null;

  const hasPurchased = (pkgId: string) => {
    // 1. Check active VIP monthly subscription covering this package
    const now = new Date();
    const hasActiveSub = userSubscriptions.some((s: any) => {
      if (s.status !== "active") return false;
      if (s.expires_at && new Date(s.expires_at) < now) return false;
      const t = s.subscription_type;
      if (t === "all_access") return true;
      if (t === pkgId || t === `sub_${pkgId}`) return true;
      if ((t === "vip_combo" || t === "silver") && (pkgId === "vip_1" || pkgId === "vip_2")) return true;
      if ((t === "vvip_combo" || t === "gold") && (pkgId === "vvip_1" || pkgId === "vvip_2")) return true;
      if ((t === "supreme_vvip" || t === "supreme" || t === "platinum") && pkgId === "supreme_vvip") return true;
      return false;
    });
    if (hasActiveSub) return true;

    // 2. Individual ticket check
    const pkg = vipPackages.find((p) => p.id === pkgId);
    return pkg ? hasUserPurchasedPackage(userTickets, pkg) : false;
  };

  const buyMutation = useMutation({
    mutationFn: async ({ packageId, reference }: { packageId: string; reference?: string }) => {
      if (!user) throw new Error("Not logged in");
      const pkg = vipPackages.find(p => p.id === packageId);
      const pkgSels = vipSelections.filter(s => s.package_id === packageId);
      const snapshot = pkgSels.map(sel => {
        const fix = resolveFixture(sel);
        return {
          id: sel.id,
          fixture_id: sel.fixture_id,
          match: fix ? `${fix.home_team} vs ${fix.away_team}` : sel.fixture_id,
          competition: fix?.competition || "",
          match_time: fix?.match_time || "",
          match_date: fix?.match_date_iso || "",
          prediction: sel.prediction,
        };
      });

      const ticketPayload: any = {
        id: `ticket_${Date.now()}`,
        package_id: packageId,
        user_id: user.id,
        payment_ref: reference,
        booking_code: pkg?.booking_code || null,
        snapshot: snapshot.length > 0 ? snapshot : null,
        amount_paid: Number(pkg?.price || 0),
      };

      const { error } = await supabase.from("user_tickets").insert(ticketPayload);
      if (error) {
        if (error.message?.includes("column")) {
          const { error: fallbackError } = await supabase.from("user_tickets").insert({
            id: ticketPayload.id,
            package_id: packageId,
            user_id: user.id,
            payment_ref: reference,
          });
          if (fallbackError) throw fallbackError;
        } else {
          throw error;
        }
      }
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["user_tickets"] });
      toast.success("Payment successful! Redirecting to your dashboard...");
      setTimeout(() => navigate({ to: "/dashboard" }), 1500);
    },
    onError: (err: any) => toast.error(err.message || "Purchase failed."),
  });

  const handleBuy = async (pkgId: string) => {
    if (!user) {
      toast.error("Please log in to secure this package.");
      navigate({ to: "/login" });
      return;
    }
    
    const pkg = vipPackages.find(p => p.id === pkgId);
    if (!pkg) return;

    if (Number(pkg.price) === 0) {
      buyMutation.mutate({ packageId: pkgId });
      return;
    }

    const activeGateway = adminSettings?.payment_gateway || "manual";

    // 1. Moolre, Manual, or Kora -> redirect to /checkout
    if (activeGateway === "moolre" || activeGateway === "manual" || activeGateway === "kora") {
      navigate({ to: "/checkout", search: { pkgId: pkgId } });
      return;
    }

    // 2. Paystack gateway
    if (activeGateway === "paystack") {
      setInitializingPkg(pkgId);
      const opened = await paystackPay(
        user.email || "",
        Number(pkg.price),
        pkgId,
        (reference) => {
          setInitializingPkg(null);
          buyMutation.mutate({ packageId: pkgId, reference });
        },
        () => {
          setInitializingPkg(null);
        }
      );
      
      if (!opened) {
        setInitializingPkg(null);
      }
      return;
    }

    navigate({ to: "/checkout", search: { pkgId: pkgId } });
  };

  return (
    <div className="min-h-screen flex flex-col bg-slate-50 dark:bg-slate-950 font-sans transition-colors">
      <SiteHeader />

      {/* Hero */}
      <div className="relative text-center px-6 pt-20 pb-16 overflow-hidden">
        <div className="absolute top-0 left-1/2 -translate-x-1/2 w-4/5 h-[300px] bg-green-500 rounded-full blur-[180px] opacity-10 dark:opacity-15 pointer-events-none" />
        
        <div className="inline-flex items-center gap-2 px-4 py-2 bg-green-500/10 rounded-full text-green-600 dark:text-green-500 font-bold text-sm mb-6 border border-green-500/20">
          <Crown className="w-4 h-4" /> Exclusive Access
        </div>
        
        <h1 className="text-[clamp(2.5rem,6vw,4rem)] font-black text-slate-900 dark:text-white mb-4 tracking-tight">
          VIP <span className="text-green-600 dark:text-green-500">Packages</span>
        </h1>
        <p className="mx-auto text-slate-600 dark:text-slate-400 text-base font-medium w-[95%] sm:w-[92%] max-w-4xl leading-relaxed">
          Premium multi-match prediction packages with our highest confidence ratings. Purchase to instantly unlock the booking code.
        </p>

        <div className="mt-8 flex items-center justify-center gap-3 flex-wrap">
          <Link
            to="/subscriptions"
            className="inline-flex items-center gap-2 px-5 py-2.5 rounded-full bg-emerald-500/10 hover:bg-emerald-500/20 text-emerald-700 dark:text-emerald-400 font-bold text-xs border border-emerald-500/20 transition-all hover:scale-105 no-underline shadow-sm"
          >
            <Repeat className="w-3.5 h-3.5 text-emerald-500" />
            Prefer unlimited access? View Monthly VIP Subscriptions →
          </Link>
        </div>
      </div>

      <main className="flex-1 w-[95%] sm:w-[92%] max-w-7xl mx-auto px-5 pb-24 relative z-10">
        {isLoading && (
          <div className="text-center py-20 text-slate-500 dark:text-slate-400 text-[13px]">Loading premium packages...</div>
        )}

        {(() => {
          const visiblePackages = vipPackages
            .filter((pkg) => pkg.id !== "recovery")
            .filter((pkg) => {
              const pkgSels = vipSelections.filter((s) => s.package_id === pkg.id);
              const purchased = hasPurchased(pkg.id);
              return pkgSels.length > 0 || purchased;
            });

          return (
            <>

        {!isLoading && visiblePackages.length === 0 && (
          <div className="bg-white/80 dark:bg-slate-900/60 backdrop-blur-xl rounded-xl p-20 text-center border border-slate-200 dark:border-white/5">
            <Lock className="w-12 h-12 text-slate-400 dark:text-slate-500 mx-auto mb-5" />
            <p className="font-bold text-slate-800 dark:text-slate-200 text-lg mb-2">No packages available yet</p>
            <p className="text-slate-500 dark:text-slate-400 text-[13px] m-0">Our analysts are preparing today's VIP selections. Check back soon.</p>
          </div>
        )}

        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-8">
          {visiblePackages.map((pkg) => {
            const pkgSels = vipSelections.filter((s) => s.package_id === pkg.id);
            const isAvailable = pkg.availability_status === "available";
            const isExpired = pkg.availability_status === "expired";
            const purchased = hasPurchased(pkg.id);
            const isFree = Number(pkg.price || 0) === 0;
            const cutoffMs = getPackageCutoffMs(pkg, pkgSels);
            const msUntilKickoff = cutoffMs !== null ? cutoffMs - nowMs : null;
            const isKickedOff =
              msUntilKickoff !== null &&
              msUntilKickoff <= 0 &&
              !purchased &&
              (pkg.result_status === "pending" || !pkg.result_status);
            const isUrgentCountdown = msUntilKickoff !== null && msUntilKickoff > 0 && msUntilKickoff <= 60 * 60 * 1000;
            const dynamicOdds = pkgSels.length > 0
              ? pkgSels.reduce((acc, sel) => acc * (Number(sel.odds) || 1), 1)
              : null;
            const overallResult = (() => {
              if (pkg.result_status && pkg.result_status !== "pending") return pkg.result_status;
              if (!pkgSels.length) return "pending";
              if (pkgSels.some((s: any) => s.result_status === "lost")) return "lost";
              if (pkgSels.every((s: any) => s.result_status === "won")) return "won";
              return "pending";
            })();
            // Dim the card when expired
            const cardOpacity = isExpired ? 0.6 : 1;

            return (
              <div key={pkg.id} style={{ opacity: cardOpacity }} className="bg-white/80 dark:bg-slate-900/60 backdrop-blur-xl rounded-xl overflow-hidden border border-slate-200 dark:border-white/5 shadow-xl dark:shadow-2xl dark:shadow-black/50 flex flex-col relative transition-all duration-300 hover:-translate-y-1 hover:shadow-2xl hover:shadow-green-500/10 dark:hover:shadow-green-500/10">
                {/* Accent glow on top edge */}
                <div className={`absolute top-0 left-0 right-0 h-0.5 ${
                  overallResult === 'won'
                    ? 'bg-gradient-to-r from-transparent via-green-500 to-transparent'
                    : overallResult === 'lost'
                    ? 'bg-gradient-to-r from-transparent via-red-500 to-transparent'
                    : isAvailable
                    ? 'bg-gradient-to-r from-transparent via-green-500 to-transparent'
                    : isExpired
                    ? 'bg-gradient-to-r from-transparent via-green-400 to-transparent'
                    : 'bg-gradient-to-r from-transparent via-slate-400 to-transparent'
                }`} />

                <div className="p-8 flex-1 flex flex-col">
                  
                  {/* Title + status */}
                  <div className="flex justify-between items-start mb-6">
                    <h2 className="text-2xl font-black m-0 text-slate-900 dark:text-white tracking-tight">{pkg.name}</h2>
                    <div className="flex items-center gap-2">
                      {overallResult !== "pending" && (
                        <span className={`px-2.5 py-1 rounded-lg text-[9px] font-black uppercase tracking-wider border flex items-center gap-1 ${
                          overallResult === "won"
                            ? "bg-green-500/20 text-green-600 dark:text-green-400 border-green-500/30"
                            : "bg-red-500/20 text-red-600 dark:text-red-400 border-red-500/30"
                        }`}>
                          {overallResult === "won" ? "✓ WON" : "✗ LOST"}
                        </span>
                      )}
                      <span className={`px-3 py-1.5 rounded-lg text-[9px] font-extrabold uppercase tracking-widest border ${
                        isAvailable
                          ? 'bg-green-500/10 text-green-600 dark:text-green-400 border-green-500/20'
                          : isExpired
                          ? 'bg-green-500/10 text-green-600 dark:text-green-400 border-green-500/20'
                          : 'bg-red-500/10 text-red-600 dark:text-red-400 border-red-500/20'
                      }`}>
                        {isAvailable ? "Available" : isExpired ? "Expired" : "Sold Out"}
                      </span>
                    </div>
                  </div>

                  {/* Price */}
                  <div className="mb-4 flex items-baseline gap-2">
                    {isFree ? (
                      <span className="text-[40px] font-black text-green-600 dark:text-green-400 leading-none">FREE</span>
                    ) : (
                      <>
                        <span className="text-xl font-bold text-slate-500 dark:text-slate-400">GHS</span>
                        <span className="text-[40px] font-black text-slate-900 dark:text-white leading-none">{Number(pkg.price).toFixed(2)}</span>
                      </>
                    )}
                  </div>

                  {/* Live Kickoff Countdown */}
                  {isAvailable && !isExpired && overallResult === "pending" && msUntilKickoff !== null && (
                    <div
                      className={`mb-5 inline-flex items-center gap-2 px-3 py-1.5 rounded-lg text-xs font-semibold tabular-nums border w-fit ${
                        isKickedOff
                          ? "bg-red-100 text-red-900 border-red-200 dark:bg-red-500/15 dark:text-red-300 dark:border-red-500/30"
                          : isUrgentCountdown
                            ? "bg-amber-100 text-amber-900 border-amber-200 dark:bg-amber-500/15 dark:text-amber-300 dark:border-amber-500/30"
                            : "bg-emerald-50 text-emerald-900 border-emerald-200 dark:bg-emerald-500/15 dark:text-emerald-300 dark:border-emerald-500/30"
                      }`}
                    >
                      <Clock className="w-3.5 h-3.5 shrink-0" />
                      {isKickedOff ? (
                        <span>Kickoff started — sales locked</span>
                      ) : (
                        <span>Kickoff in {formatCountdown(msUntilKickoff)}</span>
                      )}
                    </div>
                  )}

                  {/* Combined odds — only visible to buyers */}
                  {dynamicOdds && purchased && (
                    <div className="mb-6 inline-flex items-center gap-3 px-4 py-3 bg-slate-100 dark:bg-black/30 rounded-xl border border-slate-200 dark:border-white/5">
                      <span className="text-[11px] text-slate-500 dark:text-slate-400 font-semibold uppercase tracking-wide">Combined Odds</span>
                      <span className="text-lg font-black text-green-600 dark:text-green-400">{Number(dynamicOdds).toFixed(2)}</span>
                    </div>
                  )}

                  {/* Match list — show all matches, blur tips for non-buyers */}
                  <div className="mb-8 flex-1">
                    <h3 className="text-[10px] font-bold text-slate-500 dark:text-slate-400 uppercase tracking-widest mb-4">
                      Included Matches ({pkgSels.length})
                    </h3>
                    {pkgSels.length > 0 ? (
                      <ul className="m-0 p-0 list-none flex flex-col gap-3">
                        {pkgSels.map((sel: any) => {
                          const fix = resolveFixture(sel);
                          return (
                            <li key={sel.id} className="flex items-start justify-between gap-3 text-[12px] text-slate-700 dark:text-slate-300 font-medium leading-relaxed">
                              <div className="flex items-start gap-3 flex-1 min-w-0">
                                <div className={`w-1.5 h-1.5 rounded-full shrink-0 mt-[7px] ${
                                  sel.result_status === "won" ? "bg-green-500 shadow-[0_0_10px_#4ade80]" :
                                  sel.result_status === "lost" ? "bg-red-500 shadow-[0_0_10px_#ef4444]" :
                                  "bg-green-500 shadow-[0_0_10px_#4ade80]"
                                }`} />
                                <div className="flex-1 min-w-0">
                                  <span>{fix ? `${fix.home_team} vs ${fix.away_team}` : "Match TBC"}</span>
                                  {fix && (
                                    <div className="text-[10px] text-slate-500 dark:text-slate-400 mt-0.5 flex gap-2">
                                      <span>{fix.match_time}</span>
                                      {fix.competition && <span>• {fix.competition}</span>}
                                    </div>
                                  )}
                                  {purchased || sel.result_status === "won" || sel.result_status === "lost" ? (
                                    <div className="text-[10px] font-bold mt-0.5 text-green-600 dark:text-green-400">
                                      Tip: {sel.prediction}
                                    </div>
                                  ) : (
                                    <div className="inline-flex mt-1 items-center gap-1 px-1.5 py-0.5 bg-slate-100 dark:bg-white/5 rounded border border-dashed border-slate-300 dark:border-white/10 text-[9px] text-slate-400 dark:text-slate-500 font-bold">
                                      <Lock size={9} /> Locked
                                    </div>
                                  )}
                                </div>
                              </div>
                              {sel.result_status && sel.result_status !== "pending" && (
                                <span className={`shrink-0 px-2 py-0.5 rounded text-[10px] font-bold flex items-center gap-1 ${
                                  sel.result_status === "won"
                                    ? "bg-green-500/15 text-green-600 dark:text-green-400 border border-green-500/20"
                                    : "bg-red-500/15 text-red-600 dark:text-red-400 border border-red-500/20"
                                }`}>
                                  {sel.result_status === "won" ? "✓ Won" : "✗ Lost"}
                                </span>
                              )}
                            </li>
                          );
                        })}
                      </ul>
                    ) : (
                      <p className="text-[12px] text-slate-500 dark:text-slate-400 italic m-0">
                        {purchased ? "Matches will be added shortly." : "Matches loading..."}
                      </p>
                    )}
                  </div>

                  {/* Booking code teaser */}
                  {!purchased && overallResult === "pending" && (
                    <div className="p-4 bg-slate-100 dark:bg-black/20 rounded-xl border border-dashed border-slate-300 dark:border-white/10 mb-6 flex items-center gap-3">
                      <Lock className="w-4 h-4 text-slate-400 shrink-0" />
                      <div>
                        <p className="text-[11px] text-slate-500 dark:text-slate-400 font-medium m-0">Booking code & full predictions unlocked after purchase</p>
                      </div>
                    </div>
                  )}

                  {/* CTA */}
                  {purchased ? (
                    <div className="p-4 bg-green-500/10 rounded-xl border border-green-500/30 text-center text-green-700 dark:text-green-400 font-extrabold text-[12px] flex items-center justify-center gap-2">
                      <Check className="w-[18px] h-[18px]" />
                      Secured - Check Dashboard
                    </div>
                  ) : hasPendingPayment(pkg.id) ? (
                    <button
                      onClick={() => navigate({ to: "/checkout", search: { pkgId: pkg.id } })}
                      className="w-full p-4 rounded-xl border border-amber-500/30 bg-amber-500/10 text-amber-600 dark:text-amber-400 font-extrabold text-[13px] flex items-center justify-center gap-2 cursor-pointer transition-all hover:bg-amber-500/20"
                    >
                      <Clock className="w-4 h-4 text-amber-500 animate-pulse" />
                      Payment Under Review — View Details
                    </button>
                  ) : (overallResult === "won" || overallResult === "lost") ? (
                    <div className={`p-4 rounded-xl border text-center font-extrabold text-[12px] flex items-center justify-center gap-2 ${
                      overallResult === "won"
                        ? "bg-green-500/10 border-green-500/30 text-green-700 dark:text-green-400"
                        : "bg-red-500/10 border-red-500/30 text-red-700 dark:text-red-400"
                    }`}>
                      {overallResult === "won" ? "✓ Package Won — Results Final" : "✗ Package Settled — Results Final"}
                    </div>
                  ) : isExpired || isKickedOff ? (
                    <div className="p-4 bg-slate-100 dark:bg-white/5 rounded-xl border border-slate-200 dark:border-white/10 text-center text-slate-700 dark:text-slate-300 font-semibold text-xs flex items-center justify-center gap-2">
                      <Lock className="w-4 h-4 shrink-0" />
                      {isKickedOff
                        ? "First match has kicked off — sales closed"
                        : "This package has expired — check back for new packages"}
                    </div>
                  ) : (
                    <div className="space-y-2">
                      <button
                        disabled={!isAvailable || buyMutation.isPending || initializingPkg === pkg.id}
                        onClick={() => handleBuy(pkg.id)}
                        className={`w-full p-4 rounded-xl border-none font-extrabold text-[13px] flex items-center justify-center gap-2 transition-all shadow-lg ${
                          buyMutation.isPending || !isAvailable || initializingPkg === pkg.id
                            ? "bg-slate-200 dark:bg-white/5 text-slate-400 dark:text-slate-500 cursor-not-allowed shadow-none opacity-50"
                            : isFree
                              ? "bg-green-600 text-white cursor-pointer hover:scale-[1.02] hover:shadow-green-500/30"
                              : "bg-green-500 text-black cursor-pointer hover:scale-[1.02] hover:shadow-green-500/30"
                        }`}
                      >
                        {buyMutation.isPending ? (
                          "Processing..."
                        ) : initializingPkg === pkg.id ? (
                          "Opening secure checkout..."
                        ) : !isAvailable ? (
                          "Sold Out"
                        ) : isFree ? (
                          <>
                            <Gift className="w-[18px] h-[18px]" />
                            Claim For Free
                          </>
                        ) : (
                          <>
                            <ShoppingCart className="w-[18px] h-[18px]" />
                            Buy Now GHS {pkg.price} <ArrowRight className="w-4 h-4" />
                          </>
                        )}
                      </button>
                    </div>
                  )}
                </div>
              </div>
            );
          })}
        </div>
            </>
          );
        })()}
      </main>

      {/* ── MONTHLY SUBSCRIPTION PROMO BANNER ─────────────────────────── */}
      <section className="w-[95%] sm:w-[92%] max-w-7xl mx-auto px-5 pb-24">
        <div className="relative rounded-3xl p-8 sm:p-12 bg-gradient-to-r from-slate-900 via-slate-900 to-black text-white border border-emerald-500/30 overflow-hidden shadow-2xl">
          <div className="absolute top-0 right-0 w-96 h-96 bg-emerald-500/15 rounded-full blur-3xl pointer-events-none" />
          <div className="relative z-10 flex flex-col md:flex-row items-start md:items-center justify-between gap-8">
            <div className="max-w-2xl">
              <span className="inline-flex items-center gap-2 px-3.5 py-1.5 rounded-full bg-emerald-500/20 text-emerald-400 font-bold text-xs mb-4 border border-emerald-500/30">
                <Repeat className="w-3.5 h-3.5" /> Save Up To 60%
              </span>
              <h2 className="text-2xl sm:text-3xl font-black mb-3 tracking-tight">
                Get Unlimited Access with a Monthly Subscription
              </h2>
              <p className="text-slate-300 text-sm leading-relaxed m-0">
                Never miss an upload or repurchased individual slip. Monthly membership gives you continuous automatic access to all VIP packages and daily booking codes directly in your dashboard.
              </p>
            </div>
            <Link
              to="/subscriptions"
              className="shrink-0 px-8 py-4 bg-emerald-500 hover:bg-emerald-400 text-black font-black text-sm rounded-xl transition-all hover:scale-105 shadow-lg shadow-emerald-500/25 flex items-center gap-2 no-underline"
            >
              Explore Monthly Plans <ArrowRight className="w-4 h-4" />
            </Link>
          </div>
        </div>
      </section>

      <SiteFooter />

    </div>
  );
}



