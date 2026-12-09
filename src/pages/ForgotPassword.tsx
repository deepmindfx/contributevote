import { useEffect, useState, type FormEvent } from "react";
import {
  ArrowLeft,
  KeyRound,
  Loader2,
  LockKeyhole,
  MailCheck,
  ShieldCheck,
} from "lucide-react";
import { Link, Navigate, useLocation, useSearchParams } from "react-router-dom";
import { toast } from "sonner";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { CollectiPayMark } from "@/components/ui/BrandLoader";
import { useSupabaseUser } from "@/contexts/SupabaseUserContext";
import { supabase } from "@/integrations/supabase/client";
import { formatResetRequestError, hasRecoveryUrlParams } from "@/lib/authRecovery";
import "@/styles/auth.css";

const RECOVERY_HIGHLIGHTS = [
  {
    icon: MailCheck,
    tone: "mint",
    title: "Fast email recovery",
    description:
      "We send a single-use secure reset link straight to your registered CollectiPay email.",
  },
  {
    icon: ShieldCheck,
    tone: "purple",
    title: "Wallet stays protected",
    description:
      "Your NGN balance, Ice Vault locks, and group contributions remain safely untouched during reset.",
  },
  {
    icon: KeyRound,
    tone: "sky",
    title: "Other devices signed out",
    description:
      "Once you set a new password, other active browser sessions are automatically logged out.",
  },
  {
    icon: LockKeyhole,
    tone: "slate",
    title: "Separate 4-digit PIN",
    description:
      "Your transfer PIN remains independent from your login password for two-layer payout security.",
  },
] as const;

