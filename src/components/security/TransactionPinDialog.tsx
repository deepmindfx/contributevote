import React, { useEffect, useRef, useState } from "react";
import { Check, KeyRound, Lock, ShieldCheck } from "lucide-react";
import { toast } from "sonner";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import {
  PinCodeBoxes,
  PinKeypad,
  PinVisibilityToggle,
} from "@/components/security/PinKeypad";
import { useSupabaseUser } from "@/contexts/SupabaseUserContext";
import { supabase } from "@/integrations/supabase/client";
import { hasTransactionPin } from "@/lib/transactionPin";
import { triggerHaptic } from "@/lib/haptics";
import { cn } from "@/lib/utils";

interface TransactionPinDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title?: string;
  description?: string;
  amount?: number;
  confirmLabel?: string;
  pending?: boolean;
  /** The action verifies the PIN and returns its result in one server request. */
  verifyInAction?: boolean;
  onVerified: (pin: string) => Promise<void> | void;
}

export function TransactionPinDialog({
  open,
  onOpenChange,
  title = "Authorize with Transaction PIN",
  description = "Enter your 4-digit Transaction PIN to confirm this action.",
  amount,
  confirmLabel = "Confirm & Proceed",
  pending = false,
  verifyInAction = false,
  onVerified,
}: TransactionPinDialogProps) {
  const { user, refreshCurrentUser } = useSupabaseUser();
  const hasSavedPin = hasTransactionPin(user?.preferences);

  const [pin, setPin] = useState("");
  const [confirmNewPin, setConfirmNewPin] = useState("");
  const [activeCreateField, setActiveCreateField] = useState<"new" | "confirm">("new");
  const [showPin, setShowPin] = useState(false);
  const [error, setError] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const submittingRef = useRef(false);
  const keypadRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (open) {
      const activeEl = document.activeElement as HTMLElement | null;
      if (
        activeEl &&
        (activeEl.tagName === "INPUT" ||
          activeEl.tagName === "TEXTAREA" ||
          activeEl.tagName === "SELECT" ||
          activeEl.isContentEditable)
      ) {
        activeEl.blur();
      }
      setPin("");
      setConfirmNewPin("");
      setActiveCreateField("new");
      setError("");
      setShowPin(false);
    }
  }, [open]);

  const busy = pending || submitting;

  const submitCreateAndAuthorize = async () => {
    if (submittingRef.current || busy) return;
    if (!/^\d{4}$/.test(pin)) {
      triggerHaptic("error");
      setError("Enter a 4-digit numeric PIN.");
      setActiveCreateField("new");
      return;
    }
    if (pin !== confirmNewPin) {
      triggerHaptic("error");
      setError("PINs do not match. Re-enter your confirmation PIN.");
      setConfirmNewPin("");
      setActiveCreateField("confirm");
      return;
    }

    submittingRef.current = true;
    setSubmitting(true);
    setError("");
    let pinSaved = false;
    try {
      const { data, error: rpcErr } = await (supabase as any).rpc("set_user_transaction_pin", {
        p_new_pin: pin,
        p_current_pin: null,
      });

      if (rpcErr || !data?.success) {
        triggerHaptic("error");
        setPin("");
        setConfirmNewPin("");
        setActiveCreateField("new");
        setError(data?.error || rpcErr?.message || "Could not save your PIN.");
        return;
      }

      pinSaved = true;
      triggerHaptic("success");
      await refreshCurrentUser();
      toast.success("4-digit Transaction PIN created!");
      await onVerified(pin);
    } catch (err: any) {
      triggerHaptic("error");
      if (pinSaved) {
        setPin("");
        setError(err?.message || "PIN saved, but the action could not be completed. Try again.");
      } else {
        setPin("");
        setConfirmNewPin("");
        setActiveCreateField("new");
        setError(err?.message || "Failed to save PIN.");
      }
    } finally {
      submittingRef.current = false;
      setSubmitting(false);
    }
  };

  const handleCreateAndAuthorize = async (e: React.FormEvent) => {
    e.preventDefault();
    await submitCreateAndAuthorize();
  };

  const submitVerifyAndProceed = async () => {
    if (submittingRef.current || busy) return;
    if (!/^\d{4}$/.test(pin)) {
      triggerHaptic("error");
      setError("Enter your 4-digit Transaction PIN.");
      return;
    }

    submittingRef.current = true;
    setSubmitting(true);
    setError("");
    try {
      if (!verifyInAction) {
        const { data, error: rpcErr } = await (supabase as any).rpc("verify_user_transaction_pin", { p_pin: pin });
        if (rpcErr || !data?.success) {
          triggerHaptic("error");
          setError(data?.error || rpcErr?.message || "Incorrect 4-digit Transaction PIN.");
          setPin("");
          return;
        }
      }
      triggerHaptic("confirm");
      await onVerified(pin);
    } catch (err: any) {
      triggerHaptic("error");
      setError(err?.message || "Could not verify PIN.");
      setPin("");
    } finally {
      submittingRef.current = false;
      setSubmitting(false);
    }
  };

  const handleVerifyAndProceed = async (e: React.FormEvent) => {
    e.preventDefault();
    await submitVerifyAndProceed();
  };

  const handleCreateKeypadChange = (nextVal: string) => {
    setError("");
    if (activeCreateField === "new") {
      setPin(nextVal);
      if (nextVal.length === 4) {
        triggerHaptic("step");
        setActiveCreateField("confirm");
      }
    } else {
      setConfirmNewPin(nextVal);
    }
  };

  return (
    <Dialog open={open} onOpenChange={(next) => !busy && !submittingRef.current && onOpenChange(next)}>
      <DialogContent
        onOpenAutoFocus={(event) => {
          event.preventDefault();
          keypadRef.current?.focus({ preventScroll: true });
        }}
        className="gap-3 p-4 pb-[max(1rem,env(safe-area-inset-bottom))] sm:max-w-sm sm:gap-3.5 sm:p-6"
      >
        <DialogHeader className="space-y-1 pr-0 text-center sm:text-center">
          <div className="mx-auto mb-1 grid h-10 w-10 place-items-center rounded-2xl bg-accent text-primary sm:h-11 sm:w-11">
            {hasSavedPin ? <Lock className="h-5 w-5" /> : <KeyRound className="h-5 w-5" />}
          </div>
          <DialogTitle className="text-base font-bold tracking-tight sm:text-lg">
            {hasSavedPin ? title : "Create your 4-digit PIN"}
          </DialogTitle>
          <DialogDescription className="text-xs leading-relaxed">
            {hasSavedPin
              ? description
              : "Set a 4-digit Transaction PIN once to protect transfers, group contributions, and withdrawals."}
          </DialogDescription>
        </DialogHeader>

        {typeof amount === "number" && amount > 0 && (
          <div className="rounded-2xl border bg-accent/45 px-4 py-2 text-center">
            <span className="block text-[11px] font-medium text-muted-foreground">
              Authorizing amount
            </span>
            <span className="text-lg font-extrabold tracking-tight text-foreground tabular-nums sm:text-xl">
              ₦{amount.toLocaleString("en-NG", { maximumFractionDigits: 2 })}
            </span>
          </div>
        )}

        {hasSavedPin ? (
          <form onSubmit={handleVerifyAndProceed} className="space-y-3">
            <div className="flex flex-col items-center space-y-1.5">
              <PinCodeBoxes
                value={pin}
                showPin={showPin}
                disabled={busy}
                hasError={Boolean(error)}
                label="Transaction PIN"
              />
              <PinVisibilityToggle
                showPin={showPin}
                onToggle={() => setShowPin((v) => !v)}
                disabled={busy}
              />
            </div>

            {error && (
              <p role="alert" className="text-center text-xs font-semibold text-destructive">
                {error}
              </p>
            )}

            <PinKeypad
              ref={keypadRef}
              value={pin}
              onChange={(val) => {
                setPin(val);
                setError("");
              }}
              disabled={busy}
              compact
              listenKeyboard={open}
              onSubmit={() => void submitVerifyAndProceed()}
            />

            <div className="grid grid-cols-2 gap-2 pt-0.5">
              <Button
                type="button"
                variant="outline"
                onClick={() => onOpenChange(false)}
                disabled={busy}
                className="h-11 rounded-xl"
              >
                Cancel
              </Button>
              <Button
                type="submit"
                disabled={busy || pin.length !== 4}
                className="h-11 rounded-xl font-bold"
              >
                {busy ? "Verifying…" : confirmLabel}
              </Button>
            </div>
          </form>
        ) : (
          <form onSubmit={handleCreateAndAuthorize} className="space-y-3">
            {/* Compact 2-step selector so the entire create-PIN flow fits without scrolling on mobile */}
            <div className="grid grid-cols-2 gap-1.5 rounded-xl bg-muted/60 p-1">
              <button
                type="button"
                disabled={busy}
                onClick={() => {
                  triggerHaptic("tap");
                  setActiveCreateField("new");
                }}
                className={cn(
                  "flex items-center justify-center gap-1.5 rounded-lg py-1.5 text-xs font-semibold transition-colors",
                  activeCreateField === "new"
                    ? "bg-card text-foreground shadow-sm"
                    : "text-muted-foreground hover:text-foreground"
                )}
              >
                {pin.length === 4 && (
                  <Check className="h-3.5 w-3.5 text-primary" aria-hidden="true" />
                )}
                1. New PIN
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => {
                  triggerHaptic("tap");
                  setActiveCreateField("confirm");
                }}
                className={cn(
                  "flex items-center justify-center gap-1.5 rounded-lg py-1.5 text-xs font-semibold transition-colors",
                  activeCreateField === "confirm"
                    ? "bg-card text-foreground shadow-sm"
                    : "text-muted-foreground hover:text-foreground"
                )}
              >
                {confirmNewPin.length === 4 && (
                  <Check className="h-3.5 w-3.5 text-primary" aria-hidden="true" />
                )}
                2. Confirm PIN
              </button>
            </div>

            <div className="flex flex-col items-center space-y-1.5">
              <PinCodeBoxes
                value={activeCreateField === "new" ? pin : confirmNewPin}
                showPin={showPin}
                active
                disabled={busy}
                hasError={Boolean(error)}
                label={activeCreateField === "new" ? "New 4-digit PIN" : "Confirm 4-digit PIN"}
              />
              <PinVisibilityToggle
                showPin={showPin}
                onToggle={() => setShowPin((v) => !v)}
                disabled={busy}
              />
            </div>

            {error && (
              <p role="alert" className="text-center text-xs font-semibold text-destructive">
                {error}
              </p>
            )}

            <PinKeypad
              ref={keypadRef}
              value={activeCreateField === "new" ? pin : confirmNewPin}
              onChange={handleCreateKeypadChange}
              disabled={busy}
              compact
              listenKeyboard={open}
              onSubmit={() => {
                if (pin.length === 4 && confirmNewPin.length === 4) {
                  void submitCreateAndAuthorize();
                }
              }}
            />

            <Button
              type="submit"
              disabled={busy || pin.length !== 4 || confirmNewPin.length !== 4}
              className="h-11 w-full gap-1.5 rounded-xl font-bold"
            >
              <ShieldCheck className="h-4 w-4" />
              {busy ? "Saving PIN…" : "Save PIN & Continue"}
            </Button>
          </form>
        )}
      </DialogContent>
    </Dialog>
  );
}
