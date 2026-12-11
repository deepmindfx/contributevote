import { useRef, useState } from "react";
import { Lock, Repeat, ShieldCheck, Users } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { saveUserBvn } from "@/services/supabase/groupEnhancementService";
import {
  formatAdasheDuration,
  type AdasheCircleStatus,
  type AdasheFrequency,
  type AdashePayoutOrderMode,
} from "@/services/supabase/adasheService";
import {
  computeAdashePayoutFee,
  formatAdashePayoutFeeLabel,
} from "@/services/supabase/pricingService";
import { useAdasheLanguage } from "@/lib/adasheI18n";
import { AdasheLanguageSwitcher } from "./AdasheLanguageSwitcher";

export interface AdashePreviewSummary {
  contribution_amount: number;
  member_limit: number;
  pot_amount: number;
  active_member_count: number;
  spots_remaining?: number;
  frequency: AdasheFrequency;
  start_date: string;
  grace_period_hours: number;
  payout_order_mode: AdashePayoutOrderMode;
  circle_status: AdasheCircleStatus;
  fee_percent_snapshot?: number;
  fee_cap_snapshot?: number;
}

export function AdasheInvitePreviewCard({
  groupId,
  preview,
  needsBvn,
  onBvnVerified,
}: {
  groupId?: string | null;
  preview: AdashePreviewSummary;
  needsBvn: boolean;
  onBvnVerified: () => Promise<void>;
}) {
  const { lang, setLang, t } = useAdasheLanguage(groupId);
  const [bvn, setBvn] = useState("");
  const [verifying, setVerifying] = useState(false);
  const verifyingRef = useRef(false);

  const amount = Number(preview.contribution_amount || 0);
  const memberLimit = Number(preview.member_limit || 2);
  const pot = Number(preview.pot_amount || amount * memberLimit);
  const payoutBreakdown = computeAdashePayoutFee(
    pot,
    Number(preview.fee_percent_snapshot ?? 0),
    Number(preview.fee_cap_snapshot ?? 0)
  );
  const spotsRemaining =
    typeof preview.spots_remaining === "number"
      ? preview.spots_remaining
      : Math.max(0, memberLimit - Number(preview.active_member_count || 0));

  const handleVerifyBvn = async (e: React.FormEvent) => {
    e.preventDefault();
    if (verifyingRef.current || verifying) return;
    const clean = bvn.replace(/\D/g, "");
    if (clean.length !== 11) {
      toast.error("Please enter a valid 11-digit BVN.");
      return;
    }
    verifyingRef.current = true;
    setVerifying(true);
    try {
      const res = await saveUserBvn(clean);
      if (!res.success) {
        toast.error(res.error || "Could not verify your BVN. Please double-check and try again.");
        return;
      }
      toast.success(`BVN ending in ${res.bvn_last4} verified! You can now join this circle.`);
      setBvn("");
      await onBvnVerified();
    } catch (err: any) {
      toast.error(err?.message || "Failed to verify BVN.");
    } finally {
      verifyingRef.current = false;
      setVerifying(false);
    }
  };

  return (
    <div className="space-y-4">
      {/* Plain-English Adashe Summary Banner */}
      <div className="rounded-2xl border border-[#bde6d2] bg-gradient-to-br from-[#e7f8ef] to-[#f4fbf7] p-4 text-[#0c3027]">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2">
            <span className="inline-flex items-center gap-1.5 rounded-full bg-[#0b352a] px-2.5 py-1 text-[11px] font-bold text-[#dbf5b4]">
              <Repeat className="h-3 w-3" />
              {t.term} · {t.privateLabel}
            </span>
            <span className="inline-flex items-center gap-1 text-xs font-bold text-[#0f6a47] tabular-nums">
              <Users className="h-3.5 w-3.5" />
              {preview.active_member_count}/{memberLimit}{" "}
              {spotsRemaining > 0 ? t.spotsLeftText(spotsRemaining) : t.fullText}
            </span>
          </div>
          <AdasheLanguageSwitcher lang={lang} onChange={setLang} variant="surface" />
        </div>

        <p className="mt-3 text-sm font-bold leading-snug text-[#0c3027]">
          {t.summaryFormula(
            memberLimit,
            `₦${amount.toLocaleString("en-NG")}`,
            t.frequencyAdverb(preview.frequency),
            `₦${payoutBreakdown.net.toLocaleString("en-NG", { maximumFractionDigits: 2 })}`,
            formatAdasheDuration(memberLimit, preview.frequency)
          )}
        </p>

        <div className="mt-3 grid grid-cols-2 gap-2 border-t border-[#cce9da] pt-3 text-xs">
          <div>
            <span className="block text-[10.5px] font-semibold uppercase text-[#4d6e62]">
              {t.potPerRoundLabel}
            </span>
            <strong className="text-sm font-extrabold text-[#0c3027] tabular-nums">
              ₦{pot.toLocaleString("en-NG")}
            </strong>
          </div>
          <div>
            <span className="block text-[10.5px] font-semibold uppercase text-[#4d6e62]">
              {t.turnOrderTitle}
            </span>
            <strong className="text-sm font-bold text-[#0c3027]">
              {t.payoutOrderLabel(preview.payout_order_mode)}
            </strong>
          </div>
          <div>
            <span className="block text-[10.5px] font-semibold uppercase text-[#4d6e62]">
              {t.scheduleAndGraceLabel}
            </span>
            <strong className="font-bold text-[#0c3027]">
              {t.frequencyLabel(preview.frequency)} · {preview.grace_period_hours}h
            </strong>
          </div>
          <div>
            <span className="block text-[10.5px] font-semibold uppercase text-[#4d6e62]">
              {t.payoutFeeLabel}
            </span>
            <strong className="font-bold text-[#0f6a47] tabular-nums">
              {payoutBreakdown.fee > 0
                ? `${formatAdashePayoutFeeLabel(payoutBreakdown.feePercent, payoutBreakdown.feeCap)} (₦${payoutBreakdown.fee.toLocaleString("en-NG", { maximumFractionDigits: 2 })})`
                : t.freeWalletPayout}
            </strong>
          </div>
        </div>
      </div>

      {/* Inline BVN Verification Gate when signed-in user lacks BVN */}
      {needsBvn && (
        <form
          onSubmit={handleVerifyBvn}
          className="space-y-3 rounded-2xl border border-amber-300 bg-amber-50/80 p-4 text-[#0f1729]"
        >
          <div className="flex items-start gap-2.5">
            <span className="grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-amber-500/15 text-amber-800">
              <ShieldCheck className="h-5 w-5" />
            </span>
            <div>
              <p className="text-sm font-bold text-[#0f1729]">
                Quick safety check: Verify your BVN to join
              </p>
              <p className="mt-0.5 text-xs leading-relaxed text-[#52606d]">
                Every member in an Adashe circle verifies their 11-digit BVN once so everyone is real and accountable. Your BVN stays private and is never shown to other members.
              </p>
            </div>
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="adashe-join-bvn" className="text-xs font-bold text-[#0f1729]">
              11-Digit BVN
            </Label>
            <Input
              id="adashe-join-bvn"
              type="text"
              inputMode="numeric"
              autoComplete="off"
              maxLength={11}
              placeholder="Enter 11-digit BVN"
              value={bvn}
              onChange={(e) => setBvn(e.target.value.replace(/\D/g, "").slice(0, 11))}
              className="h-11 rounded-xl bg-white font-mono font-bold tracking-[0.12em] text-[#0f1729]"
            />
          </div>

          <Button
            type="submit"
            disabled={verifying || bvn.length !== 11}
            className="h-11 w-full gap-1.5 rounded-xl font-bold"
          >
            <Lock className="h-4 w-4" />
            {verifying ? "Verifying BVN…" : "Verify BVN & Unlock Join"}
          </Button>
        </form>
      )}
    </div>
  );
}
