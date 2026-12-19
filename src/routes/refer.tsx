import { createFileRoute, Link } from "@tanstack/react-router";
import { SiteHeader } from "@/components/site-header";
import { SiteFooter } from "@/components/site-footer";
import { ReferralCard } from "@/components/referral-card";
import { useAuth } from "@/lib/auth-context";

export const Route = createFileRoute("/refer")({
  head: () => ({
    meta: [
      { title: "Refer & Earn Free VIP — A1-TIPSDECK" },
      {
        name: "description",
        content:
          "Invite friends to A1-TIPSDECK using your personal referral link and earn a free VIP 1 pass for every 3 friends who purchase.",
      },
      { property: "og:title", content: "Refer & Earn Free VIP — A1-TIPSDECK" },
      {
        property: "og:description",
        content: "Share your link, invite 3 paying friends, and unlock a free VIP 1 pass.",
      },
      { property: "og:url", content: "https://www.a1-tipsdeck.com/refer" },
    ],
    links: [{ rel: "canonical", href: "https://www.a1-tipsdeck.com/refer" }],
  }),
  component: ReferPage,
});

const steps = [
  {
    number: "1",
    title: "Share your personal link",
    body: "Copy your unique link below and send it to friends on WhatsApp, Telegram, or X.",
  },
  {
    number: "2",
    title: "Friends join and buy VIP",
    body: "When a friend creates an account through your link and completes any VIP or subscription purchase, it counts toward your total.",
  },
  {
    number: "3",
    title: "Unlock free VIP 1",
    body: "Every 3 paid referrals unlocks a free VIP 1 pass directly on your account.",
  },
];

const faqs = [
  {
    q: "Who counts as a qualified referral?",
    a: "Anyone who registers using your referral link and completes at least one verified VIP package or monthly subscription payment (Ghana MoMo or Nigeria bank transfer).",
  },
  {
    q: "Is there a limit to how many free VIP passes I can earn?",
    a: "No. Every 3 paying friends you invite earns another free VIP 1 pass.",
  },
  {
    q: "Where do I track my referrals?",
    a: "Your live referral count appears on this page and inside your dashboard as soon as friends sign up and pay.",
  },
];

function ReferPage() {
  const { user } = useAuth();

  return (
    <div className="min-h-screen flex flex-col bg-background text-foreground">
      <SiteHeader />

      <main className="flex-1 w-full max-w-4xl mx-auto px-5 py-12 sm:py-16 space-y-12">
        {/* Header */}
        <section className="space-y-3">
          <h1 className="text-3xl sm:text-4xl font-semibold tracking-tight text-foreground m-0">
            Refer friends, earn free VIP
          </h1>
          <p className="text-sm sm:text-base text-muted-foreground max-w-2xl m-0 leading-relaxed">
            Share your personal link with friends who bet on football. Earn +25 loyalty points for every friend who buys a VIP package, plus a free VIP 1 pass for every 3 paid referrals.
          </p>
        </section>

        {/* Active Referral Box (or Sign-up CTA for guests) */}
        <section>
          {user?.id ? (
            <ReferralCard userId={user.id} />
          ) : (
            <div className="rounded-xl border border-border bg-card p-6 sm:p-8 flex flex-col sm:flex-row sm:items-center justify-between gap-6 shadow-xs">
              <div className="space-y-1.5">
                <h2 className="text-base font-semibold text-foreground m-0">
                  Get your personal referral link
                </h2>
                <p className="text-sm text-muted-foreground m-0">
                  Create a free account or log in to copy your link and track your referrals.
                </p>
              </div>
              <div className="flex items-center gap-2.5 shrink-0">
                <Link
                  to="/register"
                  className="px-4 py-2.5 rounded-lg bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-semibold no-underline transition-colors duration-150"
                >
                  Create account
                </Link>
                <Link
                  to="/login"
                  className="px-4 py-2.5 rounded-lg border border-border bg-card hover:bg-section text-foreground text-xs font-semibold no-underline transition-colors duration-150"
                >
                  Log in
                </Link>
              </div>
            </div>
          )}
        </section>

        {/* 3-Step Onboarding */}
        <section className="space-y-5">
          <h2 className="text-lg font-semibold text-foreground m-0">How it works</h2>
          <ol className="grid grid-cols-1 md:grid-cols-3 gap-4 list-none p-0 m-0">
            {steps.map((step) => (
              <li
                key={step.number}
                className="rounded-xl border border-border bg-card p-5 space-y-2.5 shadow-xs"
              >
                <span className="inline-flex items-center justify-center w-7 h-7 rounded-lg bg-emerald-50 dark:bg-emerald-500/15 text-emerald-800 dark:text-emerald-300 text-xs font-semibold tabular-nums">
                  {step.number}
                </span>
                <h3 className="text-sm font-semibold text-foreground m-0">
                  {step.title}
                </h3>
                <p className="text-xs text-muted-foreground leading-relaxed m-0">
                  {step.body}
                </p>
              </li>
            ))}
          </ol>
        </section>

        {/* Quick FAQ */}
        <section className="space-y-4">
          <h2 className="text-lg font-semibold text-foreground m-0">Common questions</h2>
          <div className="divide-y divide-border rounded-xl border border-border bg-card overflow-hidden shadow-xs">
            {faqs.map((item) => (
              <div key={item.q} className="p-5 space-y-1.5">
                <h3 className="text-sm font-semibold text-foreground m-0">{item.q}</h3>
                <p className="text-xs text-muted-foreground leading-relaxed m-0">{item.a}</p>
              </div>
            ))}
          </div>
        </section>
      </main>

      <SiteFooter />
    </div>
  );
}
