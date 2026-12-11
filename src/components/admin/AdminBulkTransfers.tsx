import { useState } from "react";
import type { FormEvent } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Sparkles } from "lucide-react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { BulkTransferDetails, bulkMoney, bulkStatus } from "@/components/wallet/BulkTransferDetails";
import { getBulkTransferBatch, getBulkTransferHistory, getBulkTransferSettings, runBulkTransfer, saveBulkTransferSettings } from "@/services/supabase/bulkTransferService";
import type { BulkTransferSettings } from "@/services/supabase/bulkTransferService";
import { FLW_NIP_EX_VAT_COSTS, RECOMMENDED_BULK_MARKUP_PRESET, naira } from "@/services/supabase/pricingService";
import { useSupabaseUser } from "@/contexts/SupabaseUserContext";
import { cn } from "@/lib/utils";

type BulkNumericKey =
  | "max_recipients"
  | "max_batch_amount"
  | "daily_amount_limit"
  | "small_fee"
  | "medium_fee"
  | "large_fee"
  | "vat_percent";

const fields: readonly (readonly [BulkNumericKey, string, string, number, number])[] = [
  ["max_recipients", "Recipients per batch", "1", 2, 50],
  ["max_batch_amount", "Maximum batch amount (₦)", "0.01", 200, 25000000],
  ["daily_amount_limit", "Daily limit per sender (₦)", "0.01", 200, 50000000],
  ["small_fee", "Fee through ₦5,000 (₦)", "0.01", 0, 5000],
  ["medium_fee", "Fee from ₦5,000.01 through ₦50,000 (₦)", "0.01", 0, 5000],
  ["large_fee", "Fee above ₦50,000 (₦)", "0.01", 0, 5000],
  ["vat_percent", "VAT on transfer fees (%)", "0.01", 0, 100],
];

const TIER_NIP_EX_VAT_MAP: Partial<Record<BulkNumericKey, number>> = {
  small_fee: FLW_NIP_EX_VAT_COSTS.small,
  medium_fee: FLW_NIP_EX_VAT_COSTS.medium,
  large_fee: FLW_NIP_EX_VAT_COSTS.large,
};

