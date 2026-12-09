import { useEffect, useRef, useState } from "react";
import { Building2, Calendar, Check, Copy, Info, ShieldCheck, Target, TrendingUp, Users } from "lucide-react";
import { toast } from "sonner";
import { useShareGroupContributors } from "@/hooks/useShareGroupContributors";

interface PublicGroupStatsProps {
  groupId: string;
  groupName: string;
  currentAmount: number;
  targetAmount: number;
  frequency?: string | null;
  enableVotingRights?: boolean | null;
  votingThreshold?: number | null;
  accountNumber?: string | null;
  bankName?: string | null;
  accountName?: string | null;
  showProgressCard?: boolean;
  showBankDetails?: boolean;
}

const formatNaira = (value: number) =>
  `₦${(Number.isFinite(value) ? value : 0).toLocaleString("en-NG", { maximumFractionDigits: 2 })}`;

export function PublicGroupStats({
  groupId,
  groupName,
  currentAmount,
  targetAmount,
  frequency,
  enableVotingRights,
  votingThreshold,
  accountNumber,
  bankName,
  accountName,
  showProgressCard = true,
  showBankDetails = true,
}: PublicGroupStatsProps) {
  const { data: contributors = [] } = useShareGroupContributors(groupId, true);
  const [showAllContributors, setShowAllContributors] = useState(false);
  const [copiedAccount, setCopiedAccount] = useState(false);
  const copyTimerRef = useRef<number>();

  useEffect(() => {
    setShowAllContributors(false);
    setCopiedAccount(false);
  }, [groupId]);

  useEffect(() => {
    return () => {
      if (copyTimerRef.current) window.clearTimeout(copyTimerRef.current);
    };
  }, []);

  const raised = Number.isFinite(currentAmount) ? currentAmount : 0;
  const target = Number.isFinite(targetAmount) ? targetAmount : 0;
  const progress = target > 0 ? Math.min(100, Math.max(0, (raised / target) * 100)) : 0;
  const remaining = Math.max(0, target - raised);
  const isFunded = target > 0 && raised >= target;
  const contributorsTotal = contributors.reduce((sum, item) => sum + item.amount, 0);
  const visibleContributors = showAllContributors ? contributors : contributors.slice(0, 6);

  const copyAccountNumber = async () => {
    if (!accountNumber) return;
    try {
      await navigator.clipboard.writeText(accountNumber);
      setCopiedAccount(true);
      if (copyTimerRef.current) window.clearTimeout(copyTimerRef.current);
      copyTimerRef.current = window.setTimeout(() => setCopiedAccount(false), 2_000);
      toast.success("Group account number copied");
    } catch {
      toast.error("Couldn’t copy account number.");
    }
  };

  return (
    <div className="space-y-4">
      {/* Funding Progress Card */}
      {showProgressCard && (
        <div className="rounded-2xl border border-[#e3ece7] bg-[#f5f8f6] p-4 sm:p-5">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <div>
              <span className="block text-[11px] font-bold uppercase tracking-wider text-[#5b6d64]">
                Total Raised
              </span>
              <span className="mt-0.5 block font-['Instrument_Sans',sans-serif] text-2xl font-extrabold tracking-tight text-[#0f1729] tabular-nums sm:text-3xl">
                {formatNaira(raised)}
              </span>
            </div>
            <span
              className={
                isFunded
                  ? "rounded-full bg-[#dcf7a7] px-3 py-1 text-xs font-extrabold text-[#07261c] tabular-nums"
                  : "rounded-full bg-[#e1f6eb] px-3 py-1 text-xs font-bold text-[#047857] tabular-nums"
              }
            >
              {isFunded ? "Goal Reached · 100%" : `${progress.toFixed(progress > 0 && progress < 1 ? 1 : 0)}% funded`}
            </span>
          </div>

          <p className="mt-1 text-xs text-[#64717d] tabular-nums">
            of {formatNaira(target)} target goal
          </p>

          <div className="mt-3 h-2.5 w-full overflow-hidden rounded-full bg-[#dfe8e3]">
            <div
              className="h-full rounded-full bg-gradient-to-r from-[#075847] to-[#059669] transition-all duration-300"
              style={{ width: `${Math.max(progress, raised > 0 ? 4 : 0)}%` }}
            />
          </div>

          <div className="mt-4 grid grid-cols-2 gap-2.5 sm:grid-cols-3">
            <div className="rounded-xl bg-white px-3 py-2.5 shadow-[0_1px_2px_rgba(7,25,19,0.04)]">
              <span className="flex items-center gap-1 text-[10.5px] font-semibold uppercase tracking-wide text-[#64717d]">
                <Target className="h-3 w-3 text-[#059669]" />
                Remaining
              </span>
              <span className="mt-0.5 block truncate text-sm font-bold text-[#0f1729] tabular-nums">
                {isFunded ? "₦0 · Done" : formatNaira(remaining)}
              </span>
            </div>

            {contributors.length > 0 ? (
              <div className="rounded-xl bg-white px-3 py-2.5 shadow-[0_1px_2px_rgba(7,25,19,0.04)]">
                <span className="flex items-center gap-1 text-[10.5px] font-semibold uppercase tracking-wide text-[#64717d]">
                  <Users className="h-3 w-3 text-[#059669]" />
                  Contributors
                </span>
                <span className="mt-0.5 block truncate text-sm font-bold text-[#0f1729] tabular-nums">
                  {contributors.length} {contributors.length === 1 ? "person" : "people"}
                </span>
              </div>
            ) : (
              <div className="rounded-xl bg-white px-3 py-2.5 shadow-[0_1px_2px_rgba(7,25,19,0.04)]">
                <span className="flex items-center gap-1 text-[10.5px] font-semibold uppercase tracking-wide text-[#64717d]">
                  <Calendar className="h-3 w-3 text-[#059669]" />
                  Schedule
                </span>
                <span className="mt-0.5 block truncate text-sm font-bold capitalize text-[#0f1729]">
                  {frequency || "Flexible"}
                </span>
              </div>
            )}

            <div className="col-span-2 rounded-xl bg-white px-3 py-2.5 shadow-[0_1px_2px_rgba(7,25,19,0.04)] sm:col-span-1">
              <span className="flex items-center gap-1 text-[10.5px] font-semibold uppercase tracking-wide text-[#64717d]">
                <ShieldCheck className="h-3 w-3 text-[#059669]" />
                Payouts
              </span>
              <span className="mt-0.5 block truncate text-sm font-bold text-[#0f1729]">
                {enableVotingRights !== false
                  ? `${votingThreshold || 60}% member vote`
                  : "Admin direct"}
              </span>
            </div>
          </div>
        </div>
      )}

      {/* Direct Bank Transfer Card (Guests can contribute directly from any bank app) */}
      {showBankDetails && accountNumber && (
        <div className="overflow-hidden rounded-2xl border border-[#e3ece7] bg-white">
          <div className="flex items-center justify-between gap-3 p-4">
            <div className="min-w-0">
              <span className="flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-[#059669]">
                <Building2 className="h-3.5 w-3.5" />
                Direct Bank Transfer
              </span>
              <p className="mt-1 font-mono text-xl font-extrabold tracking-wider text-[#0f1729] tabular-nums">
                {accountNumber}
              </p>
              <p className="mt-0.5 truncate text-xs text-[#64717d]">
                {bankName || "Dedicated Virtual Account"} · {accountName || groupName}
              </p>
            </div>
            <button
              type="button"
              onClick={() => void copyAccountNumber()}
              className="inline-flex h-10 shrink-0 items-center gap-1.5 rounded-xl border border-[#d5e0db] bg-[#f5f8f6] px-3 text-xs font-bold text-[#0f1729] transition-colors hover:bg-[#e8f0ec]"
            >
              {copiedAccount ? <Check className="h-3.5 w-3.5 text-[#059669]" /> : <Copy className="h-3.5 w-3.5" />}
              {copiedAccount ? "Copied" : "Copy"}
            </button>
          </div>

          <div
            role="note"
            className="flex items-start gap-2.5 border-t border-[#f3dfc1] bg-[#fffaf0] px-4 py-3 text-xs leading-relaxed text-[#43280a]"
          >
            <Info className="mt-0.5 h-4 w-4 shrink-0 text-[#b45309]" aria-hidden="true" />
            <p>
              <strong className="font-extrabold text-[#1f1305]">
                You can contribute without joining.
              </strong>{" "}
              {enableVotingRights !== false ? (
                <>
                  Transfer straight to this bank account from any bank app —{" "}
                  <strong className="font-extrabold text-[#92400e]">
                    but you can’t vote on payouts if you contribute outside the app.
                  </strong>{" "}
                  Join and contribute inside CollectiPay to get voting rights.
                </>
              ) : (
                <>
                  Send directly to this bank account from any Nigerian bank app — no CollectiPay
                  account required.
                </>
              )}
            </p>
          </div>
        </div>
      )}

      {/* Public Contributors Ledger */}
      {contributors.length > 0 && (
        <div className="overflow-hidden rounded-2xl border border-[#e3ece7] bg-white">
          <div className="flex items-center justify-between gap-2 border-b border-[#edf3f0] bg-[#f8fbf9] px-4 py-3">
            <span className="flex items-center gap-1.5 text-xs font-extrabold uppercase tracking-wider text-[#065f46]">
              <TrendingUp className="h-3.5 w-3.5 text-[#059669]" />
              Public Contributors
            </span>
            <span className="rounded-full bg-[#e1f6eb] px-2.5 py-0.5 text-[11px] font-bold text-[#047857] tabular-nums">
              {contributors.length} {contributors.length === 1 ? "contributor" : "contributors"}
            </span>
          </div>

          <ul className="divide-y divide-[#edf3f0]">
            {visibleContributors.map((item, index) => (
              <li
                key={`${item.name}-${index}`}
                className="flex items-center justify-between gap-3 px-4 py-2.5 text-sm"
              >
                <div className="flex min-w-0 items-center gap-2.5">
                  <span className="grid h-6 w-6 shrink-0 place-items-center rounded-full bg-[#e8f4ee] text-[11px] font-bold text-[#065f46] tabular-nums">
                    {index + 1}
                  </span>
                  <span className="truncate font-semibold text-[#0f1729]">{item.name}</span>
                </div>
                <span className="shrink-0 font-bold text-[#0f1729] tabular-nums">
                  {formatNaira(item.amount)}
                </span>
              </li>
            ))}
          </ul>

          {contributors.length > 6 && (
            <button
              type="button"
              onClick={() => setShowAllContributors((prev) => !prev)}
              className="w-full border-t border-[#edf3f0] py-2.5 text-center text-xs font-bold text-[#059669] transition-colors hover:bg-[#f5f8f6]"
            >
              {showAllContributors
                ? "Show fewer contributors"
                : `Show all ${contributors.length} contributors`}
            </button>
          )}

          <div className="flex items-center justify-between border-t border-[#dfe8e3] bg-[#f2f8f5] px-4 py-3 text-xs">
            <span className="font-bold uppercase tracking-wider text-[#4b5b53]">
              Total Contributed
            </span>
            <span className="text-sm font-extrabold text-[#065f46] tabular-nums">
              {formatNaira(contributorsTotal)}
            </span>
          </div>
        </div>
      )}
    </div>
  );
}
