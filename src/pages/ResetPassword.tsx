import { useEffect, useRef, useState, type FormEvent } from "react";
import {
  AlertCircle,
  ArrowLeft,
  CheckCircle2,
  Eye,
  EyeOff,
  KeyRound,
  Loader2,
  LockKeyhole,
  MailCheck,
  RefreshCw,
  ShieldCheck,
} from "lucide-react";
import { Link, useLocation, useNavigate } from "react-router-dom";
import { toast } from "sonner";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { CollectiPayMark } from "@/components/ui/BrandLoader";
import { PasswordRequirements } from "@/components/auth/PasswordRequirements";
import { useSupabaseUser } from "@/contexts/SupabaseUserContext";
import { supabase } from "@/integrations/supabase/client";
import {
  formatRecoveryLinkError,
  formatResetRequestError,
  parseRecoveryUrlState,
} from "@/lib/authRecovery";
import {
  meetsPasswordRequirements,
  PASSWORD_MIN_LENGTH,
  passwordIssue,
} from "@/lib/passwordPolicy";
import "@/styles/auth.css";

type ResetStage = "verifying" | "ready" | "request" | "success";

const SECURITY_CARDS = [
  {
    icon: ShieldCheck,
    tone: "mint",
    title: "Protected account recovery",
    description:
      "Reset links are single-use and expire automatically so only you can change your password.",
  },
  {
    icon: KeyRound,
    tone: "purple",
    title: "Other sessions signed out",
    description:
      "Updating your password automatically signs out other devices to keep your wallet protected.",
  },
  {
    icon: LockKeyhole,
    tone: "sky",
    title: "4-digit transfer PIN intact",
    description:
      "Your transaction PIN stays separate from your login password for an extra layer of payout security.",
  },
  {
    icon: MailCheck,
    tone: "slate",
    title: "Instant access restored",
    description:
      "Choose a strong password of at least 10 characters and get right back to your wallet and pools.",
  },
] as const;

