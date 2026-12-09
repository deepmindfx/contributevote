import { useEffect, useId, useMemo, useRef, useState } from "react";
import { Building2, Check, Copy, Info, Share2, Users } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { CollectiPayMark } from "@/components/ui/BrandLoader";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { getCategoryLabel } from "@/services/supabase/groupEnhancementService";
import { useShareGroupContributors } from "@/hooks/useShareGroupContributors";
import { GroupSharePreview } from "./GroupSharePreview";
import { COLLECTIPAY_SHARE_HOST, formatShareContributorsCaption } from "./groupShareImage";
import type { GroupShareArtwork } from "./groupShareImage";

interface ShareableBankCardProps {
  groupId?: string;
  groupName: string;
  accountNumber: string;
  bankName: string;
  accountName: string;
  category?: string | null;
  coverUrl?: string | null;
  coverLoading?: boolean;
  joinLink?: string;
  enableVotingRights?: boolean | null;
  active: boolean;
}

export function ShareableBankCard({
  groupId, groupName, accountNumber, bankName, accountName, category, coverUrl, coverLoading = false, joinLink, enableVotingRights, active,
}: ShareableBankCardProps) {
  const checkboxId = useId();
  const [shareOpen, setShareOpen] = useState(false);
  const [includeContributors, setIncludeContributors] = useState(true);
  const [copied, setCopied] = useState<"number" | "details">();
  const copyTimerRef = useRef<number>();
  const { data: contributors = [], isLoading: loadingContributors } = useShareGroupContributors(groupId, shareOpen);
  const waitingForContributors = Boolean(groupId) && includeContributors && loadingContributors;
  const activeContributors = useMemo(
    () => (includeContributors && contributors.length > 0 ? contributors : undefined),
    [contributors, includeContributors]
  );

  useEffect(() => {
    return () => {
      if (copyTimerRef.current) window.clearTimeout(copyTimerRef.current);
    };
  }, []);

  const artwork = useMemo<GroupShareArtwork>(() => ({
    kind: "bank", name: groupName, category: getCategoryLabel(category || "community"), coverUrl, joinLink,
    bank: { number: accountNumber, bank: bankName, name: accountName },
    contributors: activeContributors,
  }), [accountName, accountNumber, activeContributors, bankName, category, coverUrl, groupName, joinLink]);
  const bankDetailsText = [
    groupName + " · CollectiPay group account",
    accountNumber,
    bankName,
    accountName,
    joinLink || "https://" + COLLECTIPAY_SHARE_HOST,
  ].join("\n");
  const contributorsCaption = formatShareContributorsCaption(activeContributors);
  const shareCaption = [
    groupName + " · CollectiPay group account",
    accountNumber,
    bankName,
    accountName,
    contributorsCaption,
    joinLink || "https://" + COLLECTIPAY_SHARE_HOST,
  ].filter(Boolean).join("\n\n");

  const copy = async (field: "number" | "details") => {
    try {
      await navigator.clipboard.writeText(field === "number" ? accountNumber : bankDetailsText);
      setCopied(field);
      if (copyTimerRef.current) window.clearTimeout(copyTimerRef.current);
      copyTimerRef.current = window.setTimeout(
        () => setCopied((current) => (current === field ? undefined : current)),
        2_000
      );
      toast.success(field === "number" ? "Account number copied" : "Account details copied");
    } catch {
      toast.error("Couldn’t copy. Try again.");
    }
  };

  return (
    <div className="min-w-0 space-y-4">
      <div className="overflow-hidden rounded-2xl border bg-background">
        <div className="flex items-start gap-3 bg-[#0b3d31] p-4 text-white sm:p-5">
          <div className="grid size-10 shrink-0 place-items-center rounded-xl bg-white/10 text-[#ddefc4]">
            <Building2 size={19} aria-hidden="true" />
          </div>
          <div className="min-w-0">
            <p className="text-xs font-semibold text-[#cee8da]">Dedicated group account</p>
            <h3 className="mt-0.5 break-words text-lg font-semibold leading-snug">{groupName}</h3>
          </div>
        </div>
        <dl className="divide-y px-4 sm:px-5">
          <div className="flex flex-wrap items-center justify-between gap-2 py-4">
            <div className="min-w-0">
              <dt className="text-xs font-medium text-muted-foreground">Account number</dt>
              <dd className="mt-1 font-mono text-xl font-bold tabular-nums tracking-wider sm:text-2xl">{accountNumber}</dd>
            </div>
            {active && <Button type="button" variant="outline" size="sm" onClick={() => void copy("number")} className="h-10 gap-2 rounded-xl">
              {copied === "number" ? <Check size={15} /> : <Copy size={15} />}
              {copied === "number" ? "Copied" : "Copy number"}
            </Button>}
          </div>
          <div className="grid gap-3 py-4 sm:grid-cols-2">
            <div className="min-w-0">
              <dt className="text-xs font-medium text-muted-foreground">Bank</dt>
              <dd className="mt-1 break-words text-sm font-semibold">{bankName}</dd>
            </div>
            <div className="min-w-0">
              <dt className="text-xs font-medium text-muted-foreground">Account name</dt>
              <dd className="mt-1 break-words text-sm font-semibold">{accountName}</dd>
            </div>
          </div>
        </dl>
        <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 border-t bg-muted/35 px-4 py-3 text-xs sm:px-5">
          <span className="flex items-center gap-1.5 font-semibold"><CollectiPayMark size={18} /> Created with CollectiPay</span>
          <span className="text-muted-foreground">{COLLECTIPAY_SHARE_HOST}</span>
        </div>
      </div>
      {active && (
        <div
          role="note"
          className="flex items-start gap-2.5 rounded-xl border border-amber-500/30 bg-amber-500/10 px-3.5 py-2.5 text-xs leading-relaxed text-foreground"
        >
          <Info className="mt-0.5 h-4 w-4 shrink-0 text-amber-600 dark:text-amber-400" aria-hidden="true" />
          <p>
            <strong className="font-bold">Anyone can contribute without joining</strong> by
            transferring straight to this bank account
            {enableVotingRights !== false ? (
              <>
                {" "}— <strong className="font-bold">but outside bank transfers can’t vote on payouts.</strong>{" "}
                Join and contribute inside CollectiPay to get voting rights.
              </>
            ) : (
              "."
            )}
          </p>
        </div>
      )}
      {active && <div className="grid gap-2 sm:grid-cols-2">
        <Button type="button" variant="outline" onClick={() => void copy("details")} className="h-11 gap-2 rounded-xl">
          {copied === "details" ? <Check size={16} /> : <Copy size={16} />} Copy details
        </Button>
        <Dialog open={shareOpen} onOpenChange={setShareOpen}>
          <DialogTrigger asChild>
            <Button type="button" className="h-11 gap-2 rounded-xl"><Share2 size={16} /> Share card</Button>
          </DialogTrigger>
          <DialogContent className="max-h-[92dvh] overflow-y-auto sm:max-w-lg">
            <DialogHeader>
              <DialogTitle>Share bank details</DialogTitle>
              <DialogDescription>Send a CollectiPay card with the group’s transfer details.</DialogDescription>
            </DialogHeader>
            {groupId && (
              <label
                htmlFor={checkboxId}
                className="flex cursor-pointer items-center justify-between gap-3 rounded-xl border bg-muted/30 px-3.5 py-2.5 transition-colors hover:bg-muted/50"
              >
                <div className="flex min-w-0 items-center gap-2.5">
                  <span className="grid size-8 shrink-0 place-items-center rounded-lg bg-primary/10 text-primary">
                    <Users size={15} aria-hidden="true" />
                  </span>
                  <div className="min-w-0">
                    <span className="block text-sm font-semibold leading-tight text-foreground">
                      Include contributors list
                    </span>
                    <span className="mt-0.5 block truncate text-xs text-muted-foreground">
                      {loadingContributors
                        ? "Loading contributors…"
                        : contributors.length > 0
                          ? `Names, amounts & total (${contributors.length} ${contributors.length === 1 ? "contributor" : "contributors"})`
                          : "No contributions recorded yet"}
                    </span>
                  </div>
                </div>
                <Checkbox
                  id={checkboxId}
                  checked={includeContributors}
                  onCheckedChange={(checked) => setIncludeContributors(checked === true)}
                />
              </label>
            )}
            <GroupSharePreview artwork={artwork} caption={shareCaption} loading={waitingForContributors || coverLoading} />
            <a
              href={`https://wa.me/?text=${encodeURIComponent(shareCaption)}`}
              target="_blank"
              rel="noopener noreferrer"
              aria-disabled={waitingForContributors}
              onClick={(event) => {
                if (waitingForContributors) event.preventDefault();
              }}
              className="justify-self-center rounded-md text-sm font-medium text-primary hover:underline focus-visible:outline focus-visible:outline-2 aria-disabled:pointer-events-none aria-disabled:opacity-50"
            >
              {waitingForContributors ? "Preparing WhatsApp summary…" : "Send details as text on WhatsApp"}
            </a>
          </DialogContent>
        </Dialog>
      </div>}
    </div>
  );
}
