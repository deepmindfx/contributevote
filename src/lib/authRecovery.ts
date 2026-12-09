export interface RecoveryUrlState {
  type: string | null;
  hasAccessToken: boolean;
  code: string | null;
  tokenHash: string | null;
  error: string | null;
  errorCode: string | null;
  errorDescription: string | null;
  isRecoveryIntent: boolean;
  hasAnyRecoveryParam: boolean;
}

export function parseRecoveryUrlState(search: string, hash: string): RecoveryUrlState {
  const searchParams = new URLSearchParams(search || "");
  const cleanHash = (hash || "").replace(/^#/, "");
  const hashParams = new URLSearchParams(cleanHash);

  const type = hashParams.get("type") || searchParams.get("type");
  const hasAccessToken = Boolean(hashParams.get("access_token"));
  const code = searchParams.get("code");
  const tokenHash = searchParams.get("token_hash") || hashParams.get("token_hash");
  const error = hashParams.get("error") || searchParams.get("error");
  const errorCode = hashParams.get("error_code") || searchParams.get("error_code");
  const errorDescription =
    hashParams.get("error_description") || searchParams.get("error_description");

  const isRecoveryIntent = type === "recovery";
  const hasAnyRecoveryParam = Boolean(
    isRecoveryIntent || hasAccessToken || code || tokenHash || error || errorCode
  );

  return {
    type,
    hasAccessToken,
    code,
    tokenHash,
    error,
    errorCode,
    errorDescription,
    isRecoveryIntent,
    hasAnyRecoveryParam,
  };
}

export function hasRecoveryUrlParams(search: string, hash: string): boolean {
  const state = parseRecoveryUrlState(search, hash);
  return state.isRecoveryIntent;
}

export function formatRecoveryLinkError(
  errorCode: string | null,
  errorDescription: string | null
): string {
  const normalizedCode = (errorCode || "").toLowerCase();
  const normalizedDesc = (errorDescription || "").toLowerCase();

  if (
    normalizedCode === "otp_expired" ||
    normalizedDesc.includes("expired") ||
    normalizedDesc.includes("invalid")
  ) {
    return "This password reset link has expired or was already used. Request a fresh link below.";
  }

  if (normalizedDesc.includes("pkce") || normalizedDesc.includes("code verifier")) {
    return "Please open the reset link in the same browser where you requested it, or request a new link below.";
  }

  if (errorDescription) {
    return errorDescription.replace(/\+/g, " ");
  }

  return "This password reset link is no longer valid. Request a fresh link below.";
}

export function formatResetRequestError(
  message?: string,
  code?: string,
  status?: number
): string {
  const text = (message || "").trim();
  const lower = text.toLowerCase();
  const lowerCode = (code || "").toLowerCase();

  if (
    status === 429 ||
    lowerCode.includes("rate_limit") ||
    lower.includes("rate limit") ||
    lower.includes("too many requests") ||
    lower.includes("email rate limit exceeded") ||
    lower.includes("over_email_send_rate_limit")
  ) {
    return "Password reset emails are temporarily at capacity. Please try again in the next hour.";
  }

  if (lower.includes("for security purposes, you can only request this after")) {
    return text;
  }

  if (lower.includes("invalid email") || lower.includes("unable to validate email")) {
    return "Enter a valid email address to receive your reset link.";
  }

  return text || "Could not send password reset link. Please try again.";
}
