import { useState } from "react";
import {
  ArrowDownLeft,
  ArrowUpRight,
  Download,
  History,
  ReceiptText,
  RotateCcw,
  ShieldCheck,
  Shuffle,
} from "lucide-react";
import { format, isValid } from "date-fns";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import {
  CollectiPayReceipt,
  type CollectiPayReceiptData,
} from "@/components/receipt/CollectiPayReceipt";
import { PDFGenerator } from "@/utils/pdfGenerator";
import {
  formatAdasheFrequency,
  formatPayoutOrderMode,
  type AdasheAuditEvent,
  type AdasheCircle,
  type AdasheCycle,
  type AdasheCycleContribution,
  type AdasheGroupSummary,
} from "@/services/supabase/adasheService";
import { computeAdashePayoutFee } from "@/services/supabase/pricingService";
import { useAdasheLanguage } from "@/lib/adasheI18n";
import { cn } from "@/lib/utils";

interface AdasheHistoryTabProps {
  group: AdasheGroupSummary;
  circle: AdasheCircle;
  cycles: AdasheCycle[];
  currentCyclePayments: AdasheCycleContribution[];
  auditEvents: AdasheAuditEvent[];
}

function fmtDateTime(iso?: string | null) {
  if (!iso) return "";
  const d = new Date(iso);
  return isValid(d) ? format(d, "MMM d, yyyy · h:mm a") : "";
}