export default function ForgotPassword() {
  const { isAuthenticated, isPasswordRecovery } = useSupabaseUser();
  const location = useLocation();
  const [searchParams] = useSearchParams();

  const initialEmail =
    (typeof (location.state as { email?: unknown } | null)?.email === "string"
      ? (location.state as { email: string }).email
      : "") ||
    searchParams.get("email") ||
    "";

  const [email, setEmail] = useState(initialEmail.trim());
  const [pending, setPending] = useState(false);
  const [sentTo, setSentTo] = useState("");
  const [errorMessage, setErrorMessage] = useState("");
  const [cooldown, setCooldown] = useState(0);

  useEffect(() => {
    if (cooldown <= 0) return;
    const timer = window.setInterval(() => {
      setCooldown((prev) => (prev <= 1 ? 0 : prev - 1));
    }, 1000);
    return () => window.clearInterval(timer);
  }, [cooldown]);

  if (isPasswordRecovery || hasRecoveryUrlParams(location.search, location.hash)) {
    return <Navigate to={`/reset-password${location.search}${location.hash}`} replace />;
  }

  if (isAuthenticated) {
    return <Navigate to="/dashboard" replace />;
  }

  const sendResetLink = async (rawEmail: string) => {
    const targetEmail = rawEmail.trim().toLowerCase();
    if (!targetEmail || pending || cooldown > 0) return;

    setPending(true);
    setErrorMessage("");
    try {
      const { error } = await supabase.auth.resetPasswordForEmail(targetEmail, {
        redirectTo: `${window.location.origin}/reset-password`,
      });
      if (error) {
        const message = formatResetRequestError(error.message, error.code, error.status);
        setErrorMessage(message);
        toast.error(message);
      } else {
        setSentTo(targetEmail);
        setCooldown(60);
        toast.success(`Password reset link sent to ${targetEmail}`);
      }
    } catch (error) {
      const message = formatResetRequestError(
        error instanceof Error ? error.message : undefined
      );
      setErrorMessage(message);
      toast.error(message);
    } finally {
      setPending(false);
    }
  };

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    await sendResetLink(email);
  };

  return (
    <div className="cb-auth-shell">
      {/* Desktop Left Pure-White Editorial Branding Panel (54%) */}
      <aside className="cb-auth-aside" aria-label="CollectiPay password recovery">
        <div className="cb-auth-aside-top">
          <Link to="/auth" className="cb-auth-back-link">
            <ArrowLeft size={15} aria-hidden="true" />
            <span>Back to sign in</span>
          </Link>
        </div>

        <div className="cb-auth-aside-center">
          <div className="cb-auth-hero-heading">
            <h1>Forgot your password?</h1>
            <p>
              No problem. Enter your account email and we’ll send you a secure link to create a new
              password and get back into your wallet and pools.
            </p>
          </div>

          <div className="cb-auth-features">
            {RECOVERY_HIGHLIGHTS.map(({ icon: Icon, tone, title, description }) => (
              <div key={title} className="cb-auth-feature-card">
                <span
                  className={`cb-auth-feature-icon cb-auth-feature-icon--${tone}`}
                  aria-hidden="true"
                >
                  <Icon size={17} strokeWidth={2.1} />
                </span>
                <h2>{title}</h2>
                <p>{description}</p>
              </div>
            ))}
          </div>
        </div>

        <p className="cb-auth-copyright">
          © {new Date().getFullYear()} CollectiPay. All rights reserved.
        </p>
      </aside>

      {/* Right Canvas (Desktop 46%) & Centered Floating Card */}
      <main className="cb-auth-main">
        <section className="cb-auth-card" aria-labelledby="forgot-password-title">
          <div className="cb-auth-card-brand">
            <Link to="/" className="cb-auth-brand-link" aria-label="CollectiPay home">
              <CollectiPayMark size={30} />
              <span className="cb-auth-brand-text">
                collectipay<sup aria-hidden="true">®</sup>
              </span>
            </Link>
          </div>

          {sentTo ? (
            <>
              <div className="cb-auth-card-head">
                <h2 id="forgot-password-title">Check your inbox</h2>
                <p>We’ve sent instructions to reset your password.</p>
              </div>

              <div className="cb-auth-card-body">
                <div className="space-y-4 py-1 text-center" role="status">
                  <span className="mx-auto grid h-12 w-12 place-items-center rounded-2xl bg-[#e4f7ed] text-[#059669]">
                    <MailCheck size={24} aria-hidden="true" />
                  </span>

                  <p className="break-words text-sm leading-relaxed text-[#64748b]">
                    If an account exists for{" "}
                    <strong className="font-semibold text-[#0f172a]">{sentTo}</strong>, you’ll
                    receive a secure reset link shortly. Check your spam or junk folder if you don’t
                    see it within a minute.
                  </p>

                  {errorMessage && (
                    <p
                      className="rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-left text-xs font-medium text-rose-700"
                      role="alert"
                    >
                      {errorMessage}
                    </p>
                  )}

                  <div className="space-y-2.5 pt-1">
                    <button
                      type="button"
                      disabled={pending || cooldown > 0}
                      onClick={() => void sendResetLink(sentTo)}
                      className="cb-auth-submit"
                    >
                      {pending && <Loader2 size={15} className="animate-spin" aria-hidden="true" />}
                      <span>
                        {pending
                          ? "Sending link…"
                          : cooldown > 0
                          ? `Resend link in ${cooldown}s`
                          : "Resend reset link"}
                      </span>
                    </button>

                    <Link to="/auth" className="cb-auth-secondary">
                      Back to sign in
                    </Link>

                    <button
                      type="button"
                      onClick={() => {
                        setSentTo("");
                        setErrorMessage("");
                      }}
                      className="pt-1 text-xs font-semibold text-[#059669] underline-offset-2 hover:underline"
                    >
                      Use a different email
                    </button>
                  </div>
                </div>
              </div>
            </>
          ) : (
            <>
              <div className="cb-auth-card-head">
                <h2 id="forgot-password-title">Reset your password</h2>
                <p>Enter your account email and we’ll send you a secure reset link.</p>
              </div>

              <div className="cb-auth-card-body">
                <form
                  onSubmit={handleSubmit}
                  className="space-y-4"
                  aria-label="Request password reset"
                >
                  <div className="space-y-1.5">
                    <Label htmlFor="forgot-email" className="cb-auth-label">
                      Email address
                    </Label>
                    <Input
                      id="forgot-email"
                      name="email"
                      type="email"
                      autoComplete="email"
                      placeholder="you@example.com"
                      required
                      autoFocus
                      value={email}
                      onChange={(event) => {
                        setEmail(event.target.value);
                        if (errorMessage) setErrorMessage("");
                      }}
                      className="cb-auth-input"
                    />
                  </div>

                  {errorMessage && (
                    <p
                      className="rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs font-medium text-rose-700"
                      role="alert"
                    >
                      {errorMessage}
                    </p>
                  )}

                  <button
                    className="cb-auth-submit"
                    type="submit"
                    disabled={pending || !email.trim() || cooldown > 0}
                  >
                    {pending && <Loader2 size={15} className="animate-spin" aria-hidden="true" />}
                    <span>
                      {pending
                        ? "Sending reset link…"
                        : cooldown > 0
                        ? `Wait ${cooldown}s`
                        : "Send reset link"}
                    </span>
                  </button>
                </form>

                <p className="cb-auth-switch">
                  Remembered your password?{" "}
                  <Link
                    to="/auth"
                    className="font-semibold text-[#059669] underline-offset-2 hover:underline"
                  >
                    Sign in
                  </Link>
                </p>
              </div>
            </>
          )}

          <footer className="cb-auth-card-footer">
            Need help accessing your account? <Link to="/faq">Help Center &amp; FAQ</Link>
          </footer>
        </section>

        <Link to="/auth" className="cb-auth-mobile-back">
          <ArrowLeft size={14} aria-hidden="true" />
          <span>Back to sign in</span>
        </Link>
      </main>
    </div>
  );
}
