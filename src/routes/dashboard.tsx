import { useEffect, useState, useRef } from "react";
import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { SiteHeader } from "@/components/site-header";
import { SiteFooter } from "@/components/site-footer";
import { supabase } from "@/lib/supabase";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useAuth } from "@/lib/auth-context";
import { Check, X, Ticket, ExternalLink, Clock, RotateCcw, Upload, AlertCircle, Trash2, Camera, ShieldCheck, Bell, BellRing, BadgeCheck, Repeat, CreditCard, Copy, Crown, Zap, Loader2 } from "lucide-react";
import { isTicketValidForPackage, hasUserPurchasedPackage } from "@/lib/ticket-utils";
import { ReferralCard } from "@/components/referral-card";
import { LoyaltyPointsCard } from "@/components/loyalty-points-card";
import { PushAlertButton } from "@/components/pwa-install-banner";
import { toast } from "sonner";

export const Route = createFileRoute("/dashboard")({
  head: () => ({
    meta: [
      { title: "My Dashboard — A1-TIPSDECK" },
      { name: "description", content: "View your purchased VIP packages and booking codes." },
      { name: "robots", content: "noindex, nofollow" },
    ],
  }),
  component: DashboardPage,
});

function ResultBadge({ result }: { result: string }) {
  const map: Record<string, { bg: string; color: string; label: string; border: string }> = {
    pending:   { bg: "bg-green-100 dark:bg-green-500/10", color: "text-green-700 dark:text-green-500", border: "border-green-200 dark:border-green-500/20", label: "Pending" },
    won:       { bg: "bg-green-100 dark:bg-green-500/10", color: "text-green-800 dark:text-green-500", border: "border-green-200 dark:border-green-500/20", label: "Won" },
    lost:      { bg: "bg-red-100 dark:bg-red-500/10", color: "text-red-800 dark:text-red-500", border: "border-red-200 dark:border-red-500/20", label: "Lost" },
    completed: { bg: "bg-slate-100 dark:bg-slate-700/30", color: "text-slate-500 dark:text-slate-400", border: "border-slate-200 dark:border-slate-600/30", label: "Completed" },
    expired:   { bg: "bg-amber-100 dark:bg-amber-500/10", color: "text-amber-700 dark:text-amber-400", border: "border-amber-200 dark:border-amber-500/20", label: "Expired" },
  };
  const s = map[result] || map.pending;
  return (
    <span className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-[10px] font-bold uppercase tracking-wider border ${s.bg} ${s.color} ${s.border}`}>
      {result === "won" && <Check className="w-3 h-3" strokeWidth={3} />}
      {result === "lost" && <X className="w-3 h-3" strokeWidth={3} />}
      {result === "pending" && <Clock className="w-3 h-3" />}
      {s.label}
    </span>
  );
}

// TOGGLE: Set to true when ready to open recovery claim submissions to customers
export const RECOVERY_CLAIMS_ENABLED = true;

function DashboardPage() {
  const { user, isLoading } = useAuth();
  const navigate = useNavigate();
  const queryClient = useQueryClient();

  // Recovery Claim Modal State
  const [claimModalTicket, setClaimModalTicket] = useState<any | null>(null);
  const [senderName, setSenderName] = useState("");
  const [proofFile, setProofFile] = useState<File | null>(null);
  const [proofPreview, setProofPreview] = useState<string | null>(null);
  const [submittingClaim, setSubmittingClaim] = useState(false);
  const [claimError, setClaimError] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const getFriendlyErrorMessage = (err: any) => {
    const msg = err?.message || String(err || "");
    if (msg.includes("schema cache") || msg.includes("recovery_requests") || msg.includes("42P01")) {
      return "The recovery system is currently being configured on the server. Please check back in a moment or contact support.";
    }
    if (err?.code === "23505" || msg.includes("unique") || msg.includes("already submitted")) {
      return "You have already submitted a recovery claim for this spoilt ticket. Your request is under review.";
    }
    if (msg.includes("Bucket not found") || msg.includes("NoSuchBucket")) {
      return "Upload storage is temporarily unavailable. Please try again in a few minutes.";
    }
    if (msg.includes("Failed to upload") || msg.includes("storage")) {
      return "Could not upload the screenshot. Please ensure it is a valid image under 10MB.";
    }
    if (msg.includes("permission") || msg.includes("row-level security") || msg.includes("JWT")) {
      return "Your login session may have expired. Please refresh the page and try again.";
    }
    return msg || "Something went wrong while submitting your claim. Please try again.";
  };

  useEffect(() => {
    if (!isLoading && !user) {
      navigate({ to: "/login", replace: true });
    }
  }, [user, isLoading, navigate]);

  const { data: userTickets = [], isLoading: ticketsLoading } = useQuery({
    queryKey: ["user_tickets", user?.id],
    queryFn: async () => {
      if (!user) return [];
      const { data, error } = await supabase
        .from("user_tickets")
        .select("*")
        .eq("user_id", user.id)
        .order("purchased_at", { ascending: false });
      if (error) throw error;
      return data || [];
    },
    enabled: !!user,
  });

  const { data: userPendingPayments = [] } = useQuery({
    queryKey: ["user_manual_payments", user?.id],
    queryFn: async () => {
      if (!user) return [];
      const { data, error } = await supabase
        .from("manual_payments")
        .select("*")
        .eq("user_id", user.id)
        .order("created_at", { ascending: false });
      if (error) return [];
      return data || [];
    },
    enabled: !!user,
  });

  // Fetch user's recovery requests
  const { data: userRecoveryRequests = [] } = useQuery({
    queryKey: ["user_recovery_requests", user?.id],
    queryFn: async () => {
      if (!user) return [];
      const { data, error } = await supabase
        .from("recovery_requests")
        .select("*")
        .eq("user_id", user.id)
        .order("created_at", { ascending: false });
      if (error) {
        console.warn("Could not fetch recovery_requests:", error);
        return [];
      }
      return data || [];
    },
    enabled: !!user,
  });

  // Fetch recovery package status & target settings
  const { data: recoveryPackage } = useQuery({
    queryKey: ["public_recovery_package"],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("secure_vip_packages")
        .select("id, name, price, availability_status, result_status, booking_code, combined_odds, expires_at, updated_at, target_packages")
        .eq("id", "recovery")
        .maybeSingle();
      if (error) return null;
      return data;
    },
  });

  // Fetch all user subscriptions so cancelled/expired rows can override stale payment rows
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

  // Fetch unread in-app notifications (own + broadcast)
  const { data: userNotifications = [], refetch: refetchNotifications } = useQuery({
    queryKey: ["user_notifications", user?.id],
    queryFn: async () => {
      if (!user) return [];
      const { data, error } = await supabase
        .from("app_notifications")
        .select("*")
        .or(`user_id.eq.${user.id},user_id.is.null`)
        .order("created_at", { ascending: false })
        .limit(20);
      if (error) return [];
      return data || [];
    },
    enabled: !!user,
  });

  const unreadCount = userNotifications.filter((n: any) => !n.is_read).length;

  const markNotificationRead = async (notifId: string) => {
    await supabase
      .from("app_notifications")
      .update({ is_read: true })
      .eq("id", notifId);
    refetchNotifications();
  };

  const markAllRead = async () => {
    const unreadIds = userNotifications
      .filter((n: any) => !n.is_read && n.user_id === user?.id)
      .map((n: any) => n.id);
    if (unreadIds.length > 0) {
      await supabase.from("app_notifications").update({ is_read: true }).in("id", unreadIds);
      refetchNotifications();
    }
  };

  const [notifOpen, setNotifOpen] = useState(false);
  const [copiedPkgId, setCopiedPkgId] = useState<string | null>(null);

  const handleCopyCode = (code: string, id: string) => {
    if (!code) return;
    navigator.clipboard.writeText(code).then(() => {
      setCopiedPkgId(id);
      toast.success("Booking code copied to clipboard!");
      setTimeout(() => setCopiedPkgId(null), 2000);
    });
  };

  const activeSubscription = userSubscriptions.find(
    (s: any) => s.status === "active" && (!s.expires_at || new Date(s.expires_at) > new Date())
  );

  // Only treat an approved manual payment as an active subscription fallback when:
  // 1. It is explicitly a subscription package (sub_* or all_access)
  // 2. It was approved/created within the last 30 days
  // 3. No corresponding subscriptions row has been cancelled/rejected/expired
  const isManualSubPaymentValid = (p: any) => {
    if (!p || p.status !== "approved") return false;
    const pkgId = String(p.package_id || "");
    const isSubPkg =
      pkgId === "all_access" ||
      pkgId === "sub_all_access" ||
      pkgId.startsWith("sub_");
    if (!isSubPkg) return false;

    const approvedAtRaw = p.reviewed_at || p.updated_at || p.created_at;
    if (!approvedAtRaw) return false;
    const approvedAtMs = new Date(approvedAtRaw).getTime();
    if (isNaN(approvedAtMs)) return false;
    const expiresAtMs = approvedAtMs + 30 * 24 * 60 * 60 * 1000;
    if (expiresAtMs <= Date.now()) return false;

    const subType = pkgId.replace(/^sub_/, "");
    const exactSub = p.reference_code
      ? userSubscriptions.find((s: any) => s.payment_ref === p.reference_code)
      : null;
    if (exactSub) {
      if (exactSub.status !== "active") return false;
      if (exactSub.expires_at && new Date(exactSub.expires_at).getTime() <= Date.now()) return false;
      return true;
    }

    const paymentCreatedMs = p.created_at ? new Date(p.created_at).getTime() : approvedAtMs;
    const cycleSub = userSubscriptions.find((s: any) => {
      if (s.subscription_type !== subType) return false;
      if (!s.created_at) return false;
      const subCreatedMs = new Date(s.created_at).getTime();
      return !isNaN(subCreatedMs) && subCreatedMs >= paymentCreatedMs - 5 * 60 * 1000;
    });
    if (cycleSub) {
      if (cycleSub.status !== "active") return false;
      if (cycleSub.expires_at && new Date(cycleSub.expires_at).getTime() <= Date.now()) return false;
    }

    return true;
  };

  const approvedManualSub = userPendingPayments.find(isManualSubPaymentValid);

  const effectiveSubscription =
    activeSubscription ||
    (approvedManualSub
      ? {
          id: approvedManualSub.id,
          subscription_type: approvedManualSub.package_id.replace(/^sub_/, ""),
          status: "active",
          expires_at: new Date(
            new Date(approvedManualSub.reviewed_at || approvedManualSub.updated_at || approvedManualSub.created_at).getTime() +
              30 * 24 * 60 * 60 * 1000
          ).toISOString(),
        }
      : null);

  const proofNeededSubscription = userSubscriptions.find(
    (s: any) => (s.status === "pending" || s.status === "cancelled") && (!s.proof_url || s.status === "cancelled")
  );

  const isMoolre = (p: any) => {
    if (!p) return false;
    const ref = (p.reference_code || "").toLowerCase();
    const net = (p.network || "").toLowerCase();
    const tx = (p.transaction_id || "").toLowerCase();
    return ref.includes("moolre") || net.includes("moolre") || tx.includes("moolre") || tx.startsWith("9375");
  };

  // State to allow user to dismiss rejected notices or pending cards
  const [dismissedRejectedIds, setDismissedRejectedIds] = useState<string[]>([]);
  const [dismissedPendingIds, setDismissedPendingIds] = useState<string[]>([]);
  const [verifyingPaymentId, setVerifyingPaymentId] = useState<string | null>(null);

  // Rejected payments: ONLY for actual manual slip reviews, excluding automated Moolre & test artifacts
  const rejectedPayments = userPendingPayments.filter((p: any) => {
    if (p.status !== "rejected") return false;
    if (dismissedRejectedIds.includes(p.id)) return false;
    // Exclude automated gateway payments and test artifacts from manual slip rejection notices
    if (isMoolre(p) || Number(p.amount) >= 5000) return false;
    // Don't show if a newer pending or approved payment exists for same package
    const newer = userPendingPayments.find(
      (q: any) => q.package_id === p.package_id && q.id !== p.id &&
        new Date(q.created_at) > new Date(p.created_at) &&
        (q.status === "pending" || q.status === "approved")
    );
    return !newer;
  });

  const [subProofModal, setSubProofModal] = useState<any | null>(null);
  const [subProofFile, setSubProofFile] = useState<File | null>(null);
  const [subProofPreview, setSubProofPreview] = useState<string | null>(null);
  const [uploadingSubProof, setUploadingSubProof] = useState(false);

  const activePendingPayments = userPendingPayments.filter((p: any) => {
    if (p.status !== "pending") return false;
    if (dismissedPendingIds.includes(p.id)) return false;
    // Moolre automated USSD prompts expire within 15 mins on telecom network
    if (isMoolre(p)) {
      const ageMs = Date.now() - new Date(p.created_at).getTime();
      if (ageMs > 15 * 60 * 1000) return false;
    }
    return true;
  });

  // Verify pending Moolre payment status directly from dashboard
  const verifyMoolreStatus = async (payment: any) => {
    if (!payment?.reference_code) return;
    setVerifyingPaymentId(payment.id);
    try {
      const { data: { session } } = await supabase.auth.getSession();
      if (!session) throw new Error("Please log in again.");

      const supabaseUrl = import.meta.env.VITE_SUPABASE_URL;
      const res = await fetch(`${supabaseUrl}/functions/v1/moolre-payment`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Authorization": `Bearer ${session.access_token}`,
        },
        body: JSON.stringify({
          action: "check_status",
          reference: payment.reference_code,
        }),
      });

      const data = await res.json();
      if (data?.approved) {
        toast.success("Payment confirmed! Your VIP package is unlocked.");
        queryClient.invalidateQueries({ queryKey: ["user_manual_payments"] });
        queryClient.invalidateQueries({ queryKey: ["user_tickets"] });
        queryClient.invalidateQueries({ queryKey: ["vip_packages"] });
      } else {
        toast.info("Payment not yet confirmed by network. If you just approved on your phone, wait a moment and try again.");
      }
    } catch (err: any) {
      toast.error("Could not check status. Please try again.");
    } finally {
      setVerifyingPaymentId(null);
    }
  };

  // Auto-check recent pending Moolre payments once on dashboard load
  useEffect(() => {
    const recentMoolre = activePendingPayments.find((p: any) => isMoolre(p));
    if (recentMoolre) {
      verifyMoolreStatus(recentMoolre);
    }
  }, []);


  const { data: vipPackages = [] } = useQuery({
    queryKey: ["vip_packages"],
    queryFn: async () => {
      // Read from secure_vip_packages so unpurchased/expired batches never expose booking codes
      const { data, error } = await supabase
        .from("secure_vip_packages")
        .select("id, name, price, availability_status, result_status, booking_code, combined_odds, expires_at, updated_at");
      if (error) throw error;
      return data || [];
    },
  });

  const { data: vipSelections = [] } = useQuery({
    queryKey: ["secure_vip_package_fixtures"],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("secure_vip_package_fixtures")
        .select("id, package_id, fixture_id, prediction, odds, result_status, home_team, away_team, competition, match_time, match_date_iso, sport");
      if (error) throw error;
      return (data || []).map((row: any) => ({
        ...row,
        fixtures: row.home_team
          ? {
              id: row.fixture_id,
              home_team: row.home_team,
              away_team: row.away_team,
              competition: row.competition,
              match_time: row.match_time,
              match_date_iso: row.match_date_iso,
              sport: row.sport,
            }
          : null,
      }));
    },
  });

  const { data: fixtures = [] } = useQuery({
    queryKey: ["fixtures"],
    queryFn: async () => {
      const { data, error } = await supabase.from("fixtures").select("*").limit(10000);
      if (error) throw error;
      return data || [];
    },
  });

  // Prefer joined fixture data, fall back to separate fixtures query
  const resolveFixture = (sel: any) =>
    sel.fixtures ?? fixtures.find((f: any) => f.id === sel.fixture_id) ?? null;

  // Helper to determine true ticket result
  const computeTicketResult = (ticket: any) => {
    if (ticket.package_id === "recovery") return "recovery";
    const pkg = vipPackages.find((p: any) => p.id === ticket.package_id);
    if (!pkg) return "pending";
    const isValidTicket = isTicketValidForPackage(ticket, pkg);
    const rawSels = (isValidTicket && vipSelections.filter((s: any) => s.package_id === pkg.id).length > 0)
      ? vipSelections.filter((s: any) => s.package_id === pkg.id)
      : (ticket.snapshot || []);
    const sels = rawSels.map((sel: any) => {
      const live = vipSelections.find((s: any) => s.id === sel.id || (s.fixture_id && s.fixture_id === sel.fixture_id));
      return live?.result_status || sel.result_status || "pending";
    });
    if (sels.length > 0) {
      if (sels.some((status: string) => status === "lost")) return "lost";
      if (sels.every((status: string) => status === "won")) return "won";
      return "pending";
    }
    return isValidTicket ? "pending" : "completed";
  };

  const isPackageUnlockedForUser = (pkgId: string) => {
    const now = new Date();
    // 1. Check active unexpired subscriptions
    const hasSub = userSubscriptions.some((s: any) => {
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
    if (hasSub) return true;

    // 2. Fallback: approved manual subscription payments still within 30 days and not cancelled/rejected
    const hasApprovedManualSub = userPendingPayments.some((p: any) => {
      if (!isManualSubPaymentValid(p)) return false;
      const pkg = p.package_id;
      if (pkg === "all_access" || pkg === "sub_all_access") return true;
      if (pkg === pkgId || pkg === `sub_${pkgId}`) return true;
      if ((pkg === "sub_vip_combo" || pkg === "vip_combo" || pkg === "silver") && (pkgId === "vip_1" || pkgId === "vip_2")) return true;
      if ((pkg === "sub_vvip_combo" || pkg === "vvip_combo" || pkg === "gold") && (pkgId === "vvip_1" || pkgId === "vvip_2")) return true;
      if ((pkg === "sub_supreme_vvip" || pkg === "supreme_vvip" || pkg === "platinum") && pkgId === "supreme_vvip") return true;
      return false;
    });
    if (hasApprovedManualSub) return true;

    // 3. Single-package purchases are ONLY valid for the current batch via user_tickets
    // (never via historical manual_payments rows, which would unlock future days' games).
    const pkg = vipPackages.find((p: any) => p.id === pkgId);
    if (pkg && hasUserPurchasedPackage(userTickets, pkg)) return true;

    return false;
  };

  // Packages unlocked for this user that currently have content or are available
  const activeUnlockedPackages = vipPackages.filter((pkg: any) => {
    if (pkg.id === "recovery") return false;
    if (!isPackageUnlockedForUser(pkg.id)) return false;
    const hasSelections = vipSelections.some((s: any) => s.package_id === pkg.id);
    const isAvailable = pkg.availability_status === "available";
    const hasBookingCode = !!pkg.booking_code;
    return hasSelections || isAvailable || hasBookingCode;
  });

  // Filter out any unlocked packages that are already displayed as an active ticket in userTickets
  const unlockedPackagesToShow = activeUnlockedPackages.filter(
    (pkg: any) => !userTickets.some((t: any) => t.package_id === pkg.id && isTicketValidForPackage(t, pkg))
  );

  // Recovery qualifications check
  const qualifyingLostTickets = userTickets.filter((ticket: any) => {
    if (ticket.package_id === "recovery") return false;
    const res = computeTicketResult(ticket);
    if (res !== "lost") return false;
    const matchesTarget =
      !recoveryPackage?.target_packages ||
      recoveryPackage.target_packages === "all" ||
      recoveryPackage.target_packages.split(",").map((s: string) => s.trim()).includes(ticket.package_id);
    return matchesTarget;
  });

  const unclaimedLostTickets = qualifyingLostTickets.filter((ticket: any) => {
    const req = userRecoveryRequests.find((r: any) => r.ticket_id === ticket.id);
    return !req || req.status === "rejected";
  });

  const pendingRecoveryClaims = qualifyingLostTickets.filter((ticket: any) => {
    const req = userRecoveryRequests.find((r: any) => r.ticket_id === ticket.id);
    return req?.status === "pending";
  });

  const approvedRecoveryClaims = qualifyingLostTickets.filter((ticket: any) => {
    const req = userRecoveryRequests.find((r: any) => r.ticket_id === ticket.id);
    return req?.status === "approved";
  });

  const displayName = user?.email?.split("@")[0] || "there";

  // Handle Proof File selection
  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) {
      if (file.size > 10 * 1024 * 1024) {
        toast.error("File size must be under 10MB");
        return;
      }
      setProofFile(file);
      const url = URL.createObjectURL(file);
      setProofPreview(url);
    }
  };

  // Submit Claim
  const handleSubmitClaim = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!claimModalTicket || !user) return;
    if (!RECOVERY_CLAIMS_ENABLED) {
      toast.info("Recovery package claims are coming soon and will open later today.");
      setClaimModalTicket(null);
      return;
    }

    if (!senderName.trim()) {
      toast.error("Please enter your name");
      return;
    }
    if (!proofFile) {
      toast.error("Please upload a proof screenshot (slip or payment receipt)");
      return;
    }

    setSubmittingClaim(true);
    setClaimError(null);
    try {
      // 1. Upload file to Supabase storage
      const ext = proofFile.name.split(".").pop() || "png";
      const fileName = `${user.id}/recovery_${claimModalTicket.id}_${Date.now()}.${ext}`;

      const { data: uploadData, error: uploadError } = await supabase.storage
        .from("payment-proofs")
        .upload(fileName, proofFile, { upsert: true });

      if (uploadError) {
        throw new Error(uploadError.message || "Failed to upload proof image");
      }

      const { data: urlData } = supabase.storage
        .from("payment-proofs")
        .getPublicUrl(uploadData.path);

      const proofUrl = urlData.publicUrl;

      // 2. Insert into recovery_requests
      const { error: insertError } = await supabase.from("recovery_requests").insert({
        user_id: user.id,
        ticket_id: claimModalTicket.id,
        original_package_id: claimModalTicket.package_id,
        recovery_package_id: "recovery",
        sender_name: senderName.trim(),
        proof_url: proofUrl,
        status: "pending",
      });

      if (insertError) {
        if (insertError.code === "23505") {
          throw new Error("You have already submitted a recovery claim for this ticket.");
        }
        throw new Error(insertError.message || "Failed to submit recovery request");
      }

      toast.success("Recovery request submitted! Admin will verify and open your package shortly.");
      queryClient.invalidateQueries({ queryKey: ["user_recovery_requests"] });
      setClaimModalTicket(null);
      setProofFile(null);
      setProofPreview(null);
      setClaimError(null);
    } catch (err: any) {
      const friendlyMsg = getFriendlyErrorMessage(err);
      setClaimError(friendlyMsg);
      toast.error(friendlyMsg);
    } finally {
      setSubmittingClaim(false);
    }
  };

  const handleUploadSubscriptionProof = async () => {
    if (!subProofModal || !user) return;
    if (!subProofFile) {
      toast.error("Please select a screenshot or payment receipt to upload");
      return;
    }

    setUploadingSubProof(true);
    try {
      const ext = subProofFile.name.split(".").pop() || "png";
      const fileName = `${user.id}/sub_${subProofModal.id}_${Date.now()}.${ext}`;

      const { data: uploadData, error: uploadError } = await supabase.storage
        .from("payment-proofs")
        .upload(fileName, subProofFile, { upsert: true });

      if (uploadError) {
        throw new Error(uploadError.message || "Failed to upload proof image");
      }

      const { data: urlData } = supabase.storage
        .from("payment-proofs")
        .getPublicUrl(uploadData.path);

      const proofUrl = urlData.publicUrl;

      // Update subscriptions record and set status back to pending
      const { error: subErr } = await supabase
        .from("subscriptions")
        .update({
          proof_url: proofUrl,
          status: "pending",
          updated_at: new Date().toISOString(),
        })
        .eq("id", subProofModal.id);

      if (subErr) throw subErr;

      if (subProofModal.payment_ref) {
        await supabase
          .from("manual_payments")
          .update({
            proof_url: proofUrl,
            status: "pending",
            updated_at: new Date().toISOString(),
          })
          .eq("reference_code", subProofModal.payment_ref);
      }

      toast.success("Payment proof uploaded successfully! Our team will verify and activate your pass.");
      queryClient.invalidateQueries({ queryKey: ["user_subscriptions"] });
      queryClient.invalidateQueries({ queryKey: ["user_notifications"] });
      setSubProofModal(null);
      setSubProofFile(null);
      setSubProofPreview(null);
    } catch (err: any) {
      toast.error(err.message || "Failed to submit subscription proof.");
    } finally {
      setUploadingSubProof(false);
    }
  };

  return (
    <div className="min-h-screen flex flex-col bg-slate-50 dark:bg-slate-950 font-sans transition-colors">
      <SiteHeader />

      {/* ── Hero ──────────────────────────────────────────────────────── */}
      <div className="bg-slate-900 dark:bg-black py-12 px-6 border-b border-transparent dark:border-white/10">
        <div className="w-[95%] sm:w-[92%] max-w-7xl mx-auto flex items-start justify-between gap-4">
          <div>
            <h1 className="text-[1.8rem] text-white font-extrabold mb-1.5">
              Welcome back, <span className="text-green-500">{displayName}!</span>
            </h1>
            <p className="text-slate-400 text-sm font-medium m-0">
              Your purchased VIP packages, recovery games and booking codes are here.
            </p>
          </div>
          {/* Notification Bell + Push Alerts */}
          <div className="flex items-center gap-2 shrink-0 mt-1">
            <PushAlertButton userId={user?.id} />
            <div className="relative">
            <button
              id="notification-bell"
              onClick={() => { setNotifOpen(v => !v); }}
              className="relative w-10 h-10 rounded-xl bg-white/10 hover:bg-white/20 border border-white/10 flex items-center justify-center text-white transition-all cursor-pointer"
            >
              {unreadCount > 0 ? <BellRing className="w-5 h-5" /> : <Bell className="w-5 h-5 text-slate-400" />}
              {unreadCount > 0 && (
                <span className="absolute -top-1.5 -right-1.5 min-w-[18px] h-[18px] px-1 rounded-full bg-red-500 text-white text-[10px] font-black flex items-center justify-center leading-none">
                  {unreadCount}
                </span>
              )}
            </button>
            {/* Notification Dropdown */}
            {notifOpen && (
              <div
                className="absolute right-0 top-12 w-80 bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-white/10 shadow-2xl z-50 overflow-hidden animate-in fade-in slide-in-from-top-2 duration-150"
                onClick={(e) => e.stopPropagation()}
              >
                <div className="px-4 py-3.5 border-b border-slate-100 dark:border-white/5 flex items-center justify-between">
                  <span className="font-extrabold text-sm text-slate-900 dark:text-white">Notifications</span>
                  {userNotifications.filter((n: any) => !n.is_read && n.user_id).length > 0 && (
                    <button onClick={markAllRead} className="text-[11px] text-green-600 dark:text-green-400 font-bold hover:underline cursor-pointer bg-transparent border-none">
                      Mark all read
                    </button>
                  )}
                </div>
                <div className="max-h-72 overflow-y-auto divide-y divide-slate-100 dark:divide-white/5">
                  {userNotifications.length === 0 ? (
                    <div className="px-4 py-6 text-center text-slate-400 text-[12px]">
                      <Bell className="w-6 h-6 mx-auto mb-2 text-slate-300 dark:text-slate-600" />
                      No notifications yet
                    </div>
                  ) : (
                    userNotifications.map((n: any) => (
                      <div
                        key={n.id}
                        onClick={() => { if (!n.is_read && n.user_id) markNotificationRead(n.id); }}
                        className={`px-4 py-3.5 cursor-default ${
                          !n.is_read ? "bg-green-50 dark:bg-green-500/5" : ""
                        }`}
                      >
                        <div className="flex items-start gap-2.5">
                          <div className={`w-1.5 h-1.5 rounded-full shrink-0 mt-1.5 ${
                            n.type === "recovery_available" ? "bg-emerald-500" :
                            n.type === "subscription_expiring" ? "bg-amber-500" :
                            "bg-blue-500"
                          }`} />
                          <div className="flex-1 min-w-0">
                            <p className="text-[12px] font-bold text-slate-900 dark:text-white m-0">{n.title}</p>
                            {n.body && <p className="text-[11px] text-slate-500 dark:text-slate-400 m-0 mt-0.5 leading-relaxed">{n.body}</p>}
                            <p className="text-[10px] text-slate-400 m-0 mt-1">
                              {new Date(n.created_at).toLocaleDateString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })}
                            </p>
                          </div>
                        </div>
                      </div>
                    ))
                  )}
                </div>
              </div>
            )}
            </div>
          </div>
        </div>
      </div>

      <main className="flex-1 w-[95%] sm:w-[92%] max-w-7xl mx-auto py-8 px-5 pb-20">

        {/* ── Proof Needed for Subscription Banner ─────────────────────── */}
        {proofNeededSubscription && !effectiveSubscription && (
          <div className="mb-6 p-5 rounded-2xl bg-amber-500/10 border-2 border-amber-500/30 flex flex-col sm:flex-row sm:items-center justify-between gap-4 animate-in fade-in duration-200">
            <div className="flex items-start sm:items-center gap-3.5">
              <div className="w-10 h-10 rounded-xl bg-amber-500/20 text-amber-600 dark:text-amber-400 flex items-center justify-center shrink-0 mt-0.5 sm:mt-0">
                <Camera className="w-5 h-5" />
              </div>
              <div>
                <p className="font-extrabold text-sm text-slate-900 dark:text-white m-0 flex items-center gap-2">
                  Action Required: Payment Proof Needed
                  <span className="px-2 py-0.5 rounded-full text-[10px] font-black uppercase tracking-wider bg-amber-500 text-black">
                    Verification Needed
                  </span>
                </p>
                <p className="text-[12px] text-slate-600 dark:text-slate-300 m-0 mt-1">
                  Your monthly subscription request for <strong className="text-slate-900 dark:text-white">{(proofNeededSubscription.subscription_type || "").toUpperCase()} VIP Pass</strong> requires a payment screenshot. Please upload your receipt so our team can activate your access.
                </p>
              </div>
            </div>
            <button
              onClick={() => setSubProofModal(proofNeededSubscription)}
              className="shrink-0 px-4 py-2.5 bg-amber-500 hover:bg-amber-400 text-black rounded-xl font-black text-xs transition-all shadow-md flex items-center justify-center gap-1.5 cursor-pointer border-none"
            >
              <Upload className="w-4 h-4" /> Upload Proof Screenshot
            </button>
          </div>
        )}

        {/* ── Active Subscription Banner ──────────────────────────────── */}
        {effectiveSubscription ? (
          <div className="mb-6 p-5 rounded-2xl bg-gradient-to-r from-emerald-500/15 via-emerald-500/10 to-teal-500/10 border border-emerald-500/30 shadow-sm animate-in fade-in duration-200">
            <div className="flex items-center gap-3">
              <div className="w-9 h-9 rounded-xl bg-emerald-500/20 text-emerald-600 dark:text-emerald-400 flex items-center justify-center shrink-0">
                <BadgeCheck className="w-5 h-5" />
              </div>
              <div className="flex-1 min-w-0">
                <div className="flex items-center gap-2 flex-wrap">
                  <span className="font-extrabold text-sm text-slate-900 dark:text-white">
                    {effectiveSubscription.subscription_type === "all_access"
                      ? "All-Access Monthly Subscription Active"
                      : `Monthly Subscription Active — ${effectiveSubscription.subscription_type.toUpperCase()}`}
                  </span>
                  <span className="px-2 py-0.5 rounded-full text-[10px] font-black uppercase bg-emerald-500/20 text-emerald-700 dark:text-emerald-400 border border-emerald-500/30">
                    Active
                  </span>
                </div>
                <p className="text-[12px] text-slate-500 dark:text-slate-400 m-0 mt-0.5">
                  Expires: <strong className="text-slate-700 dark:text-slate-200">
                    {new Date(effectiveSubscription.expires_at).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric" })}
                  </strong>
                  {effectiveSubscription.subscription_type === "all_access" && " — you have automatic access to all VIP packages."}
                </p>
              </div>
              <Link
                to="/subscriptions"
                search={{ renew: true }}
                className="shrink-0 px-4 py-2 bg-emerald-600 hover:bg-emerald-500 text-white rounded-xl font-bold text-[12px] transition-all flex items-center gap-1.5 no-underline"
              >
                <Repeat className="w-3.5 h-3.5" /> Renew
              </Link>
            </div>
          </div>
        ) : (
          <div className="mb-5 px-4 py-3 rounded-xl bg-emerald-500/10 border border-emerald-500/20 flex flex-col sm:flex-row sm:items-center justify-between gap-3 animate-in fade-in duration-200">
            <div className="flex items-center gap-2.5 min-w-0">
              <Repeat className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
              <p className="text-xs text-slate-700 dark:text-slate-300 m-0">
                <strong className="text-slate-900 dark:text-white font-bold">Monthly VIP Passes available:</strong> Get continuous access to all VIP packages and daily codes.
              </p>
            </div>
            <Link
              to="/subscriptions"
              className="shrink-0 px-3.5 py-1.5 bg-emerald-600 hover:bg-emerald-500 text-white rounded-lg font-bold text-[11px] transition-all shadow-sm flex items-center justify-center gap-1 no-underline self-end sm:self-auto"
            >
              View Plans →
            </Link>
          </div>
        )}

        {/* ── Recovery Package Notification Banner (Only shown if user actually qualifies or has claims) ── */}
        {recoveryPackage && recoveryPackage.availability_status === "available" && (unclaimedLostTickets.length > 0 || pendingRecoveryClaims.length > 0 || approvedRecoveryClaims.length > 0) && (
          <div className={`mb-6 p-4 rounded-xl border transition-all animate-in fade-in duration-200 ${
            unclaimedLostTickets.length > 0
              ? "bg-gradient-to-r from-emerald-500/15 via-emerald-500/10 to-teal-500/10 border-emerald-500/40 shadow-sm"
              : pendingRecoveryClaims.length > 0
              ? "bg-amber-500/10 border-amber-500/30"
              : "bg-emerald-500/10 border-emerald-500/30"
          }`}>
            <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
              <div className="flex items-start gap-3">
                <div className={`w-9 h-9 rounded-lg flex items-center justify-center shrink-0 ${
                  unclaimedLostTickets.length > 0
                    ? "bg-emerald-500/20 text-emerald-600 dark:text-emerald-400"
                    : pendingRecoveryClaims.length > 0
                    ? "bg-amber-500/20 text-amber-500"
                    : "bg-emerald-500/20 text-emerald-600 dark:text-emerald-400"
                }`}>
                  <RotateCcw className="w-4 h-4" />
                </div>
                <div>
                  <div className="flex items-center gap-2 flex-wrap">
                    <p className="font-extrabold text-sm text-slate-900 dark:text-white m-0">
                      Recovery Replacement Available
                    </p>
                    {unclaimedLostTickets.length > 0 ? (
                      <span className="px-2 py-0.5 rounded-full text-[10px] font-black uppercase tracking-wider bg-emerald-500 text-white shadow-sm flex items-center gap-1">
                        <Check className="w-3 h-3" strokeWidth={3} /> You Qualify ({unclaimedLostTickets.length} Spoilt Ticket{unclaimedLostTickets.length > 1 ? "s" : ""})
                      </span>
                    ) : pendingRecoveryClaims.length > 0 ? (
                      <span className="px-2 py-0.5 rounded-full text-[10px] font-bold uppercase tracking-wider bg-amber-500 text-white flex items-center gap-1">
                        <Clock className="w-3 h-3 animate-pulse" /> Claim Pending Review
                      </span>
                    ) : (
                      <span className="px-2 py-0.5 rounded-full text-[10px] font-bold uppercase tracking-wider bg-green-600 text-white flex items-center gap-1">
                        <ShieldCheck className="w-3 h-3" /> Replacement Unlocked
                      </span>
                    )}
                  </div>

                  <p className="text-[12px] text-slate-600 dark:text-slate-300 m-0 mt-0.5 leading-relaxed">
                    {unclaimedLostTickets.length > 0 ? (
                      <>One or more of your games were spoilt. Claim your replacement predictions below.</>
                    ) : pendingRecoveryClaims.length > 0 ? (
                      <>Your replacement claim is under review by admin. Once approved, your booking code will appear below.</>
                    ) : (
                      <>Your replacement booking code is unlocked below!</>
                    )}
                  </p>
                </div>
              </div>

              {unclaimedLostTickets.length > 0 && (
                <button
                  onClick={() => {
                    document.getElementById(`ticket-${unclaimedLostTickets[0].id}`)?.scrollIntoView({ behavior: "smooth" });
                  }}
                  className="shrink-0 px-3.5 py-1.5 bg-emerald-600 hover:bg-emerald-500 text-white rounded-lg font-bold text-xs transition-all shadow-sm flex items-center gap-1.5 cursor-pointer border-none"
                >
                  Claim Replacement ↓
                </button>
              )}
            </div>
          </div>
        )}

        {/* ── Pending Payments Banner ──────────────────────────── */}
        {activePendingPayments.length > 0 && (
          <div className="mb-6 p-4 rounded-xl bg-amber-500/10 border border-amber-500/30 text-amber-900 dark:text-amber-200 shadow-sm animate-in fade-in duration-200">
            <div className="flex items-center gap-2 mb-1.5">
              <Clock className="w-4 h-4 text-amber-500 animate-pulse" />
              <h3 className="font-extrabold text-xs text-slate-900 dark:text-white m-0">
                Payment Verification in Progress ({activePendingPayments.length})
              </h3>
            </div>
            <p className="text-[11px] text-slate-600 dark:text-slate-400 mb-3">
              {activePendingPayments.some((p: any) => isMoolre(p))
                ? "Your USSD payment prompt has been sent to your phone. Enter your MoMo PIN to authorize. Access unlocks automatically once confirmed."
                : "We received your transfer details. Access will unlock once confirmed by our team."}
            </p>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
              {activePendingPayments.map((p: any) => {
                const pkg = vipPackages.find((pkgItem: any) => pkgItem.id === p.package_id);
                const isAuto = isMoolre(p);
                const cleanRef = p.reference_code?.startsWith("moolre_")
                  ? `#${p.reference_code.slice(-6).toUpperCase()}`
                  : (p.reference_code?.length > 16 ? `#${p.reference_code.slice(0, 10)}...` : p.reference_code);

                return (
                  <div key={p.id} className="p-3.5 rounded-xl bg-white dark:bg-slate-900 border border-amber-500/20 shadow-sm flex flex-col sm:flex-row sm:items-center justify-between gap-3 overflow-hidden">
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2">
                        <span className="font-bold text-xs text-slate-900 dark:text-white truncate block">
                          {pkg?.name || p.package_id}
                        </span>
                        <span className={`px-2 py-0.5 rounded-full text-[9px] font-extrabold uppercase whitespace-nowrap ${
                          isAuto
                            ? "bg-amber-500/20 text-amber-600 dark:text-amber-400 border border-amber-500/30 flex items-center gap-1"
                            : "bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 border border-border"
                        }`}>
                          {isAuto ? <><Zap size={9} className="fill-amber-500" /> Awaiting PIN</> : "Pending"}
                        </span>
                      </div>
                      <span className="text-[11px] text-slate-500 dark:text-slate-400 block mt-0.5">
                        Ref: <strong className="font-mono text-emerald-600 dark:text-emerald-400">{cleanRef}</strong> • GH₵ {Number(p.amount).toFixed(2)}
                      </span>
                    </div>

                    <div className="flex items-center gap-2 self-end sm:self-auto">
                      {isAuto && (
                        <button
                          type="button"
                          onClick={() => verifyMoolreStatus(p)}
                          disabled={verifyingPaymentId === p.id}
                          className="px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white font-bold text-[11px] shadow-sm transition-all flex items-center gap-1 cursor-pointer border-none"
                        >
                          {verifyingPaymentId === p.id ? (
                            <><Loader2 className="w-3 h-3 animate-spin" /> Checking…</>
                          ) : (
                            <><Check className="w-3 h-3" strokeWidth={3} /> I've Paid — Unlock</>
                          )}
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => setDismissedPendingIds((prev) => [...prev, p.id])}
                        title="Dismiss"
                        className="p-1.5 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 transition-colors cursor-pointer bg-transparent border-none"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        )}

        {/* ── Payment Verification Notice Banner ─────────────────────────────── */}
        {rejectedPayments.length > 0 && !effectiveSubscription && (
          <div className="mb-8 p-5 rounded-2xl bg-amber-500/10 border border-amber-500/25 shadow-sm animate-in fade-in duration-200">
            <div className="flex items-center gap-2.5 mb-2">
              <AlertCircle className="w-5 h-5 text-amber-600 dark:text-amber-400 shrink-0" />
              <h3 className="font-extrabold text-sm text-slate-900 dark:text-white m-0">
                Payment Verification Notice ({rejectedPayments.length})
              </h3>
            </div>
            <p className="text-xs text-slate-600 dark:text-slate-400 mb-4">
              We encountered an issue confirming your recent transfer. Please review the note from our team below and resubmit when ready.
            </p>
            <div className="flex flex-col gap-3">
              {rejectedPayments.map((p: any) => {
                const pkg = vipPackages.find((pkgItem: any) => pkgItem.id === p.package_id);
                const displayName = pkg?.name || (p.package_id?.startsWith("sub_") ? p.package_id.replace(/^sub_/, "").toUpperCase().replace(/_/g, " ") + " Pass" : p.package_id);
                return (
                  <div key={p.id} className="p-4 rounded-xl bg-white dark:bg-slate-900 border border-amber-500/20 shadow-sm flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                    <div>
                      <span className="font-bold text-xs text-slate-900 dark:text-white block">
                        {displayName}
                      </span>
                      <span className="text-[11px] text-amber-800 dark:text-amber-300 font-medium block mt-1">
                        Note: {p.rejection_reason || "Unable to confirm transfer on MoMo statement. Please verify and try again."}
                      </span>
                      <span className="text-[11px] text-slate-500 dark:text-slate-400 mt-1 block">
                        Ref: <strong className="font-mono">{p.reference_code}</strong> • GHS {Number(p.amount).toFixed(2)}
                      </span>
                    </div>
                    <div className="flex items-center gap-2 self-end sm:self-auto">
                      <Link
                        to="/checkout"
                        search={{ pkgId: p.package_id }}
                        className="shrink-0 px-4 py-2 bg-emerald-600 hover:bg-emerald-500 text-white rounded-xl font-bold text-xs transition-all flex items-center gap-1.5 no-underline shadow-sm"
                      >
                        <RotateCcw className="w-3.5 h-3.5" /> Resubmit Details
                      </Link>
                      <button
                        type="button"
                        onClick={() => setDismissedRejectedIds((prev) => [...prev, p.id])}
                        title="Dismiss notice"
                        className="p-1.5 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 transition-colors cursor-pointer bg-transparent border-none"
                      >
                        <X className="w-4 h-4" />
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        )}

        {/* ── Section title ───────────────────────────────────────────── */}
        <div className="flex justify-between items-center mb-6">
          <h2 className="text-lg font-extrabold text-slate-900 dark:text-white m-0 flex items-center gap-2.5">
            <Ticket className="w-5 h-5 text-green-500" />
            {effectiveSubscription ? "My VIP Packages & Tickets" : "My Tickets"}
          </h2>
          <Link to="/predictions" className="text-[11px] font-bold text-green-600 dark:text-green-500 flex items-center gap-1 hover:underline">
            Browse packages <ExternalLink className="w-[13px] h-[13px]" />
          </Link>
        </div>

        {/* ── Empty state ─────────────────────────────────────────────── */}
        {ticketsLoading ? (
          <div className="bg-white dark:bg-slate-900/50 rounded-xl p-14 text-center border border-slate-200 dark:border-white/10 shadow-sm">
            <p className="text-slate-500 dark:text-slate-400 text-sm font-medium m-0">Loading your tickets...</p>
          </div>
        ) : userTickets.length === 0 && unlockedPackagesToShow.length === 0 ? (
          <div className="bg-white dark:bg-slate-900/50 rounded-xl p-14 text-center border border-slate-200 dark:border-white/10 shadow-sm">
            <Ticket className="w-10 h-10 text-slate-300 dark:text-slate-600 mx-auto mb-4" />
            <p className="font-bold text-slate-700 dark:text-slate-200 text-[13px] mb-1.5">No tickets yet</p>
            <p className="text-slate-500 dark:text-slate-400 text-[11px] mb-5">
              Purchase a VIP package and your booking code will appear here.
            </p>
            <Link to="/predictions" className="inline-block py-2.5 px-7 bg-slate-900 dark:bg-green-500 text-white dark:text-black rounded-lg font-bold text-sm transition-colors hover:bg-slate-800 dark:hover:bg-green-600">
              View Packages
            </Link>
          </div>
        ) : (
          <div className="flex flex-col gap-7">
            {/* ── Unlocked Active VIP Packages (from All-Access / VIP Subscriptions) ── */}
            {unlockedPackagesToShow.map((pkg: any) => {
              const rawSels = vipSelections.filter((s: any) => s.package_id === pkg.id);
              const sels = rawSels.map((sel: any) => ({
                ...sel,
                result_status: sel.result_status || "pending",
              }));

              let result = "pending";
              if (sels.length > 0) {
                if (sels.some((s: any) => s.result_status === "lost")) {
                  result = "lost";
                } else if (sels.every((s: any) => s.result_status === "won")) {
                  result = "won";
                } else {
                  result = "pending";
                }
              }

              return (
                <div key={`unlocked-${pkg.id}`} id={`package-${pkg.id}`} className="bg-white dark:bg-slate-900/60 backdrop-blur-xl rounded-xl overflow-hidden border border-slate-200 dark:border-white/10 shadow-lg dark:shadow-2xl dark:shadow-black/50 transition-colors scroll-mt-24">
                  {/* Card top bar */}
                  <div className={`h-1 ${result === "won" ? "bg-green-500" : result === "lost" ? "bg-red-500" : "bg-gradient-to-r from-emerald-500 to-teal-500"}`} />

                  {/* Header */}
                  <div className="px-7 py-5 border-b border-slate-100 dark:border-white/5 bg-slate-50 dark:bg-black/20 flex justify-between items-center flex-wrap gap-3">
                    <div>
                      <div className="flex items-center gap-2.5 flex-wrap">
                        <h3 className="text-lg font-extrabold text-slate-900 dark:text-white m-0">
                          {pkg.name}
                        </h3>
                        <span className="px-2.5 py-0.5 rounded-full text-[10px] font-black uppercase tracking-wider bg-emerald-500/20 text-emerald-700 dark:text-emerald-400 border border-emerald-500/30 flex items-center gap-1">
                          <Crown className="w-3 h-3 text-amber-500 dark:text-amber-400" />
                          Unlocked via VIP Pass
                        </span>
                      </div>
                      <p className="text-[10px] text-slate-500 dark:text-slate-400 font-medium m-0 mt-1">
                        Active Continuous Access — VIP Pass Member
                      </p>
                    </div>
                    <ResultBadge result={result} />
                  </div>

                  <div className="p-7">
                    {/* Booking code */}
                    <div className="mb-7">
                      <div className="p-5 bg-green-50 dark:bg-green-500/10 rounded-xl border border-green-200 dark:border-green-500/20">
                        <p className="text-[9px] font-bold text-slate-500 dark:text-slate-400 uppercase tracking-wider mb-2">Booking Code</p>
                        {pkg.booking_code ? (
                          <div className="flex items-center justify-between gap-3 flex-wrap">
                            <p className="text-2xl font-black text-green-800 dark:text-green-400 m-0 font-mono tracking-widest">{pkg.booking_code}</p>
                            <button
                              onClick={() => handleCopyCode(pkg.booking_code, pkg.id)}
                              className="px-3.5 py-1.5 rounded-lg bg-green-600 hover:bg-green-500 text-white font-bold text-xs flex items-center gap-1.5 transition-colors cursor-pointer border-none shadow-sm"
                            >
                              {copiedPkgId === pkg.id ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                              {copiedPkgId === pkg.id ? "Copied!" : "Copy Code"}
                            </button>
                          </div>
                        ) : (
                          <p className="text-[13px] text-slate-400 dark:text-slate-500 m-0">Booking code will be updated shortly for this batch.</p>
                        )}
                      </div>
                    </div>

                    {/* Selections table */}
                    <h4 className="text-[11px] font-bold text-slate-700 dark:text-slate-300 uppercase tracking-wider mb-3.5">
                      Selections ({sels.length})
                    </h4>

                    <div className="border border-slate-200 dark:border-white/10 rounded-xl overflow-hidden bg-white dark:bg-transparent">
                      <div className="overflow-x-auto">
                        <table className="w-full border-collapse">
                          <thead>
                            <tr className="bg-slate-50 dark:bg-black/40 text-left border-b border-slate-200 dark:border-white/10">
                              <th className="p-3 text-[10px] font-semibold text-slate-500 dark:text-slate-400">Match</th>
                              <th className="p-3 text-[10px] font-semibold text-slate-500 dark:text-slate-400">Prediction</th>
                              <th className="p-3 text-[10px] font-semibold text-slate-500 dark:text-slate-400 text-right">Result</th>
                            </tr>
                          </thead>
                          <tbody>
                            {sels.map((sel: any, i: number) => {
                              const fix = resolveFixture(sel);
                              const matchLabel = sel.match || (fix ? `${fix.home_team} vs ${fix.away_team}` : "—");
                              const compLabel = sel.competition || fix?.competition || "";
                              const timeLabel = sel.match_time || fix?.match_time || "";
                              return (
                                <tr key={sel.id} className={`${i < sels.length - 1 ? 'border-b border-slate-100 dark:border-white/5' : ''}`}>
                                  <td className="p-3.5 text-[12px] font-semibold text-slate-900 dark:text-slate-200">
                                    {matchLabel}
                                    {(compLabel || timeLabel) && <div className="text-[10px] text-slate-500 dark:text-slate-400 font-normal mt-0.5">{compLabel}{compLabel && timeLabel ? " • " : ""}{timeLabel}</div>}
                                  </td>
                                  <td className="p-3.5 text-[12px] font-bold text-green-600 dark:text-green-500">
                                    {sel.prediction}
                                  </td>
                                  <td className="p-3.5 text-right">
                                    <ResultBadge result={sel.result_status || "completed"} />
                                  </td>
                                </tr>
                              );
                            })}
                            {sels.length === 0 && (
                              <tr>
                                <td colSpan={3} className="p-5 text-center text-slate-400 dark:text-slate-500 text-[12px]">
                                  Predictions are being prepared for this package.
                                </td>
                              </tr>
                            )}
                          </tbody>
                        </table>
                      </div>
                    </div>
                  </div>
                </div>
              );
            })}

            {userTickets.map((ticket) => {
              const isRecoveryTicket = ticket.package_id === "recovery";
              const pkg = vipPackages.find((p) => p.id === ticket.package_id) || (isRecoveryTicket ? { id: "recovery", name: "Recovery Package 🔄", price: 0, booking_code: ticket.booking_code } : null);
              if (!pkg) return null;
              
              const isValidTicket = isRecoveryTicket ? true : isTicketValidForPackage(ticket, pkg);
              // Get selections: if valid batch with selections, use live selections; else use ticket snapshot
              const rawSels = (isValidTicket && vipSelections.filter((s) => s.package_id === pkg.id).length > 0)
                ? vipSelections.filter((s) => s.package_id === pkg.id)
                : (ticket.snapshot || []);

              // Resolve latest live result status for each selection
              const sels = rawSels.map((sel: any) => {
                const live = vipSelections.find((s) => s.id === sel.id || (s.fixture_id && s.fixture_id === sel.fixture_id));
                const status = live?.result_status || sel.result_status || "pending";
                return {
                  ...sel,
                  result_status: status,
                };
              });

              // Compute the true ticket result
              let result = "pending";
              if (sels.length > 0) {
                if (sels.some((s: any) => s.result_status === "lost")) {
                  result = "lost";
                } else if (sels.every((s: any) => s.result_status === "won")) {
                  result = "won";
                } else {
                  result = "pending";
                }
              } else if (!isValidTicket) {
                result = "completed";
              }

              // The booking code the user actually bought (snapshot), falls back to current pkg code if still valid
              const displayBookingCode = ticket.booking_code || (isValidTicket ? pkg.booking_code : null);

              // Check if there is an existing recovery request for this ticket
              const ticketRecovery = userRecoveryRequests.find((r: any) => r.ticket_id === ticket.id);

              // Check if recovery package is currently active & eligible for this ticket's package
              const isRecoveryAvailable =
                recoveryPackage &&
                recoveryPackage.availability_status === "available" &&
                (recoveryPackage.target_packages === "all" ||
                  !recoveryPackage.target_packages ||
                  recoveryPackage.target_packages.split(",").map((s: string) => s.trim()).includes(ticket.package_id));

              return (
                <div key={ticket.id} id={`ticket-${ticket.id}`} className="bg-white dark:bg-slate-900/60 backdrop-blur-xl rounded-xl overflow-hidden border border-slate-200 dark:border-white/10 shadow-lg dark:shadow-2xl dark:shadow-black/50 transition-colors scroll-mt-24">
                  {/* Card top bar */}
                  <div className={`h-1 ${result === "won" ? "bg-green-500" : result === "lost" ? "bg-red-500" : isRecoveryTicket ? "bg-emerald-500" : "bg-green-500"}`} />

                  {/* Header */}
                  <div className="px-7 py-5 border-b border-slate-100 dark:border-white/5 bg-slate-50 dark:bg-black/20 flex justify-between items-center flex-wrap gap-3">
                    <div>
                      <div className="flex items-center gap-2.5">
                        <h3 className="text-lg font-extrabold text-slate-900 dark:text-white m-0">
                          {isRecoveryTicket ? "Recovery VIP Package 🔄" : pkg.name}
                        </h3>
                        {isRecoveryTicket && (
                          <span className="px-2 py-0.5 rounded text-[10px] font-black uppercase tracking-wider bg-emerald-500/20 text-emerald-700 dark:text-emerald-400 border border-emerald-500/30">
                            Unlocked via Recovery
                          </span>
                        )}
                      </div>
                      <p className="text-[10px] text-slate-500 dark:text-slate-400 font-medium m-0 mt-1">
                        Purchased: {new Date(ticket.purchased_at).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric", hour: "2-digit", minute: "2-digit" })}
                      </p>
                    </div>
                    <ResultBadge result={result} />
                  </div>

                  <div className="p-7">

                    {/* Booking code */}
                    <div className="mb-7">
                      <div className="p-5 bg-green-50 dark:bg-green-500/10 rounded-xl border border-green-200 dark:border-green-500/20">
                        <p className="text-[9px] font-bold text-slate-500 dark:text-slate-400 uppercase tracking-wider mb-2">Booking Code</p>
                        {displayBookingCode ? (
                          <div className="flex items-center justify-between gap-3 flex-wrap">
                            <p className="text-2xl font-black text-green-800 dark:text-green-400 m-0 font-mono tracking-widest">{displayBookingCode}</p>
                            <button
                              onClick={() => handleCopyCode(displayBookingCode, ticket.id)}
                              className="px-3.5 py-1.5 rounded-lg bg-green-600 hover:bg-green-500 text-white font-bold text-xs flex items-center gap-1.5 transition-colors cursor-pointer border-none shadow-sm"
                            >
                              {copiedPkgId === ticket.id ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                              {copiedPkgId === ticket.id ? "Copied!" : "Copy Code"}
                            </button>
                          </div>
                        ) : (
                          <p className="text-[13px] text-slate-400 dark:text-slate-500 m-0">{isValidTicket ? "Not set yet" : "This package has been updated — your booking code was for the previous batch."}</p>
                        )}
                      </div>
                    </div>

                    {/* Selections table */}
                    <h4 className="text-[11px] font-bold text-slate-700 dark:text-slate-300 uppercase tracking-wider mb-3.5">
                      Selections ({sels.length})
                    </h4>

                    <div className="border border-slate-200 dark:border-white/10 rounded-xl overflow-hidden bg-white dark:bg-transparent">
                      <div className="overflow-x-auto">
                        <table className="w-full border-collapse">
                          <thead>
                            <tr className="bg-slate-50 dark:bg-black/40 text-left border-b border-slate-200 dark:border-white/10">
                              <th className="p-3 text-[10px] font-semibold text-slate-500 dark:text-slate-400">Match</th>
                              <th className="p-3 text-[10px] font-semibold text-slate-500 dark:text-slate-400">Prediction</th>
                              <th className="p-3 text-[10px] font-semibold text-slate-500 dark:text-slate-400 text-right">Result</th>
                            </tr>
                          </thead>
                          <tbody>
                            {sels.map((sel: any, i: number) => {
                              const fix = resolveFixture(sel);
                              const matchLabel = sel.match || (fix ? `${fix.home_team} vs ${fix.away_team}` : "—");
                              const compLabel = sel.competition || fix?.competition || "";
                              const timeLabel = sel.match_time || fix?.match_time || "";
                              return (
                                <tr key={sel.id} className={`${i < sels.length - 1 ? 'border-b border-slate-100 dark:border-white/5' : ''}`}>
                                  <td className="p-3.5 text-[12px] font-semibold text-slate-900 dark:text-slate-200">
                                    {matchLabel}
                                    {(compLabel || timeLabel) && <div className="text-[10px] text-slate-500 dark:text-slate-400 font-normal mt-0.5">{compLabel}{compLabel && timeLabel ? " • " : ""}{timeLabel}</div>}
                                  </td>
                                  <td className="p-3.5 text-[12px] font-bold text-green-600 dark:text-green-500">
                                    {sel.prediction}
                                  </td>
                                  <td className="p-3.5 text-right">
                                    <ResultBadge result={sel.result_status || "completed"} />
                                  </td>
                                </tr>
                              );
                            })}
                            {sels.length === 0 && (
                              <tr>
                                <td colSpan={4} className="p-5 text-center text-slate-400 dark:text-slate-500 text-[12px]">
                                  Selections will appear here once added.
                                </td>
                              </tr>
                            )}
                          </tbody>
                        </table>
                      </div>
                    </div>

                    {/* ── RECOVERY BOX (For Lost/Spoilt Games) ────────────────── */}
                    {result === "lost" && !isRecoveryTicket && (
                      <div className="mt-6 pt-6 border-t border-slate-100 dark:border-white/5">
                        {ticketRecovery?.status === "pending" ? (
                          <div className="p-4 rounded-xl bg-amber-500/10 border border-amber-500/30 flex items-start gap-3 text-amber-900 dark:text-amber-200 animate-in fade-in">
                            <Clock className="w-5 h-5 text-amber-500 shrink-0 mt-0.5 animate-pulse" />
                            <div>
                              <p className="font-extrabold text-xs m-0">Recovery Verification in Progress</p>
                              <p className="text-[11px] text-amber-800/80 dark:text-amber-300/80 m-0 mt-1">
                                We received your recovery proof. Our admin team will verify it shortly, and your replacement recovery package will unlock automatically in your dashboard.
                              </p>
                            </div>
                          </div>
                        ) : ticketRecovery?.status === "approved" ? (
                          <div className="p-4 rounded-xl bg-green-500/10 border border-green-500/30 flex items-start gap-3 text-green-900 dark:text-green-200 animate-in fade-in">
                            <ShieldCheck className="w-5 h-5 text-green-500 shrink-0 mt-0.5" />
                            <div>
                              <p className="font-extrabold text-xs m-0">Recovery Claim Verified & Opened</p>
                              <p className="text-[11px] text-green-800/80 dark:text-green-300/80 m-0 mt-1">
                                Your proof was confirmed. Your Recovery VIP Package has been opened above with active predictions and booking code.
                              </p>
                            </div>
                          </div>
                        ) : ticketRecovery?.status === "rejected" ? (
                          <div className="p-4 rounded-xl bg-red-500/10 border border-red-500/30 flex items-start gap-3 text-red-900 dark:text-red-200 animate-in fade-in">
                            <X className="w-5 h-5 text-red-500 shrink-0 mt-0.5" />
                            <div>
                              <p className="font-extrabold text-xs m-0">Recovery Request Declined</p>
                              <p className="text-[11px] text-red-800/80 dark:text-red-300/80 m-0 mt-1">
                                Reason: {ticketRecovery.rejection_reason || "Unable to verify previous purchase slip or payment details."}
                              </p>
                            </div>
                          </div>
                        ) : !RECOVERY_CLAIMS_ENABLED ? (
                          <div className="p-4 rounded-xl bg-amber-500/10 border border-amber-500/20 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 text-amber-900 dark:text-amber-200 animate-in fade-in">
                            <div className="flex items-start gap-3">
                              <RotateCcw className="w-5 h-5 text-amber-500 shrink-0 mt-0.5" />
                              <div>
                                <div className="flex items-center gap-2">
                                  <p className="font-extrabold text-xs m-0">Game Spoilt? Free Recovery Package</p>
                                  <span className="px-2 py-0.5 rounded text-[10px] font-black uppercase tracking-wider bg-amber-500/20 text-amber-700 dark:text-amber-300 border border-amber-500/30">
                                    Coming Soon
                                  </span>
                                </div>
                                <p className="text-[11px] text-amber-800/80 dark:text-amber-300/80 m-0 mt-1">
                                  Our replacement recovery claim system is being finalized. Free replacement claims for spoilt games will open later today.
                                </p>
                              </div>
                            </div>
                            <span className="w-full sm:w-auto px-4 py-2 bg-slate-200/60 dark:bg-slate-800/60 text-slate-500 dark:text-slate-400 rounded-lg font-bold text-xs shrink-0 text-center cursor-not-allowed">
                              Claims Opening Soon
                            </span>
                          </div>
                        ) : isRecoveryAvailable ? (
                          <div className="p-4 rounded-xl bg-emerald-500/10 border border-emerald-500/30 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4 text-emerald-900 dark:text-emerald-200 animate-in fade-in">
                            <div className="flex items-start gap-3">
                              <RotateCcw className="w-5 h-5 text-emerald-500 shrink-0 mt-0.5" />
                              <div>
                                <p className="font-extrabold text-xs m-0">Game Spoilt? Claim Replacement Recovery 🔄</p>
                                <p className="text-[11px] text-emerald-800/80 dark:text-emerald-300/80 m-0 mt-1">
                                  Because this ticket was spoilt, you qualify for a replacement recovery package. Upload your purchase proof to submit for admin confirmation.
                                </p>
                              </div>
                            </div>
                            <button
                              onClick={() => {
                                setClaimModalTicket(ticket);
                                setSenderName(user?.user_metadata?.full_name || displayName);
                                setClaimError(null);
                              }}
                              className="w-full sm:w-auto px-5 py-2.5 bg-emerald-600 hover:bg-emerald-500 text-white rounded-lg font-bold text-xs shrink-0 cursor-pointer transition-all shadow-sm flex items-center justify-center gap-2"
                            >
                              <Upload size={14} /> Claim Recovery Package
                            </button>
                          </div>
                        ) : (
                          <div className="p-4 rounded-xl bg-slate-100 dark:bg-white/5 border border-slate-200 dark:border-white/10 flex items-center gap-3 text-slate-500 dark:text-slate-400">
                            <AlertCircle className="w-4 h-4 text-slate-400 shrink-0" />
                            <p className="text-xs font-semibold m-0">
                              There is no recovery package available for this game at the moment.
                            </p>
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
        {user?.id && (
          <div className="mt-8 space-y-5">
            <LoyaltyPointsCard userId={user.id} />
            <ReferralCard userId={user.id} />
          </div>
        )}
      </main>

      {/* ── CLAIM RECOVERY MODAL ─────────────────────────────────────── */}
      {claimModalTicket && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-sm animate-in fade-in duration-200"
          onClick={() => !submittingClaim && setClaimModalTicket(null)}
        >
          <div
            className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-white/10 shadow-2xl w-full max-w-lg overflow-hidden animate-in zoom-in-95 duration-200"
            onClick={(e) => e.stopPropagation()}
          >
            {/* Modal Header */}
            <div className="px-6 py-5 border-b border-slate-100 dark:border-white/5 flex items-center justify-between bg-slate-50 dark:bg-black/20">
              <div className="flex items-center gap-2.5">
                <div className="w-8 h-8 rounded-lg bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 flex items-center justify-center">
                  <RotateCcw size={16} />
                </div>
                <div>
                  <h3 className="font-extrabold text-base text-slate-900 dark:text-white m-0">
                    Claim Recovery Package
                  </h3>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400 m-0">
                    Upload your proof to unlock today's recovery game
                  </p>
                </div>
              </div>
              <button
                disabled={submittingClaim}
                onClick={() => setClaimModalTicket(null)}
                className="w-8 h-8 rounded-lg flex items-center justify-center text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-white/5 transition-colors cursor-pointer border-none bg-transparent"
              >
                <X size={16} />
              </button>
            </div>

            {/* Modal Body */}
            <form onSubmit={handleSubmitClaim} className="p-6 flex flex-col gap-4">
              
              {/* Error banner if any */}
              {claimError && (
                <div className="p-3.5 rounded-xl bg-red-500/10 border border-red-500/30 flex items-start gap-2.5 text-red-600 dark:text-red-400 text-xs animate-in fade-in">
                  <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-red-500" />
                  <div className="flex-1">
                    <p className="font-bold m-0">{claimError}</p>
                  </div>
                </div>
              )}

              {/* Spoilt Ticket Info Banner */}
              <div className="p-3.5 rounded-xl bg-slate-100 dark:bg-white/5 border border-slate-200 dark:border-white/10 flex items-center justify-between text-xs">
                <div>
                  <span className="text-slate-500 dark:text-slate-400 text-[10px] uppercase font-bold block">
                    Spoilt VIP Package
                  </span>
                  <span className="font-extrabold text-slate-900 dark:text-white">
                    {vipPackages.find((p) => p.id === claimModalTicket.package_id)?.name || claimModalTicket.package_id}
                  </span>
                </div>
                <div className="text-right">
                  <span className="text-slate-500 dark:text-slate-400 text-[10px] uppercase font-bold block">
                    Purchase Date
                  </span>
                  <span className="font-semibold text-slate-700 dark:text-slate-300">
                    {new Date(claimModalTicket.purchased_at).toLocaleDateString("en-GB", { day: "numeric", month: "short" })}
                  </span>
                </div>
              </div>

              {/* Sender Name */}
              <div>
                <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1.5">
                  Your Full Name <span className="text-red-500">*</span>
                </label>
                <input
                  type="text"
                  required
                  placeholder="e.g. John Doe"
                  value={senderName}
                  onChange={(e) => setSenderName(e.target.value)}
                  className="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 dark:border-white/10 bg-slate-50 dark:bg-white/5 text-slate-900 dark:text-white text-xs outline-none focus:ring-2 focus:ring-emerald-500/30 focus:border-emerald-500"
                />
              </div>



              {/* Proof Screenshot Upload */}
              <div>
                <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1.5">
                  Upload Proof Screenshot <span className="text-red-500">*</span>
                </label>
                
                <input
                  type="file"
                  ref={fileInputRef}
                  accept="image/*"
                  onChange={handleFileChange}
                  className="hidden"
                />

                {!proofPreview ? (
                  <div
                    onClick={() => fileInputRef.current?.click()}
                    className="border-2 border-dashed border-slate-300 dark:border-white/20 rounded-xl p-5 text-center cursor-pointer hover:border-emerald-500 hover:bg-emerald-500/5 transition-all flex flex-col items-center justify-center gap-2"
                  >
                    <div className="w-10 h-10 rounded-full bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 flex items-center justify-center">
                      <Camera size={18} />
                    </div>
                    <div>
                      <p className="text-xs font-bold text-slate-800 dark:text-slate-200 m-0">
                        Click to upload slip or payment screenshot
                      </p>
                      <p className="text-[10px] text-slate-400 mt-0.5 m-0">
                        PNG, JPG, WEBP up to 10MB
                      </p>
                    </div>
                  </div>
                ) : (
                  <div className="relative rounded-xl overflow-hidden border border-slate-200 dark:border-white/10 bg-slate-100 dark:bg-black/40 p-2 flex items-center justify-between">
                    <div className="flex items-center gap-3">
                      <img
                        src={proofPreview}
                        alt="Proof preview"
                        className="w-12 h-12 object-cover rounded-lg border border-slate-200 dark:border-white/10"
                      />
                      <div className="min-w-0">
                        <p className="text-xs font-bold text-slate-900 dark:text-white truncate max-w-[200px] m-0">
                          {proofFile?.name}
                        </p>
                        <p className="text-[10px] text-slate-400 m-0">
                          {((proofFile?.size || 0) / (1024 * 1024)).toFixed(2)} MB • Ready
                        </p>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        setProofFile(null);
                        setProofPreview(null);
                      }}
                      className="p-2 text-red-500 hover:bg-red-500/10 rounded-lg transition-colors cursor-pointer border-none bg-transparent"
                    >
                      <Trash2 size={16} />
                    </button>
                  </div>
                )}
              </div>



              <p className="text-[11px] text-slate-500 dark:text-slate-400 m-0">
                🔒 Works once per spoilt ticket. Opens once confirmed by admin.
              </p>

              {/* Modal Actions */}
              <div className="flex items-center justify-end gap-3 pt-3 border-t border-slate-100 dark:border-white/5 mt-2">
                <button
                  type="button"
                  disabled={submittingClaim}
                  onClick={() => setClaimModalTicket(null)}
                  className="px-4 py-2.5 rounded-xl border border-slate-200 dark:border-white/10 text-slate-600 dark:text-slate-300 font-bold text-xs hover:bg-slate-100 dark:hover:bg-white/5 transition-colors cursor-pointer bg-transparent"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={submittingClaim}
                  className="px-6 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white font-extrabold text-xs shadow-md shadow-emerald-600/20 transition-all cursor-pointer border-none flex items-center gap-2 disabled:opacity-60"
                >
                  {submittingClaim ? (
                    <>
                      <Clock size={14} className="animate-spin" /> Submitting...
                    </>
                  ) : (
                    <>
                      <Check size={14} /> Submit Proof for Verification
                    </>
                  )}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* ── Sub Proof Upload Modal ── */}
      {subProofModal && (
        <div className="fixed inset-0 z-50 bg-black/70 flex items-center justify-center p-4">
          <div className="bg-white dark:bg-slate-900 rounded-2xl max-w-md w-full p-6 shadow-2xl border border-slate-200 dark:border-white/10 animate-in fade-in zoom-in-95 duration-150">
            <div className="flex items-center justify-between mb-4">
              <h3 className="text-base font-black text-slate-900 dark:text-white flex items-center gap-2 m-0">
                <Camera className="w-5 h-5 text-amber-500" />
                Upload Subscription Payment Proof
              </h3>
              <button
                onClick={() => {
                  setSubProofModal(null);
                  setSubProofFile(null);
                  setSubProofPreview(null);
                }}
                className="text-slate-400 hover:text-slate-600 dark:hover:text-white bg-transparent border-none cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <p className="text-xs text-slate-500 dark:text-slate-400 mb-4">
              Upload your Mobile Money transfer receipt or transaction screenshot for fast verification.
            </p>

            <div className="space-y-4">
              <label
                htmlFor="sub-proof-upload"
                className="border-2 border-dashed border-slate-300 dark:border-white/15 rounded-xl p-5 flex flex-col items-center justify-center cursor-pointer hover:border-amber-500 dark:hover:border-amber-400 transition-colors block text-center"
              >
                {subProofPreview ? (
                  <div className="relative w-full">
                    <img src={subProofPreview} alt="Proof Preview" className="max-h-48 rounded-lg mx-auto object-contain" />
                    <p className="text-[11px] text-emerald-600 dark:text-emerald-400 font-bold mt-2">✓ Screenshot selected (click to change)</p>
                  </div>
                ) : (
                  <>
                    <Upload className="w-8 h-8 text-slate-400 mb-2" />
                    <span className="text-xs font-bold text-slate-700 dark:text-slate-300">Click to choose screenshot or drag and drop</span>
                    <span className="text-[10px] text-slate-400 mt-1">PNG, JPG, WEBP up to 5MB</span>
                  </>
                )}
                <input
                  id="sub-proof-upload"
                  type="file"
                  accept="image/*"
                  className="hidden"
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    if (f) {
                      setSubProofFile(f);
                      const r = new FileReader();
                      r.onload = () => setSubProofPreview(r.result as string);
                      r.readAsDataURL(f);
                    }
                  }}
                />
              </label>

              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setSubProofModal(null);
                    setSubProofFile(null);
                    setSubProofPreview(null);
                  }}
                  className="flex-1 py-2.5 rounded-xl border border-slate-200 dark:border-white/10 text-xs font-bold text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-white/5 cursor-pointer bg-transparent"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={handleUploadSubscriptionProof}
                  disabled={uploadingSubProof || !subProofFile}
                  className="flex-1 py-2.5 rounded-xl bg-amber-500 hover:bg-amber-400 disabled:opacity-50 text-black text-xs font-black cursor-pointer border-none shadow-md"
                >
                  {uploadingSubProof ? "Uploading..." : "Submit Proof"}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      <SiteFooter />
    </div>
  );
}
