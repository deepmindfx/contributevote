import { useEffect, useMemo, useRef, useState } from "react";
import {
  Building2,
  Calendar,
  Check,
  ChevronLeft,
  ChevronRight,
  Copy,
  Info,
  Search,
  ShieldCheck,
  Target,
  TrendingUp,
  Users,
  X,
} from "lucide-react";
import { toast } from "sonner";
import { useShareGroupContributors } from "@/hooks/useShareGroupContributors";

const CONTRIBUTORS_PAGE_SIZE = 10;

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
  const [contributorPage, setContributorPage] = useState(1);
  const [contributorQuery, setContributorQuery] = useState("");
  const [copiedAccount, setCopiedAccount] = useState(false);
  const copyTimerRef = useRef<number>();
  const listRef = useRef<HTMLUListElement | null>(null);

  useEffect(() => {
    setContributorPage(1);
    setContributorQuery("");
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

  const rankedContributors = useMemo(
    () => contributors.map((item, idx) => ({ ...item, rank: idx + 1 })),
    [contributors]
  );

  const filteredContributors = useMemo(() => {
    const q = contributorQuery.trim().toLowerCase();
    if (!q) return rankedContributors;
    return rankedContributors.filter((item) => item.name.toLowerCase().includes(q));
  }, [rankedContributors, contributorQuery]);

  const totalPages = Math.max(1, Math.ceil(filteredContributors.length / CONTRIBUTORS_PAGE_SIZE));
  const safePage = Math.min(contributorPage, totalPages);
  const pageStart = (safePage - 1) * CONTRIBUTORS_PAGE_SIZE;
  const pageEnd = Math.min(pageStart + CONTRIBUTORS_PAGE_SIZE, filteredContributors.length);
  const visibleContributors = filteredContributors.slice(pageStart, pageEnd);

  useEffect(() => {
    if (contributorPage > totalPages) {
      setContributorPage(totalPages);
    }
  }, [contributorPage, totalPages]);

  const goToPage = (nextPage: number) => {
    const clamped = Math.min(totalPages, Math.max(1, nextPage));
    setContributorPage(clamped);
    listRef.current?.scrollTo({ top: 0, behavior: "smooth" });
  };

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
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#edf3f0] bg-[#f8fbf9] px-4 py-3">
            <span className="flex items-center gap-1.5 text-xs font-extrabold uppercase tracking-wider text-[#065f46]">
              <TrendingUp className="h-3.5 w-3.5 text-[#059669]" />
              Public Contributors
            </span>
            <span className="rounded-full bg-[#e1f6eb] px-2.5 py-0.5 text-[11px] font-bold text-[#047857] tabular-nums">
              {contributors.length} {contributors.length === 1 ? "contributor" : "contributors"}
            </span>
          </div>

          {contributors.length > CONTRIBUTORS_PAGE_SIZE && (
            <div className="border-b border-[#edf3f0] bg-[#fbfdfc] px-3.5 py-2.5">
              <div className="relative">
                <Search
                  className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#64717d]"
                  aria-hidden="true"
                />
                <input
                  type="text"
                  value={contributorQuery}
                  onChange={(e) => {
                    setContributorQuery(e.target.value);
                    setContributorPage(1);
                  }}
                  placeholder="Find a contributor…"
                  aria-label="Search public contributors"
                  className="h-8 w-full rounded-lg border border-[#d9e5df] bg-white pl-8 pr-8 text-xs text-[#0f1729] placeholder:text-[#7c8b85] focus:border-[#059669] focus:outline-none"
                />
                {contributorQuery && (
                  <button
                    type="button"
                    aria-label="Clear search"
                    onClick={() => {
                      setContributorQuery("");
                      setContributorPage(1);
                    }}
                    className="absolute right-2 top-1/2 -translate-y-1/2 rounded p-0.5 text-[#64717d] hover:bg-[#edf3f0] hover:text-[#0f1729]"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                )}
              </div>
            </div>
          )}

          {visibleContributors.length > 0 ? (
            <ul
              ref={listRef}
              className="max-h-[21rem] divide-y divide-[#edf3f0] overflow-y-auto overscroll-contain"
              aria-label="Public contributors list"
            >
              {visibleContributors.map((item) => (
                <li
                  key={`${item.rank}-${item.name}`}
                  className="flex items-center justify-between gap-3 px-4 py-2.5 text-sm"
                >
                  <div className="flex min-w-0 items-center gap-2.5">
                    <span className="grid h-6 w-6 shrink-0 place-items-center rounded-full bg-[#e8f4ee] text-[11px] font-bold text-[#065f46] tabular-nums">
                      {item.rank}
                    </span>
                    <span className="truncate font-semibold text-[#0f1729]">{item.name}</span>
                  </div>
                  <span className="shrink-0 font-bold text-[#0f1729] tabular-nums">
                    {formatNaira(item.amount)}
                  </span>
                </li>
              ))}
            </ul>
          ) : (
            <p className="px-4 py-6 text-center text-xs text-[#64717d]">
              No contributors match “{contributorQuery.trim()}”.
            </p>
          )}

          {filteredContributors.length > CONTRIBUTORS_PAGE_SIZE && (
            <nav
              aria-label="Contributors pagination"
              className="flex flex-wrap items-center justify-between gap-2 border-t border-[#edf3f0] bg-[#fbfdfc] px-3.5 py-2.5 text-xs"
            >
              <span className="text-[#64717d] tabular-nums">
                Showing <strong className="font-semibold text-[#0f1729]">{pageStart + 1}–{pageEnd}</strong> of{" "}
                <strong className="font-semibold text-[#0f1729]">{filteredContributors.length}</strong>
              </span>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  disabled={safePage <= 1}
                  onClick={() => goToPage(safePage - 1)}
                  className="inline-flex h-7 items-center gap-1 rounded-lg border border-[#d5e0db] bg-white px-2.5 font-semibold text-[#0f1729] transition-colors hover:bg-[#f2f8f5] disabled:cursor-not-allowed disabled:opacity-45"
                >
                  <ChevronLeft className="h-3.5 w-3.5" aria-hidden="true" />
                  Prev
                </button>
                <span className="px-1 font-semibold text-[#4b5b53] tabular-nums">
                  {safePage} / {totalPages}
                </span>
                <button
                  type="button"
                  disabled={safePage >= totalPages}
                  onClick={() => goToPage(safePage + 1)}
                  className="inline-flex h-7 items-center gap-1 rounded-lg border border-[#d5e0db] bg-white px-2.5 font-semibold text-[#0f1729] transition-colors hover:bg-[#f2f8f5] disabled:cursor-not-allowed disabled:opacity-45"
                >
                  Next
                  <ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />
                </button>
              </div>
            </nav>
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