function BulkPricing({ settings, onSaved }: { settings: BulkTransferSettings; onSaved: () => Promise<unknown> }) {
  const queryClient = useQueryClient();
  const [enabled, setEnabled] = useState(settings.enabled);
  const [values, setValues] = useState<Record<BulkNumericKey, string>>({
    max_recipients: String(settings.max_recipients),
    max_batch_amount: String(settings.max_batch_amount),
    daily_amount_limit: String(settings.daily_amount_limit),
    small_fee: String(settings.small_fee),
    medium_fee: String(settings.medium_fee),
    large_fee: String(settings.large_fee),
    vat_percent: String(settings.vat_percent),
  });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [presetLoaded, setPresetLoaded] = useState(false);

  const vatRate = Math.max(0, Number(values.vat_percent) || 0) / 100;

  const loadSmePreset = () => {
    setValues((prev) => ({
      ...prev,
      small_fee: String(RECOMMENDED_BULK_MARKUP_PRESET.small_fee),
      medium_fee: String(RECOMMENDED_BULK_MARKUP_PRESET.medium_fee),
      large_fee: String(RECOMMENDED_BULK_MARKUP_PRESET.large_fee),
      vat_percent: String(RECOMMENDED_BULK_MARKUP_PRESET.vat_percent),
    }));
    setPresetLoaded(true);
    setError("");
    toast.info("Loaded SME Markup Preset (₦25 / ₦45 / ₦75 + 7.5% VAT). Review and click Save to apply.");
  };

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (busy) return;
    const next: BulkTransferSettings = { ...settings, enabled };
    for (const [name] of fields) next[name] = Number(values[name]);
    if (next.daily_amount_limit < next.max_batch_amount) {
      setError("The daily limit must be at least the maximum batch amount.");
      return;
    }
    setBusy(true);
    setError("");
    try {
      await saveBulkTransferSettings(next);
      setPresetLoaded(false);
      await Promise.allSettled([
        onSaved(),
        queryClient.invalidateQueries({ queryKey: ["admin-revenue-profit-analytics"] }),
      ]);
      toast.success("Bulk transfer settings saved");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Couldn’t save bulk transfer settings.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card className="space-y-4 rounded-2xl p-4 sm:p-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-lg font-semibold">Bulk pricing and limits</h2>
          <p className="text-sm text-muted-foreground">
            Fees apply per recipient (ex-VAT). VAT is remitted separately. Live net profit compares each ex-VAT fee against Flutterwave’s ex-VAT NIP cost (₦10 / ₦25 / ₦50).
          </p>
        </div>
        <Button type="button" variant="outline" size="sm" onClick={loadSmePreset} disabled={busy} className="gap-1.5">
          <Sparkles className="size-3.5 text-primary" aria-hidden="true" />
          Load SME Markup Preset (₦25 / ₦45 / ₦75)
        </Button>
      </div>
      {presetLoaded && (
        <div className="rounded-xl border border-primary/30 bg-primary/5 px-3 py-2 text-xs text-foreground">
          SME Markup Preset loaded (+₦15.00 / +₦20.00 / +₦25.00 ex-VAT net profit per recipient). Click{" "}
          <strong>Save bulk transfer settings</strong> below to apply live.
        </div>
      )}
      <form onSubmit={submit} className="space-y-4">
        <div className="flex items-center justify-between gap-3 rounded-xl border p-3">
          <Label htmlFor="bulk-enabled">Accept new bulk transfers</Label>
          <Switch id="bulk-enabled" checked={enabled} onCheckedChange={setEnabled} disabled={busy} />
        </div>
        <div className="grid gap-3 sm:grid-cols-2">
          {fields.map(([name, label, step, min, max]) => {
            const nipExVatCost = TIER_NIP_EX_VAT_MAP[name];
            const baseFee = Number(values[name]);
            const validFee = Number.isFinite(baseFee) && baseFee >= 0;
            const totalCharged = validFee ? Math.round(baseFee * (1 + vatRate) * 100) / 100 : 0;
            const netProfit = nipExVatCost !== undefined && validFee ? Math.round((baseFee - nipExVatCost) * 100) / 100 : null;
            return (
              <div key={name} className="space-y-1.5">
                <div className="flex flex-wrap items-center justify-between gap-1.5">
                  <Label htmlFor={`bulk-${name}`}>{label}</Label>
                  {netProfit !== null && (
                    <Badge
                      variant="outline"
                      className={cn(
                        "text-[11px] font-medium tabular-nums",
                        netProfit > 2
                          ? "border-emerald-500/35 bg-emerald-500/12 text-emerald-700 dark:text-emerald-300"
                          : netProfit >= 0
                            ? "border-amber-500/35 bg-amber-500/12 text-amber-800 dark:text-amber-300"
                            : "border-red-500/35 bg-red-500/12 text-red-700 dark:text-red-300"
                      )}
                    >
                      {netProfit >= 0 ? `+${naira.format(netProfit)}` : naira.format(netProfit)} / recipient
                    </Badge>
                  )}
                </div>
                <Input
                  id={`bulk-${name}`}
                  name={name}
                  type="number"
                  required
                  value={values[name]}
                  onChange={(event) => {
                    const nextVal = event.target.value;
                    setValues((prev) => ({ ...prev, [name]: nextVal }));
                    setPresetLoaded(false);
                  }}
                  min={min}
                  max={max}
                  step={step}
                  disabled={busy}
                />
                {nipExVatCost !== undefined && validFee && (
                  <p className="text-[11px] text-muted-foreground tabular-nums">
                    Sender pays {naira.format(totalCharged)} incl. VAT · Fee {naira.format(baseFee)} − {naira.format(nipExVatCost)} ex-VAT NIP
                  </p>
                )}
              </div>
            );
          })}
        </div>
        {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
        <Button type="submit" disabled={busy}>{busy ? "Saving…" : "Save bulk transfer settings"}</Button>
      </form>
    </Card>
  );
}

export function AdminBulkTransfers() {
  const { user } = useSupabaseUser();
  const [selected, setSelected] = useState<string>();
  const [before, setBefore] = useState<string>();
  const [checking, setChecking] = useState(false);
  const key = ["workspace", user?.id, "admin-bulk"] as const;
  const settings = useQuery({ queryKey: [...key, "settings"], queryFn: getBulkTransferSettings });
  const history = useQuery({ queryKey: [...key, "history", before], queryFn: () => getBulkTransferHistory(true, before) });
  const details = useQuery({ queryKey: [...key, "detail", selected], queryFn: () => getBulkTransferBatch(selected!, true), enabled: Boolean(selected) });
  const batch = details.data;

  const refreshProvider = async () => {
    if (!selected || checking) return;
    setChecking(true);
    try {
      await runBulkTransfer({ action: "reconcile", batch_id: selected });
      await Promise.allSettled([details.refetch(), history.refetch()]);
    } catch (err) { toast.error(err instanceof Error ? err.message : "Couldn’t refresh the batch."); }
    finally { setChecking(false); }
  };

  const page = history.data ?? [];
  return (
    <div className="space-y-4">
      {settings.data ? <BulkPricing key={JSON.stringify(settings.data)} settings={settings.data} onSaved={settings.refetch} />
        : settings.isError ? <Button type="button" variant="outline" onClick={() => void settings.refetch()}>Reload pricing and limits</Button>
        : <p role="status">Loading bulk transfer settings…</p>}
      <Card className="space-y-3 rounded-2xl p-4 sm:p-5">
        <div className="flex flex-wrap items-center justify-between gap-3"><h2 className="text-lg font-semibold">Bulk transfer batches</h2><Button type="button" variant="outline" size="sm" onClick={() => void history.refetch()}>Refresh list</Button></div>
        {history.isPending && <p role="status">Loading batches…</p>}
        {history.isError && <p role="alert" className="text-sm text-destructive">Couldn’t load the batch list.</p>}
        {history.isSuccess && !page.length && <p className="text-sm text-muted-foreground">No authorized batches on this page.</p>}
        <ul className="divide-y">{page.map((row) => (
          <li key={row.id}><button type="button" aria-pressed={selected === row.id} onClick={() => setSelected(row.id)} disabled={checking}
            className="flex w-full flex-wrap items-center justify-between gap-2 rounded-lg p-3 text-left hover:bg-muted focus-visible:ring-2 focus-visible:ring-primary">
            <span className="min-w-0 break-words text-sm font-semibold">{row.title}<span className="block text-xs font-normal text-muted-foreground">{row.owner_name || row.user_id} · {row.recipient_count} recipients · {bulkStatus(row.status)}</span></span>
            <span className="text-sm font-semibold tabular-nums">{bulkMoney(row.total)}</span>
          </button></li>
        ))}</ul>
        <div className="flex flex-wrap gap-2">
          {before && <Button type="button" variant="outline" size="sm" onClick={() => setBefore(undefined)}>Newest batches</Button>}
          {page.length === 25 && <Button type="button" variant="outline" size="sm" onClick={() => setBefore(page[24].authorized_at ?? undefined)}>Older batches</Button>}
        </div>
      </Card>
      {selected && details.isPending && <p role="status">Loading batch details…</p>}
      {selected && details.isError && <Button type="button" variant="outline" onClick={() => void details.refetch()}>Reload batch details</Button>}
      {batch && <>
        <BulkTransferDetails batch={batch} showReferences />
        <Card className="space-y-3 rounded-2xl p-4 text-sm">
          <p>Batch ID <span className="break-all font-mono">{batch.id}</span></p>
          <p>Flutterwave batch <span className="font-mono">{batch.provider_batch_id ?? "Awaiting reference"}</span></p>
          <p className="tabular-nums">Settled {bulkMoney(batch.settled_principal)} · Fees {bulkMoney(batch.settled_fee)} · VAT {bulkMoney(batch.settled_vat)}</p>
          {!!batch.pending && <Button type="button" variant="outline" onClick={() => void refreshProvider()} disabled={checking}>{checking ? "Checking…" : "Check provider status"}</Button>}
        </Card>
      </>}
    </div>
  );
}
