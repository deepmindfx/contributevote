import { useEffect, useRef, useState } from "react";
import { AlertTriangle, RotateCcw, ShieldCheck } from "lucide-react";
import { toast } from "sonner";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { TransactionPinDialog } from "@/components/security/TransactionPinDialog";
import { AdasheService, type AdasheCycle } from "@/services/supabase/adasheService";
import { triggerHaptic } from "@/lib/haptics";

interface AdasheRefundDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  groupId: string;
  circleName: string;
  currentCycle: AdasheCycle | null;
  completedRoundsCount: number;
  onSuccess: () => Promise<void>;
}

export function AdasheRefundDialog({
  open,
  onOpenChange,
  groupId,
  circleName,
  currentCycle,
  completedRoundsCount,
  onSuccess,
}: AdasheRefundDialogProps) {
  const [reason, setReason] = useState("");
  const [pinOpen, setPinOpen] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const submittingRef = useRef(false);

  const collected = Number(currentCycle?.collected_amount || 0);
  const roundNum = currentCycle?.cycle_number || 1;

  useEffect(() => {
    if (!open) {
      setPinOpen(false);
      setReason("");
    }
  }, [open]);

  const closeDialog = () => {
    setPinOpen(false);
    setReason("");
    onOpenChange(false);
  };

  const handleContinue = () => {
    if (reason.trim().length < 5) {
      triggerHaptic("error");
      toast.error("Please add a short reason so members understand why you’re proposing this.");
      return;
    }
    triggerHaptic("confirm");
    setPinOpen(true);
  };

  const handlePinVerified = async (pin: string) => {
    if (submittingRef.current) return;
    submittingRef.current = true;
    setSubmitting(true);
    try {
      const res = await AdasheService.createAdasheProposal(
        groupId,
        "cancel_and_refund_cycle",
        {},
        reason.trim(),
        pin
      );
      if (!res.success) {
        throw new Error(res.error || "Couldn’t create cancellation & refund vote.");
      }
      setPinOpen(false);
      onOpenChange(false);
      setReason("");
      toast.success("Cancel & Refund vote opened! All eligible members have been notified.");
      await onSuccess();
    } finally {
      submittingRef.current = false;
      setSubmitting(false);
    }
  };

  return (
    <>
      <Dialog
        open={open && !pinOpen}
        onOpenChange={(next) => {
          if (!next && !pinOpen) {
            closeDialog();
          }
        }}
      >
        <DialogContent className="w-[calc(100%-2rem)] max-w-md rounded-2xl">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2 text-destructive">
              <RotateCcw className="h-5 w-5" />
              Cancel &amp; Refund Round {roundNum}
            </DialogTitle>
            <DialogDescription>
              Start a member vote to stop <strong>{circleName}</strong> and refund the current open round.
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-4 py-1">
            {/* Crystal-clear money safety explanation */}
            <div className="space-y-2.5 rounded-2xl border border-amber-500/30 bg-amber-500/[0.08] p-4 text-xs leading-relaxed">
              <p className="flex items-center gap-1.5 font-bold text-amber-900 dark:text-amber-200">
                <AlertTriangle className="h-4 w-4 shrink-0" />
                How this refund works (100% fair):
              </p>
              <ul className="space-y-1.5 text-muted-foreground">
                <li>
                  • <strong className="text-foreground">Current open Round {roundNum}:</strong>{" "}
                  {collected > 0 ? (
                    <>
                      The <strong className="text-foreground tabular-nums">₦{collected.toLocaleString("en-NG")}</strong> collected so far is refunded <strong className="text-foreground">100% straight back</strong> to each person who paid this round.
                    </>
                  ) : (
                    "No money has been paid into this round yet, so the circle simply closes cleanly."
                  )}
                </li>
                <li>
                  • <strong className="text-foreground">Completed past rounds ({completedRoundsCount}):</strong>{" "}
                  Past payouts are <strong className="text-foreground">never touched</strong> — members who already collected keep their payouts.
                </li>
                <li>
                  • <strong className="text-foreground">Requires group approval:</strong>{" "}
                  Nothing happens until members vote Yes.
                </li>
              </ul>
            </div>

            <div className="space-y-2">
              <Label htmlFor="adashe-cancel-reason" className="text-sm font-semibold">
                Why do you want to cancel and refund?
              </Label>
              <Textarea
                id="adashe-cancel-reason"
                rows={3}
                maxLength={300}
                placeholder="e.g. Several members agreed to pause this circle after Round 2..."
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                className="rounded-xl text-sm"
              />
            </div>

            <div className="flex items-center gap-2 rounded-xl bg-muted/40 px-3 py-2 text-xs text-muted-foreground">
              <ShieldCheck className="h-4 w-4 shrink-0 text-primary" />
              Protected by your 4-digit Transaction PIN &amp; member vote.
            </div>
          </div>

          <DialogFooter className="gap-2 sm:gap-2">
            <Button
              type="button"
              variant="outline"
              onClick={closeDialog}
              className="h-11 rounded-xl"
            >
              Keep Circle
            </Button>
            <Button
              type="button"
              variant="destructive"
              onClick={handleContinue}
              disabled={reason.trim().length < 5}
              className="cp-tactile-press h-11 rounded-xl font-bold"
            >
              Continue with PIN
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <TransactionPinDialog
        open={pinOpen}
        onOpenChange={setPinOpen}
        title="Confirm Cancel & Refund Vote"
        description={`Enter your 4-digit Transaction PIN to start a Cancel & Refund vote for Round ${roundNum}.`}
        confirmLabel="Start Vote"
        pending={submitting}
        verifyInAction={true}
        onVerified={handlePinVerified}
      />
    </>
  );
}