export function AdasheHistoryTab({
  group,
  circle,
  cycles,
  currentCyclePayments,
  auditEvents,
}: AdasheHistoryTabProps) {
  const { t } = useAdasheLanguage(group.id);
  const [activeReceipt, setActiveReceipt] = useState<CollectiPayReceiptData | null>(null);
  const payoutBreakdown = computeAdashePayoutFee(
    Number(circle.pot_amount || 0),
    Number(circle.fee_percent_snapshot ?? 0),
    Number(circle.fee_cap_snapshot ?? 0)
  );
  const formatFeeBreakdown = (b: ReturnType<typeof computeAdashePayoutFee>) =>
    b.fee > 0
      ? `₦${b.fee.toLocaleString("en-NG", { maximumFractionDigits: 2 })} (${b.feePercent}%${b.isCapped ? ", capped" : ""})`
      : "₦0.00 (0%)";

  const payoutFeeDisplay = formatFeeBreakdown(payoutBreakdown);

  const handleExportPdf = () => {
    PDFGenerator.generateAdasheScheduleReport({
      groupId: group.id,
      circleName: group.name,
      category: group.category,
      frequency: formatAdasheFrequency(circle.frequency),
      payoutOrderMode: formatPayoutOrderMode(circle.payout_order_mode),
      circleStatus: circle.circle_status,
      memberLimit: circle.member_limit,
      contributionAmount: Number(circle.contribution_amount),
      potAmount: Number(circle.pot_amount),
      gracePeriodHours: circle.grace_period_hours,
      drawSeed: circle.draw_seed,
      feePercent: Number(circle.fee_percent_snapshot ?? 0),
      feeCap: Number(circle.fee_cap_snapshot ?? 0),
      cycles: cycles.map((c) => ({
        cycleNumber: c.cycle_number,
        recipientName: c.recipient_name || "Circle Member",
        dueDate: c.due_date,
        expectedAmount: Number(c.expected_amount),
        collectedAmount: Number(c.collected_amount),
        paidCount: c.paid_count,
        memberLimit: circle.member_limit,
        status: c.status,
        paidOutAt: c.paid_out_at,
      })),
    });
  };

  const openPaymentReceipt = (payment: AdasheCycleContribution) => {
    const cycle = cycles.find((c) => c.id === payment.cycle_id);
    setActiveReceipt({
      kind: payment.status === "refunded" ? "refund" : "contribution",
      title:
        payment.status === "refunded"
          ? "Adashe Round Refund"
          : "Adashe Round Payment",
      amount: Number(payment.amount),
      fee: 0,
      status: payment.status === "refunded" ? "completed" : "completed",
      date: payment.status === "refunded" ? payment.refunded_at || payment.paid_at : payment.paid_at,
      reference: payment.reference_id || payment.transaction_id,
      transactionId: payment.transaction_id,
      groupName: group.name,
      paymentMethod: "wallet",
      sender: {
        label: "Paid By",
        name: payment.payer_name || "Circle Member",
      },
      recipient: {
        label: "Round Recipient",
        name: cycle?.recipient_name || group.name,
        subtitle: cycle ? `Round ${cycle.cycle_number} of ${circle.member_limit}` : undefined,
      },
      extraRows: [
        { label: "Circle", value: group.name },
        ...(cycle
          ? [
              {
                label: "Round",
                value: `Round ${cycle.cycle_number} of ${circle.member_limit}`,
              },
            ]
          : []),
        {
          label: "Contribution Fee",
          value: "₦0.00 (Free)",
          highlight: true,
        },
        {
          label: "Round Payout Fee",
          value: payoutFeeDisplay,
        },
      ],
    });
  };

  const openPayoutReceipt = (cycle: AdasheCycle) => {
    const cycleFee = computeAdashePayoutFee(
      Number(cycle.expected_amount || circle.pot_amount || 0),
      Number(circle.fee_percent_snapshot ?? 0),
      Number(circle.fee_cap_snapshot ?? 0)
    );
    setActiveReceipt({
      kind: "deposit",
      title: "Adashe Pot Payout",
      amount: cycleFee.net,
      fee: 0,
      status: "completed",
      date: cycle.paid_out_at || cycle.due_date,
      reference: cycle.payout_reference_id || cycle.payout_transaction_id || `ADASHE-R${cycle.cycle_number}`,
      transactionId: cycle.payout_transaction_id || undefined,
      groupName: group.name,
      paymentMethod: "wallet",
      recipient: {
        label: "Credited Wallet",
        name: cycle.recipient_name || "Circle Member",
        subtitle: "CollectiPay Wallet",
      },
      extraRows: [
        { label: "Circle", value: group.name },
        { label: "Round", value: `Round ${cycle.cycle_number} of ${circle.member_limit}` },
        { label: "Members Paid", value: `${cycle.paid_count} / ${circle.member_limit}` },
        { label: "Gross Pot", value: `₦${cycleFee.gross.toLocaleString("en-NG", { maximumFractionDigits: 2 })}` },
        {
          label: "Payout Fee",
          value: formatFeeBreakdown(cycleFee),
          highlight: cycleFee.fee === 0,
        },
        {
          label: "Net Credited",
          value: `₦${cycleFee.net.toLocaleString("en-NG", { maximumFractionDigits: 2 })}`,
          highlight: true,
        },
      ],
    });
  };

  const openAuditReceiptIfMonetary = (event: AdasheAuditEvent) => {
    const meta = event.metadata || {};
    const isPayout = event.event_type === "cycle_paid_out";
    const isRefund = event.event_type.includes("refund");
    const isPayment = event.event_type === "cycle_contribution_paid";
    if (!isPayout && !isRefund && !isPayment) return;

    const amount = isPayout
      ? Number(
          meta.net_amount ||
            meta.net_payout ||
            meta.amount ||
            meta.gross_amount ||
            meta.pot_amount ||
            0
        )
      : Number(
          meta.amount ||
            meta.total_refunded ||
            meta.net_amount ||
            meta.gross_amount ||
            meta.net_payout ||
            meta.pot_amount ||
            0
        );
    if (!amount || amount <= 0) return;

    const rawPayoutFee = Number(meta.fee ?? meta.platform_fee ?? 0);
    const rawGrossPot = Number(meta.gross_amount ?? meta.pot_amount ?? (rawPayoutFee > 0 ? amount + rawPayoutFee : 0));
    const computedAuditFee = isPayout
      ? computeAdashePayoutFee(
          rawGrossPot > 0 ? rawGrossPot : amount,
          Number(circle.fee_percent_snapshot ?? 0),
          Number(circle.fee_cap_snapshot ?? 0)
        )
      : null;

    setActiveReceipt({
      kind: isRefund ? "refund" : isPayout ? "deposit" : "contribution",
      title: isRefund
        ? "Adashe Round Refund"
        : isPayout
          ? "Adashe Pot Payout"
          : "Adashe Round Payment",
      amount,
      fee: 0,
      status: "completed",
      date: event.created_at,
      reference: meta.reference_id || meta.transaction_id || event.id.slice(0, 12).toUpperCase(),
      transactionId: meta.transaction_id || undefined,
      groupName: group.name,
      paymentMethod: "wallet",
      narration: event.summary,
      extraRows: [
        { label: "Circle", value: group.name },
        ...(meta.cycle_number
          ? [{ label: "Round", value: `Round ${meta.cycle_number} of ${circle.member_limit}` }]
          : []),
        ...(isPayout && rawGrossPot > 0
          ? [
              {
                label: "Gross Pot",
                value: `₦${rawGrossPot.toLocaleString("en-NG", { maximumFractionDigits: 2 })}`,
              },
              {
                label: "Payout Fee",
                value:
                  rawPayoutFee > 0
                    ? `₦${rawPayoutFee.toLocaleString("en-NG", { maximumFractionDigits: 2 })}${
                        computedAuditFee && computedAuditFee.feePercent > 0
                          ? ` (${computedAuditFee.feePercent}%${computedAuditFee.isCapped ? ", capped" : ""})`
                          : ""
                      }`
                    : "₦0.00 (0%)",
                highlight: rawPayoutFee === 0,
              },
              {
                label: "Net Credited",
                value: `₦${amount.toLocaleString("en-NG", { maximumFractionDigits: 2 })}`,
                highlight: true,
              },
            ]
          : []),
      ],
    });
  };

  const paidOutCycles = cycles.filter((c) => c.status === "paid_out");

  const getEventIcon = (type: string) => {
    if (type === "cycle_paid_out") {
      return { icon: ArrowDownLeft, tone: "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300" };
    }
    if (type === "cycle_contribution_paid") {
      return { icon: ArrowUpRight, tone: "bg-primary/12 text-primary" };
    }
    if (type.includes("refund")) {
      return { icon: RotateCcw, tone: "bg-amber-500/15 text-amber-700 dark:text-amber-300" };
    }
    if (type.includes("schedule") || type.includes("swap")) {
      return { icon: Shuffle, tone: "bg-accent text-primary" };
    }
    return { icon: ShieldCheck, tone: "bg-muted text-muted-foreground" };
  };

  return (
    <div className="space-y-5">
      {/* Export Schedule PDF Banner */}
      <Card className="cp-card-native flex flex-wrap items-center justify-between gap-3 p-4 sm:p-5">
        <div className="min-w-0">
          <h2 className="text-sm font-bold text-foreground">{t.permanentRecordTitle}</h2>
          <p className="mt-0.5 text-xs text-muted-foreground">
            {t.permanentRecordSubtitle}
          </p>
        </div>
        <Button
          type="button"
          variant="outline"
          onClick={handleExportPdf}
          className="h-10 shrink-0 gap-2 rounded-xl font-bold"
        >
          <Download className="h-4 w-4" />
          {t.exportSchedulePdf}
        </Button>
      </Card>

      {/* Completed Payout Receipts */}
      {paidOutCycles.length > 0 && (
        <Card className="cp-card-native overflow-hidden">
          <div className="border-b bg-muted/25 px-5 py-3.5">
            <h3 className="text-sm font-bold text-foreground">
              {t.completedPayoutsHeading(paidOutCycles.length)}
            </h3>
          </div>
          <ul className="divide-y divide-border">
            {paidOutCycles.map((cycle) => (
              <li key={cycle.id}>
                <button
                  type="button"
                  onClick={() => openPayoutReceipt(cycle)}
                  className="flex w-full items-center justify-between gap-3 px-4 py-3.5 text-left transition-colors hover:bg-muted/40 sm:px-5"
                >
                  <div className="flex min-w-0 items-center gap-3">
                    <span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-emerald-500/15 text-emerald-700 dark:text-emerald-300">
                      <ArrowDownLeft className="h-5 w-5" />
                    </span>
                    <div className="min-w-0">
                      <p className="truncate text-sm font-bold text-foreground">
                        Round #{cycle.cycle_number} paid to {cycle.recipient_name || "Member"}
                      </p>
                      <p className="text-xs text-muted-foreground">
                        {fmtDateTime(cycle.paid_out_at || cycle.due_date)} · Tap for receipt
                      </p>
                    </div>
                  </div>
                  <div className="text-right shrink-0">
                    <span className="block text-sm font-extrabold text-emerald-700 dark:text-emerald-300 tabular-nums">
                      ₦{computeAdashePayoutFee(Number(cycle.expected_amount), Number(circle.fee_percent_snapshot ?? 0), Number(circle.fee_cap_snapshot ?? 0)).net.toLocaleString("en-NG", { maximumFractionDigits: 2 })}
                    </span>
                    <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-primary">
                      <ReceiptText className="h-3 w-3" />
                      Receipt
                    </span>
                  </div>
                </button>
              </li>
            ))}
          </ul>
        </Card>
      )}

      {/* Current Round Payment Receipts */}
      {currentCyclePayments.length > 0 && (
        <Card className="cp-card-native overflow-hidden">
          <div className="border-b bg-muted/25 px-5 py-3.5">
            <h3 className="text-sm font-bold text-foreground">
              {t.currentRoundReceiptsHeading(currentCyclePayments.length)}
            </h3>
          </div>
          <ul className="divide-y divide-border">
            {currentCyclePayments.map((payment) => (
              <li key={payment.id}>
                <button
                  type="button"
                  onClick={() => openPaymentReceipt(payment)}
                  className="flex w-full items-center justify-between gap-3 px-4 py-3.5 text-left transition-colors hover:bg-muted/40 sm:px-5"
                >
                  <div className="flex min-w-0 items-center gap-3">
                    <span className="grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-primary/12 text-primary">
                      <ArrowUpRight className="h-4 w-4" />
                    </span>
                    <div className="min-w-0">
                      <p className="truncate text-sm font-semibold text-foreground">
                        {payment.payer_name || "Circle Member"}
                      </p>
                      <p className="text-xs text-muted-foreground">
                        {fmtDateTime(payment.paid_at)} · Tap for receipt
                      </p>
                    </div>
                  </div>
                  <div className="text-right shrink-0">
                    <span className="block text-sm font-bold text-foreground tabular-nums">
                      ₦{Number(payment.amount).toLocaleString("en-NG")}
                    </span>
                    <span className="text-[11px] font-semibold text-primary">View receipt</span>
                  </div>
                </button>
              </li>
            ))}
          </ul>
        </Card>
      )}

      {/* Immutable Activity Timeline */}
      <Card className="cp-card-native overflow-hidden">
        <div className="border-b bg-muted/25 px-5 py-3.5">
          <h3 className="flex items-center gap-2 text-sm font-bold text-foreground">
            <History className="h-4 w-4 text-primary" />
            Immutable Circle Log ({auditEvents.length})
          </h3>
        </div>

        {auditEvents.length === 0 ? (
          <div className="p-8 text-center text-sm text-muted-foreground">
            Activity will appear here as members join, draw turns, pay rounds, and collect payouts.
          </div>
        ) : (
          <ul className="divide-y divide-border">
            {auditEvents.map((event) => {
              const { icon: Icon, tone } = getEventIcon(event.event_type);
              const metaAmount = Number(
                event.metadata?.amount ||
                  event.metadata?.net_amount ||
                  event.metadata?.total_refunded ||
                  event.metadata?.gross_amount ||
                  event.metadata?.net_payout ||
                  event.metadata?.pot_amount ||
                  0
              );
              const isMonetary =
                metaAmount > 0 &&
                (event.event_type === "cycle_paid_out" ||
                  event.event_type === "cycle_contribution_paid" ||
                  event.event_type.includes("refund"));

              return (
                <li key={event.id}>
                  <div
                    role={isMonetary ? "button" : undefined}
                    tabIndex={isMonetary ? 0 : undefined}
                    onClick={() => isMonetary && openAuditReceiptIfMonetary(event)}
                    onKeyDown={(e) => {
                      if (isMonetary && (e.key === "Enter" || e.key === " ")) {
                        e.preventDefault();
                        openAuditReceiptIfMonetary(event);
                      }
                    }}
                    className={cn(
                      "flex items-start justify-between gap-3 px-4 py-3.5 sm:px-5",
                      isMonetary && "cursor-pointer transition-colors hover:bg-muted/40"
                    )}
                  >
                    <div className="flex min-w-0 items-start gap-3">
                      <span className={cn("mt-0.5 grid h-9 w-9 shrink-0 place-items-center rounded-xl", tone)}>
                        <Icon className="h-4 w-4" />
                      </span>
                      <div className="min-w-0">
                        <p className="text-sm font-semibold leading-snug text-foreground">
                          {event.summary}
                        </p>
                        <p className="mt-0.5 text-xs text-muted-foreground">
                          {event.actor_name ? `${event.actor_name} · ` : ""}
                          {fmtDateTime(event.created_at)}
                        </p>
                      </div>
                    </div>
                    {isMonetary && (
                      <div className="shrink-0 text-right">
                        <span className="block text-xs font-extrabold text-foreground tabular-nums">
                          ₦{metaAmount.toLocaleString("en-NG")}
                        </span>
                        <span className="text-[10.5px] font-semibold text-primary">Receipt</span>
                      </div>
                    )}
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </Card>

      {/* Flagship CollectiPay Receipt Modal */}
      <Dialog open={Boolean(activeReceipt)} onOpenChange={(open) => !open && setActiveReceipt(null)}>
        <DialogContent className="max-h-[92dvh] w-[calc(100%-1.5rem)] max-w-md overflow-y-auto rounded-3xl p-4 sm:p-5">
          <DialogTitle className="sr-only">Adashe Transaction Receipt</DialogTitle>
          {activeReceipt && (
            <CollectiPayReceipt
              data={activeReceipt}
              showActions={true}
              onDone={() => setActiveReceipt(null)}
              doneLabel="Close"
            />
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}
