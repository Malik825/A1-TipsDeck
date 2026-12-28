import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useState } from "react";
import { z } from "zod";
import { toast } from "sonner";
import { Eye, EyeOff, Loader2 } from "lucide-react";
import { AuthShell, AuthField } from "@/components/auth-shell";
import { supabase } from "@/lib/supabase";

export const Route = createFileRoute("/login")({
  head: () => ({
    meta: [
      { title: "Log in — A1-TIPSDECK" },
      {
        name: "description",
        content: "Log in to your A1-TIPSDECK account to access daily VIP sports analytics.",
      },
      { property: "og:title", content: "Log in — A1-TIPSDECK" },
      {
        property: "og:description",
        content: "Access your A1-TIPSDECK dashboard and today's expert football tips.",
      },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
  }),
  component: LoginPage,
});

const schema = z.object({
  email: z.string().trim().email({ message: "Enter a valid email address" }).max(255),
  password: z.string().min(6, { message: "Password must be at least 6 characters" }).max(72),
});

function LoginPage() {
  const navigate = useNavigate();
  const [show, setShow] = useState(false);
  const [loading, setLoading] = useState(false);
  const [errors, setErrors] = useState<Record<string, string>>({});

  function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    const parsed = schema.safeParse({
      email: String(form.get("email") ?? ""),
      password: String(form.get("password") ?? ""),
    });
    if (!parsed.success) {
      const next: Record<string, string> = {};
      for (const issue of parsed.error.issues) next[String(issue.path[0])] = issue.message;
      setErrors(next);
      return;
    }
    setErrors({});
    setLoading(true);
    void supabase.auth
      .signInWithPassword({ email: parsed.data.email, password: parsed.data.password })
      .then(async ({ data, error }) => {
        if (error) throw error;
        toast.success("Welcome back!");

        const ADMIN_ROLES = ["admin", "superadmin", "super-admin", "super_admin"];
        const checkRole = (r?: any) => Boolean(r && typeof r === "string" && ADMIN_ROLES.includes(r.toLowerCase().trim()));

        let isAdminUser = checkRole(data.user?.app_metadata?.role);

        if (!isAdminUser && data.user?.id) {
          try {
            const { data: prof } = await supabase
              .from("profiles")
              .select("role")
              .eq("id", data.user.id)
              .maybeSingle();
            if (checkRole(prof?.role)) {
              isAdminUser = true;
            }
          } catch {}
        }

        if (isAdminUser) {
          navigate({ to: "/admin" });
        } else {
          navigate({ to: "/predictions" });
        }
      })
      .catch((err: any) => {
        const msg = err?.message === "Email not confirmed"
          ? "Please verify your email address before logging in."
          : "Invalid email or password";
        toast.error(msg);
        setErrors({ form: msg });
      })
      .finally(() => setLoading(false));
  }

  return (
    <AuthShell
      title="Log in"
      subtitle="Enter your details to access your tips dashboard."
      footer={
        <>
          Don't have an account?{" "}
          <Link to="/register" className="font-semibold text-[#22c55e] hover:underline">
            Create one
          </Link>
        </>
      }
    >
      <form onSubmit={onSubmit} className="space-y-5" noValidate>
        {errors.form && (
          <div className="rounded-md bg-red-500/10 p-3 text-sm font-medium text-red-500">
            {errors.form}
          </div>
        )}
        <AuthField label="Email" error={errors["email"]}>
          <input
            name="email"
            type="email"
            autoComplete="email"
            placeholder="you@example.com"
            className="w-full rounded-lg border border-border bg-card px-4 py-3.5 text-base text-foreground outline-none placeholder:text-base placeholder:text-muted-foreground/60 transition-all focus:border-[#22c55e] focus:ring-2 focus:ring-[#22c55e]/20"
          />
        </AuthField>

        <AuthField label="Password" error={errors["password"]}>
          <div className="relative">
            <input
              name="password"
              type={show ? "text" : "password"}
              autoComplete="current-password"
              placeholder="••••••••"
              className="w-full rounded-lg border border-border bg-card px-4 py-3.5 pr-12 text-base text-foreground outline-none placeholder:text-base placeholder:text-muted-foreground/60 transition-all focus:border-[#22c55e] focus:ring-2 focus:ring-[#22c55e]/20"
            />
            <button
              type="button"
              onClick={() => setShow((v) => !v)}
              aria-label={show ? "Hide password" : "Show password"}
              className="absolute right-3.5 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground transition-colors p-1"
            >
              {show ? <EyeOff className="size-5" /> : <Eye className="size-5" />}
            </button>
          </div>
        </AuthField>

        <div className="flex items-center justify-between pt-1">
          <label className="flex items-center gap-2.5 text-sm font-medium text-muted-foreground cursor-pointer select-none">
            <input type="checkbox" name="remember" className="size-4.5 accent-[#22c55e] rounded" />
            Remember me
          </label>
          <Link
            to="/forgot-password"
            className="text-sm font-bold text-[#22c55e] hover:underline"
          >
            Forgot password?
          </Link>
        </div>

        <button
          type="submit"
          disabled={loading}
          className="flex w-full items-center justify-center gap-2 rounded-lg bg-[#22c55e] px-5 py-3.5 text-base font-extrabold uppercase tracking-wide text-black transition-all hover:bg-[#16a34a] hover:scale-[1.01] active:scale-[0.99] disabled:opacity-70 cursor-pointer shadow-lg shadow-[#22c55e]/20"
        >
          {loading ? <Loader2 className="size-5 animate-spin" /> : null}
          Log in
        </button>
      </form>
    </AuthShell>
  );
}