export default function ResetPassword() {
  const location = useLocation();
  const navigate = useNavigate();
  const {
    user,
    isAuthenticated,
    isPasswordRecovery,
    clearPasswordRecovery,
    retrySession,
    logout,
  } = useSupabaseUser();

  const [stage, setStage] = useState<ResetStage>("verifying");
  const [accountEmail, setAccountEmail] = useState<string>("");
  const [linkError, setLinkError] = useState<string>("");

  // Set new password form state
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [showNewPassword, setShowNewPassword] = useState(false);
  const [showConfirmPassword, setShowConfirmPassword] = useState(false);
  const [formError, setFormError] = useState("");
  const [updating, setUpdating] = useState(false);

  // Request fresh reset link form state
  const [requestEmail, setRequestEmail] = useState("");
  const [requestPending, setRequestPending] = useState(false);
  const [requestSentTo, setRequestSentTo] = useState("");
  const [requestError, setRequestError] = useState("");
  const [resendCooldown, setResendCooldown] = useState(0);

  const handledUrlKeyRef = useRef<string>("");
  const completedResetRef = useRef(false);

  useEffect(() => {
    if (resendCooldown <= 0) return;
    const timer = window.setInterval(() => {
      setResendCooldown((prev) => (prev <= 1 ? 0 : prev - 1));
    }, 1000);
    return () => window.clearInterval(timer);
  }, [resendCooldown]);

  useEffect(() => {
    if (user?.email) {
      setAccountEmail((prev) => prev || user.email);
    }
  }, [user?.email]);

  useEffect(() => {
    if (isPasswordRecovery && !completedResetRef.current) {
      setLinkError("");
      setStage("ready");
    }
  }, [isPasswordRecovery]);

  useEffect(() => {
    if (completedResetRef.current) return;

    let active = true;
    const urlKey = `${location.search}|${location.hash}`;
    const parsed = parseRecoveryUrlState(location.search, location.hash);

    const { data: { subscription } } = supabase.auth.onAuthStateChange((event, session) => {
      if (!active || completedResetRef.current) return;
      if (event === "PASSWORD_RECOVERY" || (event === "SIGNED_IN" && parsed.hasAnyRecoveryParam)) {
        if (session?.user?.email) setAccountEmail(session.user.email);
        setLinkError("");
        setStage("ready");
      }
    });

    const verifyRecovery = async () => {
      // 1. Explicit error returned from Supabase Auth redirect (e.g. expired link)
      if (parsed.error || parsed.errorCode || parsed.errorDescription) {
        if (!active) return;
        setLinkError(formatRecoveryLinkError(parsed.errorCode, parsed.errorDescription));
        setStage("request");
        window.history.replaceState({}, document.title, "/reset-password");
        return;
      }

      // 2. Context already caught PASSWORD_RECOVERY event before this screen mounted
      if (isPasswordRecovery) {
        const { data } = await supabase.auth.getSession();
        if (!active) return;
        if (data.session?.user?.email) setAccountEmail(data.session.user.email);
        setStage("ready");
        if (window.location.hash || window.location.search) {
          window.history.replaceState({}, document.title, "/reset-password");
        }
        return;
      }

      // 3. PKCE code exchange (?code=...)
      if (parsed.code && handledUrlKeyRef.current !== urlKey) {
        handledUrlKeyRef.current = urlKey;
        const { data, error } = await supabase.auth.exchangeCodeForSession(parsed.code);
        if (!active) return;
        if (error) {
          setLinkError(formatRecoveryLinkError(null, error.message));
          setStage("request");
          window.history.replaceState({}, document.title, "/reset-password");
          return;
        }
        if (data.session?.user?.email) setAccountEmail(data.session.user.email);
        setLinkError("");
        setStage("ready");
        window.history.replaceState({}, document.title, "/reset-password");
        return;
      }

      // 4. Token hash OTP verification (?token_hash=...&type=recovery)
      if (parsed.tokenHash && handledUrlKeyRef.current !== urlKey) {
        handledUrlKeyRef.current = urlKey;
        const { data, error } = await supabase.auth.verifyOtp({
          token_hash: parsed.tokenHash,
          type: "recovery",
        });
        if (!active) return;
        if (error) {
          setLinkError(formatRecoveryLinkError(null, error.message));
          setStage("request");
          window.history.replaceState({}, document.title, "/reset-password");
          return;
        }
        if (data.session?.user?.email) setAccountEmail(data.session.user.email);
        setLinkError("");
        setStage("ready");
        window.history.replaceState({}, document.title, "/reset-password");
        return;
      }

      // 5. Implicit hash (#access_token=...&type=recovery) — give Supabase client a moment to consume hash
      if (parsed.hasAccessToken || parsed.isRecoveryIntent) {
        for (let attempt = 0; attempt < 10; attempt++) {
          const { data } = await supabase.auth.getSession();
          if (!active) return;
          if (data.session?.user) {
            if (data.session.user.email) setAccountEmail(data.session.user.email);
            setLinkError("");
            setStage("ready");
            window.history.replaceState({}, document.title, "/reset-password");
            return;
          }
          await new Promise((resolve) => window.setTimeout(resolve, 300));
        }
        if (!active) return;
        setLinkError(
          "This password reset link could not be verified or has expired. Request a fresh link below."
        );
        setStage("request");
        window.history.replaceState({}, document.title, "/reset-password");
        return;
      }

      // 6. Direct visit to /reset-password (no recovery params in URL):
      //    If user already has a recovery session active, let them reset; otherwise show clean request form.
      const { data } = await supabase.auth.getSession();
      if (!active) return;
      if (data.session?.user && isPasswordRecovery) {
        if (data.session.user.email) setAccountEmail(data.session.user.email);
        setStage("ready");
        return;
      }
      setStage("request");
    };

    void verifyRecovery();

    return () => {
      active = false;
      subscription.unsubscribe();
    };
  }, [location.search, location.hash, isPasswordRecovery]);

  const handleUpdatePassword = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (updating) return;

    const issue = passwordIssue(newPassword);
    if (issue) {
      setFormError(issue);
      return;
    }

    if (newPassword !== confirmPassword) {
      setFormError("Passwords do not match. Re-enter the same password in both fields.");
      return;
    }

    setUpdating(true);
    setFormError("");

    try {
      const { error } = await supabase.auth.updateUser({ password: newPassword });
      if (error) {
        const msg = error.message || "Could not update your password.";
        if (msg.toLowerCase().includes("different from the old password")) {
          setFormError("Please choose a new password that is different from your previous one.");
        } else if (msg.toLowerCase().includes("session") || msg.toLowerCase().includes("jwt")) {
          setLinkError("Your recovery session has expired. Please request a fresh reset link below.");
          setStage("request");
        } else {
          setFormError(msg);
        }
        return;
      }

      completedResetRef.current = true;
      clearPasswordRecovery();
      window.history.replaceState({}, document.title, "/reset-password");
      // Revoke any other active device sessions for security without disrupting this browser
      void supabase.auth.signOut({ scope: "others" }).catch(() => undefined);
      void retrySession().catch(() => undefined);

      setNewPassword("");
      setConfirmPassword("");
      setStage("success");
      toast.success("Password updated successfully.");
    } catch (error) {
      setFormError(
        error instanceof Error ? error.message : "Could not update your password. Please try again."
      );
    } finally {
      setUpdating(false);
    }
  };

  const handleRequestFreshLink = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const targetEmail = requestEmail.trim().toLowerCase();
    if (!targetEmail || requestPending || resendCooldown > 0) return;

    setRequestPending(true);
    setRequestError("");

    try {
      const { error } = await supabase.auth.resetPasswordForEmail(targetEmail, {
        redirectTo: `${window.location.origin}/reset-password`,
      });
      if (error) {
        setRequestError(formatResetRequestError(error.message, error.code, error.status));
        return;
      }
      setLinkError("");
      setRequestSentTo(targetEmail);
      setResendCooldown(60);
      toast.success(`Password reset link sent to ${targetEmail}`);
    } catch (error) {
      setRequestError(
        formatResetRequestError(error instanceof Error ? error.message : undefined)
      );
    } finally {
      setRequestPending(false);
    }
  };

  const handleSignInFresh = async () => {
    clearPasswordRecovery();
    await logout();
    navigate("/auth", { replace: true });
  };

  const passwordsMatch = confirmPassword.length > 0 && newPassword === confirmPassword;
  const passwordMismatch = confirmPassword.length > 0 && newPassword !== confirmPassword;

  return (
    <div className="cb-auth-shell">
      {/* Desktop Left Pure-White Editorial Branding Panel (54%) */}
      <aside className="cb-auth-aside" aria-label="CollectiPay account security">
        <div className="cb-auth-aside-top">
          <Link to="/auth" onClick={clearPasswordRecovery} className="cb-auth-back-link">
            <ArrowLeft size={15} aria-hidden="true" />
            <span>Back to sign in</span>
          </Link>
        </div>

        <div className="cb-auth-aside-center">
          <div className="cb-auth-hero-heading">
            <h1>Recover your account</h1>
            <p>
              Keep your NGN wallet, Ice Vault savings, and shared group pools safe with a strong,
              unique password.
            </p>
          </div>

          <div className="cb-auth-features">
            {SECURITY_CARDS.map(({ icon: Icon, tone, title, description }) => (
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
        <section className="cb-auth-card" aria-labelledby="reset-password-title">
          <div className="cb-auth-card-brand">
            <Link to="/" onClick={clearPasswordRecovery} className="cb-auth-brand-link" aria-label="CollectiPay home">
              <CollectiPayMark size={30} />
              <span className="cb-auth-brand-text">
                collectipay<sup aria-hidden="true">®</sup>
              </span>
            </Link>
          </div>

          {stage === "verifying" && (
            <>
              <div className="cb-auth-card-head">
                <h2 id="reset-password-title">Verifying your reset link</h2>
                <p>Hold on a second while we confirm your recovery token.</p>
              </div>
              <div className="cb-auth-card-body">
                <div
                  role="status"
                  className="flex flex-col items-center justify-center gap-3 py-6 text-center"
                >
                  <span className="grid h-12 w-12 place-items-center rounded-2xl bg-[#e4f7ed] text-[#059669]">
                    <RefreshCw size={22} className="animate-spin" aria-hidden="true" />
                  </span>
                  <p className="text-xs font-medium text-[#64748b]">
                    Securing your password reset session…
                  </p>
                </div>
              </div>
            </>
          )}

          {stage === "ready" && (
            <>
              <div className="cb-auth-card-head">
                <h2 id="reset-password-title">Set a new password</h2>
                <p>
                  {accountEmail ? (
                    <>
                      Choose a new password for{" "}
                      <strong className="font-semibold text-[#0f172a]">{accountEmail}</strong>.
                    </>
                  ) : (
                    "Enter and confirm your new CollectiPay password below."
                  )}
                </p>
              </div>

              <div className="cb-auth-card-body">
                <form
                  onSubmit={handleUpdatePassword}
                  className="space-y-4"
                  aria-label="Set new password"
                >
                  <div className="space-y-1.5">
                    <Label htmlFor="new-password" className="cb-auth-label">
                      New password
                    </Label>
                    <div className="relative">
                      <Input
                        id="new-password"
                        name="new-password"
                        type={showNewPassword ? "text" : "password"}
                        autoComplete="new-password"
                        placeholder="Create a strong password"
                        required
                        minLength={PASSWORD_MIN_LENGTH}
                        value={newPassword}
                        onChange={(e) => {
                          setNewPassword(e.target.value);
                          if (formError) setFormError("");
                        }}
                        className="cb-auth-input pr-11"
                        aria-describedby="new-password-hint"
                      />
                      <button
                        type="button"
                        className="absolute inset-y-0 right-0 grid w-11 place-items-center text-[#94a3b8] transition-colors hover:text-[#334155]"
                        aria-label={showNewPassword ? "Hide password" : "Show password"}
                        onClick={() => setShowNewPassword((v) => !v)}
                      >
                        {showNewPassword ? (
                          <EyeOff size={17} aria-hidden="true" />
                        ) : (
                          <Eye size={17} aria-hidden="true" />
                        )}
                      </button>
                    </div>
                    <PasswordRequirements id="new-password-hint" password={newPassword} />
                  </div>

                  <div className="space-y-1.5">
                    <Label htmlFor="confirm-password" className="cb-auth-label">
                      Confirm new password
                    </Label>
                    <div className="relative">
                      <Input
                        id="confirm-password"
                        name="confirm-password"
                        type={showConfirmPassword ? "text" : "password"}
                        autoComplete="new-password"
                        placeholder="Re-enter your new password"
                        required
                        minLength={PASSWORD_MIN_LENGTH}
                        value={confirmPassword}
                        onChange={(e) => {
                          setConfirmPassword(e.target.value);
                          if (formError) setFormError("");
                        }}
                        className="cb-auth-input pr-11"
                      />
                      <button
                        type="button"
                        className="absolute inset-y-0 right-0 grid w-11 place-items-center text-[#94a3b8] transition-colors hover:text-[#334155]"
                        aria-label={showConfirmPassword ? "Hide password" : "Show password"}
                        onClick={() => setShowConfirmPassword((v) => !v)}
                      >
                        {showConfirmPassword ? (
                          <EyeOff size={17} aria-hidden="true" />
                        ) : (
                          <Eye size={17} aria-hidden="true" />
                        )}
                      </button>
                    </div>
                    {passwordsMatch && (
                      <p className="flex items-center gap-1.5 text-xs font-medium text-[#059669]">
                        <CheckCircle2 size={14} aria-hidden="true" />
                        Passwords match
                      </p>
                    )}
                    {passwordMismatch && (
                      <p className="text-xs font-medium text-rose-600">
                        Passwords do not match yet.
                      </p>
                    )}
                  </div>

                  {formError && (
                    <p
                      className="rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs font-medium text-rose-700"
                      role="alert"
                    >
                      {formError}
                    </p>
                  )}

                  <button
                    className="cb-auth-submit"
                    type="submit"
                    disabled={
                      updating ||
                      !meetsPasswordRequirements(newPassword) ||
                      newPassword !== confirmPassword
                    }
                  >
                    {updating && <Loader2 size={15} className="animate-spin" aria-hidden="true" />}
                    <span>{updating ? "Updating password…" : "Update password"}</span>
                  </button>
                </form>
              </div>
            </>
          )}

          {stage === "request" && (
            <>
              <div className="cb-auth-card-head">
                <h2 id="reset-password-title">Reset your password</h2>
                <p>
                  {requestSentTo
                    ? "Check your inbox for your secure CollectiPay reset link."
                    : "Enter the email linked to your account and we’ll send you a reset link."}
                </p>
              </div>

              <div className="cb-auth-card-body">
                {linkError && !requestSentTo && (
                  <div
                    role="alert"
                    className="mb-4 flex items-start gap-2.5 rounded-xl border border-amber-200 bg-amber-50 px-3.5 py-2.5 text-xs leading-relaxed text-amber-900"
                  >
                    <AlertCircle size={15} className="mt-0.5 shrink-0 text-amber-600" aria-hidden="true" />
                    <span>{linkError}</span>
                  </div>
                )}

                {requestSentTo ? (
                  <div className="space-y-4 py-1 text-center" role="status">
                    <span className="mx-auto grid h-12 w-12 place-items-center rounded-2xl bg-[#e4f7ed] text-[#059669]">
                      <MailCheck size={24} aria-hidden="true" />
                    </span>
                    <div className="space-y-1.5">
                      <h3 className="font-['Instrument_Sans',sans-serif] text-base font-bold text-[#0f172a]">
                        Reset link sent
                      </h3>
                      <p className="break-words text-xs leading-relaxed text-[#64748b]">
                        If an account exists for{" "}
                        <strong className="font-semibold text-[#0f172a]">{requestSentTo}</strong>,
                        you’ll receive a reset link shortly. Check your spam or junk folder if you
                        don’t see it within a minute.
                      </p>
                    </div>

                    {requestError && (
                      <p
                        className="rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs font-medium text-rose-700"
                        role="alert"
                      >
                        {requestError}
                      </p>
                    )}

                    <div className="space-y-2.5 pt-1">
                      <form onSubmit={handleRequestFreshLink}>
                        <button
                          type="submit"
                          disabled={requestPending || resendCooldown > 0}
                          className="cb-auth-secondary w-full disabled:cursor-not-allowed disabled:opacity-60"
                        >
                          {requestPending && (
                            <Loader2 size={14} className="animate-spin" aria-hidden="true" />
                          )}
                          <span>
                            {resendCooldown > 0
                              ? `Resend link in ${resendCooldown}s`
                              : "Resend reset link"}
                          </span>
                        </button>
                      </form>

                      <button
                        type="button"
                        onClick={() => {
                          setRequestSentTo("");
                          setRequestError("");
                        }}
                        className="text-xs font-semibold text-[#059669] hover:underline"
                      >
                        Use a different email
                      </button>
                    </div>
                  </div>
                ) : (
                  <form
                    onSubmit={handleRequestFreshLink}
                    className="space-y-4"
                    aria-label="Request password reset"
                  >
                    <div className="space-y-1.5">
                      <Label htmlFor="recovery-request-email" className="cb-auth-label">
                        Email address
                      </Label>
                      <Input
                        id="recovery-request-email"
                        name="email"
                        type="email"
                        autoComplete="email"
                        placeholder="you@example.com"
                        required
                        value={requestEmail}
                        onChange={(e) => {
                          setRequestEmail(e.target.value);
                          if (requestError) setRequestError("");
                        }}
                        className="cb-auth-input"
                      />
                    </div>

                    {requestError && (
                      <p
                        className="rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs font-medium text-rose-700"
                        role="alert"
                      >
                        {requestError}
                      </p>
                    )}

                    <button
                      className="cb-auth-submit"
                      type="submit"
                      disabled={requestPending || !requestEmail.trim()}
                    >
                      {requestPending && (
                        <Loader2 size={15} className="animate-spin" aria-hidden="true" />
                      )}
                      <span>{requestPending ? "Sending link…" : "Send reset link"}</span>
                    </button>
                  </form>
                )}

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

          {stage === "success" && (
            <>
              <div className="cb-auth-card-head">
                <h2 id="reset-password-title">Password updated</h2>
                <p>Your account is ready with your new password.</p>
              </div>

              <div className="cb-auth-card-body">
                <div className="space-y-4 py-1 text-center" role="status">
                  <span className="mx-auto grid h-12 w-12 place-items-center rounded-2xl bg-[#e4f7ed] text-[#059669]">
                    <CheckCircle2 size={25} aria-hidden="true" />
                  </span>
                  <p className="text-xs leading-relaxed text-[#64748b]">
                    Your CollectiPay password has been changed successfully, and other signed-in
                    devices have been logged out for your protection.
                  </p>

                  <div className="space-y-2.5 pt-1">
                    {isAuthenticated ? (
                      <>
                        <button
                          type="button"
                          onClick={() => navigate("/dashboard", { replace: true })}
                          className="cb-auth-submit"
                        >
                          Continue to Dashboard
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleSignInFresh()}
                          className="cb-auth-secondary w-full"
                        >
                          Sign in with new password
                        </button>
                      </>
                    ) : (
                      <Link to="/auth" className="cb-auth-submit">
                        Sign in to CollectiPay
                      </Link>
                    )}
                  </div>
                </div>
              </div>
            </>
          )}

          <footer className="cb-auth-card-footer">
            Need help accessing your account? <Link to="/faq">Help Center &amp; FAQ</Link>
          </footer>
        </section>

        <Link to="/auth" onClick={clearPasswordRecovery} className="cb-auth-mobile-back">
          <ArrowLeft size={14} aria-hidden="true" />
          <span>Back to sign in</span>
        </Link>
      </main>
    </div>
  );
}
