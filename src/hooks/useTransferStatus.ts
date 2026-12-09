import { useCallback, useEffect, useRef, useState } from "react";
import { supabase } from "@/integrations/supabase/client";

const extractFailureMessage = (meta: unknown): string | undefined => {
  if (!meta || typeof meta !== "object") return undefined;
  const record = meta as Record<string, unknown>;
  const raw = record.complete_message;
  return typeof raw === "string" && raw.trim() ? raw.trim() : undefined;
};

const isTerminalStatus = (status: unknown): status is string =>
  typeof status === "string" &&
  ["completed", "failed", "successful", "cancelled", "canceled", "rejected"].includes(status.toLowerCase());

// Escalating delays (ms) between direct Flutterwave reconciliation checks while a transfer is pending:
// Fast right after send (2.5s, 3.5s, 5s), then steady every 8s, capped at MAX_AUTO_PROVIDER_CHECKS (~2.5 min)
// so permanently stuck transfers stop hammering the Edge Function while Realtime & manual refresh stay active.
const PROVIDER_CHECK_DELAYS_MS = [2_500, 3_500, 5_000, 8_000];
const MAX_AUTO_PROVIDER_CHECKS = 20;

export function useTransferStatus(
  reference: string | undefined,
  status: string | undefined,
  userId: string | undefined,
  onStatus: (status: string, completeMessage?: string) => void
) {
  const pending = ["new", "initiated", "pending", "processing", ""].includes(status?.toLowerCase() || "");
  const [checkingNow, setCheckingNow] = useState(false);
  const inFlightRef = useRef(false);
  const onStatusRef = useRef(onStatus);
  onStatusRef.current = onStatus;

  const queryProviderStatus = useCallback(
    async (forceProviderCheck: boolean) => {
      if (!reference?.startsWith("TRF_") || !userId || !pending || inFlightRef.current) return;
      inFlightRef.current = true;
      if (forceProviderCheck) setCheckingNow(true);
      try {
        const { data } = await supabase
          .from("transactions")
          .select("status,metadata")
          .eq("user_id", userId)
          .eq("reference_id", reference)
          .maybeSingle();

        if (data?.status && isTerminalStatus(data.status)) {
          onStatusRef.current(data.status, extractFailureMessage(data.metadata));
          return;
        }

        if (forceProviderCheck) {
          const { data: result } = await supabase.functions.invoke("flutterwave-transfer", {
            body: { action: "status", reference },
          });
          const msg =
            typeof result?.complete_message === "string" && result.complete_message.trim()
              ? result.complete_message.trim()
              : undefined;
          if (isTerminalStatus(result?.status)) {
            onStatusRef.current(result.status, msg);
          }
        }
      } catch {
        // Temporary network hiccup will be retried on the next scheduled tick.
      } finally {
        inFlightRef.current = false;
        if (forceProviderCheck) setCheckingNow(false);
      }
    },
    [reference, userId, pending]
  );

  const checkNow = useCallback(() => {
    void queryProviderStatus(true);
  }, [queryProviderStatus]);

  useEffect(() => {
    if (!reference?.startsWith("TRF_") || !userId || !pending) {
      setCheckingNow(false);
      return;
    }

    let stopped = false;
    let providerAttempt = 0;
    let providerTimer: number | undefined;

    const scheduleProviderCheck = () => {
      if (stopped || providerAttempt >= MAX_AUTO_PROVIDER_CHECKS) return;
      const delay = PROVIDER_CHECK_DELAYS_MS[Math.min(providerAttempt, PROVIDER_CHECK_DELAYS_MS.length - 1)];
      providerTimer = window.setTimeout(async () => {
        if (stopped || providerAttempt >= MAX_AUTO_PROVIDER_CHECKS) return;
        if (document.visibilityState !== "hidden") {
          providerAttempt++;
          await queryProviderStatus(true);
        }
        scheduleProviderCheck();
      }, delay);
    };

    // Fast DB read immediately + every 2.5s (catches webhook updates even if Realtime drops on mobile LTE)
    void queryProviderStatus(false);
    const dbTimer = window.setInterval(() => {
      if (!stopped && document.visibilityState !== "hidden") {
        void queryProviderStatus(false);
      }
    }, 2_500);

    scheduleProviderCheck();

    const onWake = () => {
      if (!stopped && document.visibilityState !== "hidden") {
        if (providerAttempt < MAX_AUTO_PROVIDER_CHECKS) {
          providerAttempt++;
          void queryProviderStatus(true);
        } else {
          void queryProviderStatus(false);
        }
      }
    };
    document.addEventListener("visibilitychange", onWake);
    window.addEventListener("online", onWake);
    window.addEventListener("focus", onWake);

    const channel = supabase
      .channel(`transfer-status-${reference}`)
      .on(
        "postgres_changes",
        { event: "UPDATE", schema: "public", table: "transactions", filter: `reference_id=eq.${reference}` },
        ({ new: row }) => {
          if (!stopped && row.user_id === userId && isTerminalStatus(row.status)) {
            onStatusRef.current(row.status, extractFailureMessage(row.metadata));
          }
        }
      )
      .subscribe();

    return () => {
      stopped = true;
      window.clearInterval(dbTimer);
      if (providerTimer !== undefined) window.clearTimeout(providerTimer);
      document.removeEventListener("visibilitychange", onWake);
      window.removeEventListener("online", onWake);
      window.removeEventListener("focus", onWake);
      void supabase.removeChannel(channel);
    };
  }, [reference, pending, userId, queryProviderStatus]);

  return { checkingNow, checkNow };
}
