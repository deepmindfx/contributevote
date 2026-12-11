import { useEffect, useMemo, useRef, useState } from "react";
import { Check, ChevronLeft, ChevronRight, Copy, Landmark, RefreshCw, Search, ShieldAlert, X } from "lucide-react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { GroupContributionService } from "@/services/supabase/groupContributionService";
import { naira } from "@/services/supabase/pricingService";
import { cn } from "@/lib/utils";

type Transfer = Awaited<ReturnType<typeof GroupContributionService.getPendingBankTransfers>>[number];
const dateFormat = new Intl.DateTimeFormat("en-NG", { dateStyle: "medium", timeStyle: "short", timeZone: "Africa/Lagos" });
const TRANSFERS_PAGE_SIZE = 8;

export function PendingBankTransfers({
  groupId,
  isAdmin,
  isPlatformAdmin = false,
  enableVotingRights = true,
  onAssigned,
}: {
  groupId: string;
  isAdmin: boolean;
  isPlatformAdmin?: boolean;
  enableVotingRights?: boolean;
  onAssigned?: () => void;
}) {
  const [payments, setPayments] = useState<Transfer[]>();
  const [accounts, setAccounts] = useState<Record<string, string>>({});
  const [assigning, setAssigning] = useState<string>();
  const assigningRef = useRef(false);
  const [copiedId, setCopiedId] = useState<string>();
  const [refreshing, setRefreshing] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const [page, setPage] = useState(1);
  const [error, setError] = useState("");
  const [version, setVersion] = useState(0);

  useEffect(() => {
    setSearchQuery("");
    setPage(1);
  }, [groupId]);

  useEffect(() => {
    if (!isAdmin) return;
    let active = true;
    if (version === 0) setPayments(undefined);
    else setRefreshing(true);
    setError("");
    void GroupContributionService.getPendingBankTransfers(groupId).then(
      (result) => {
        if (active) setPayments(result);
      },
      () => {
        if (active) setError("Couldn’t load outside bank transfers.");
      },
    ).finally(() => {
      if (active) setRefreshing(false);
    });
    return () => { active = false; };
  }, [groupId, isAdmin, version]);

  const filteredPayments = useMemo(() => {
    const list = payments ?? [];
    const q = searchQuery.trim().toLowerCase();
    if (!q) return list;
    return list.filter((p) =>
      [p.sender_name, p.sender_bank, p.reference_id, String(p.amount ?? "")]
        .filter(Boolean)
        .some((val) => String(val).toLowerCase().includes(q))
    );
  }, [payments, searchQuery]);

  const totalPages = Math.max(1, Math.ceil(filteredPayments.length / TRANSFERS_PAGE_SIZE));
  const safePage = Math.min(page, totalPages);
  const pageStart = (safePage - 1) * TRANSFERS_PAGE_SIZE;
  const pageEnd = Math.min(pageStart + TRANSFERS_PAGE_SIZE, filteredPayments.length);
  const visiblePayments = filteredPayments.slice(pageStart, pageEnd);

  useEffect(() => {
    if (page > totalPages) setPage(totalPages);
  }, [page, totalPages]);

  const copyReference = async (paymentId: string, reference: string) => {
    try {
      await navigator.clipboard.writeText(reference);
      setCopiedId(paymentId);
      toast.success("Reference copied");
      window.setTimeout(() => {
        setCopiedId((current) => (current === paymentId ? undefined : current));
      }, 2000);
    } catch {
      toast.error("Couldn’t copy reference.");
    }
  };

  const assign = async (paymentId: string) => {
    const account = accounts[paymentId]?.trim();
    if (assigningRef.current || assigning || !account) return;
    assigningRef.current = true;
    setAssigning(paymentId);
    try {
      await GroupContributionService.verifyBankTransfer(paymentId, account);
      setPayments((previous) => previous?.filter(({ id }) => id !== paymentId));
      setAccounts((previous) => {
        const next = { ...previous };
        delete next[paymentId];
        return next;
      });
      onAssigned?.();
      toast.success(
        enableVotingRights
          ? "Transfer linked. The contributor now has voting rights."
          : "Transfer linked to the contributor’s CollectiPay account."
      );
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Couldn’t link this transfer.");
    } finally {
      assigningRef.current = false;
      setAssigning(undefined);
    }
  };

  if (!isAdmin) return null;

  return (
    <Card className="space-y-4 rounded-2xl p-4 sm:p-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="font-semibold">Outside bank transfers</h3>
            {payments && payments.length > 0 && (
              <Badge variant="secondary" className="tabular-nums">
                {payments.length} pending
              </Badge>
            )}
          </div>
          <p className="mt-1 text-sm text-muted-foreground">
            Check the amount and reference, then use the sender’s verified email or user ID. If they’re new to CollectiPay, invite them to sign up first.
          </p>
          <p className="mt-1 text-xs text-muted-foreground">
            Linking gives the contributor a wallet for any refund. The payment is already in the group balance.
          </p>
        </div>
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={refreshing || !payments}
          onClick={() => setVersion((count) => count + 1)}
          className="h-9 shrink-0 gap-1.5 rounded-xl"
        >
          <RefreshCw size={14} className={cn(refreshing && "animate-spin")} aria-hidden="true" />
          Refresh
        </Button>
      </div>

      {payments && payments.length > 3 && (
        <div className="relative">
          <Search
            className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground"
            aria-hidden="true"
          />
          <Input
            type="text"
            value={searchQuery}
            onChange={(e) => {
              setSearchQuery(e.target.value);
              setPage(1);
            }}
            placeholder="Search by sender name, bank, amount, or reference…"
            aria-label="Search outside bank transfers"
            className="h-9 rounded-xl pl-9 pr-9 text-sm"
          />
          {searchQuery && (
            <button
              type="button"
              aria-label="Clear search"
              onClick={() => {
                setSearchQuery("");
                setPage(1);
              }}
              className="absolute right-2.5 top-1/2 -translate-y-1/2 rounded p-0.5 text-muted-foreground hover:bg-muted hover:text-foreground"
            >
              <X size={14} aria-hidden="true" />
            </button>
          )}
        </div>
      )}

      {error ? (
        <div className="flex flex-wrap items-center gap-2 text-sm">
          <p role="status">{error}</p>
          <Button variant="outline" size="sm" onClick={() => setVersion((count) => count + 1)}>
            Retry
          </Button>
        </div>
      ) : !payments ? (
        <p role="status" className="text-sm text-muted-foreground">Loading transfers…</p>
      ) : payments.length === 0 ? (
        <p className="text-sm text-muted-foreground">No outside transfers to assign.</p>
      ) : visiblePayments.length === 0 ? (
        <p className="py-4 text-center text-sm text-muted-foreground">
          No outside transfers match “{searchQuery.trim()}”.
        </p>
      ) : (
        <>
          <ul className="divide-y rounded-xl border">
            {visiblePayments.map((payment) => {
              const isFlaggedForCreator = payment.verification_status === "flagged" && !isPlatformAdmin;
              return (
                <li key={payment.id} className="space-y-3 p-3 sm:p-4">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="flex min-w-0 items-start gap-2.5">
                      <Landmark size={16} className="mt-0.5 shrink-0 text-primary" aria-hidden="true" />
                      <div className="min-w-0">
                        <p className="break-words text-sm font-semibold">
                          {payment.sender_name || "Unidentified sender"}
                        </p>
                        <p className="text-xs text-muted-foreground">
                          {[payment.sender_bank, dateFormat.format(new Date(payment.created_at))]
                            .filter(Boolean)
                            .join(" · ")}
                        </p>
                      </div>
                    </div>
                    <span className="font-semibold tabular-nums">{naira.format(payment.amount)}</span>
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-muted/40 px-2.5 py-1.5">
                    <p className="break-all font-mono text-[11px] text-muted-foreground">
                      Ref: {payment.reference_id}
                    </p>
                    <button
                      type="button"
                      onClick={() => void copyReference(payment.id, payment.reference_id)}
                      className="inline-flex shrink-0 items-center gap-1 rounded-md px-2 py-0.5 text-[11px] font-medium text-primary transition-colors hover:bg-primary/10"
                    >
                      {copiedId === payment.id ? (
                        <>
                          <Check size={12} aria-hidden="true" /> Copied
                        </>
                      ) : (
                        <>
                          <Copy size={12} aria-hidden="true" /> Copy
                        </>
                      )}
                    </button>
                  </div>

                  {payment.verification_status === "flagged" && (
                    <p className="flex items-start gap-2 rounded-lg border border-destructive/30 bg-destructive/10 px-3 py-2 text-xs font-medium text-destructive">
                      <ShieldAlert size={14} className="mt-0.5 shrink-0" aria-hidden="true" />
                      <span>
                        {isPlatformAdmin
                          ? "Flagged for compliance review — as a platform administrator, you may verify and link it below."
                          : "Flagged for platform compliance review. CollectiPay support must clear this payment before it can be linked."}
                      </span>
                    </p>
                  )}

                  {!isFlaggedForCreator && (
                    <form
                      className="flex flex-wrap items-end gap-2"
                      onSubmit={(event) => {
                        event.preventDefault();
                        void assign(payment.id);
                      }}
                    >
                      <div className="min-w-44 flex-1 space-y-1">
                        <Label htmlFor={`transfer-member-${payment.id}`}>Registered email or user ID</Label>
                        <Input
                          id={`transfer-member-${payment.id}`}
                          type="text"
                          autoComplete="off"
                          spellCheck={false}
                          placeholder="e.g. contributor@email.com or user ID"
                          disabled={assigning === payment.id}
                          value={accounts[payment.id] || ""}
                          onChange={(event) =>
                            setAccounts((previous) => ({ ...previous, [payment.id]: event.target.value }))
                          }
                        />
                      </div>
                      <Button
                        type="submit"
                        className="h-11 gap-2 rounded-xl"
                        disabled={!!assigning || !accounts[payment.id]?.trim()}
                      >
                        <Check size={16} aria-hidden="true" />
                        {assigning === payment.id
                          ? "Linking…"
                          : enableVotingRights
                            ? "Verify and grant rights"
                            : "Verify and link"}
                      </Button>
                    </form>
                  )}
                </li>
              );
            })}
          </ul>

          {filteredPayments.length > TRANSFERS_PAGE_SIZE && (
            <nav
              aria-label="Outside transfers pagination"
              className="flex flex-wrap items-center justify-between gap-2 pt-1 text-xs"
            >
              <span className="text-muted-foreground tabular-nums">
                Showing <strong className="font-semibold text-foreground">{pageStart + 1}–{pageEnd}</strong> of{" "}
                <strong className="font-semibold text-foreground">{filteredPayments.length}</strong>
              </span>
              <div className="flex items-center gap-1.5">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={safePage <= 1}
                  onClick={() => setPage((p) => Math.max(1, p - 1))}
                  className="h-8 gap-1 rounded-lg px-2.5 text-xs"
                >
                  <ChevronLeft size={14} aria-hidden="true" /> Prev
                </Button>
                <span className="px-1.5 text-muted-foreground tabular-nums">
                  {safePage} / {totalPages}
                </span>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={safePage >= totalPages}
                  onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                  className="h-8 gap-1 rounded-lg px-2.5 text-xs"
                >
                  Next <ChevronRight size={14} aria-hidden="true" />
                </Button>
              </div>
            </nav>
          )}
        </>
      )}
    </Card>
  );
}
