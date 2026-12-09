import React, { useCallback, useEffect, useState } from "react";
import {
  AlertTriangle,
  CheckCircle2,
  ExternalLink,
  Eye,
  EyeOff,
  Image as ImageIcon,
  KeyRound,
  Loader2,
  Lock,
  Sparkles,
  Trash2,
} from "lucide-react";
import { format, isValid } from "date-fns";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import {
  AdminComplianceService,
  type AiAssistantSettings,
} from "@/services/supabase/adminComplianceService";
import { cn } from "@/lib/utils";

const MODEL_PRESETS = [
  {
    id: "gemini-2.5-flash-lite",
    label: "gemini-2.5-flash-lite (Recommended · Fastest, free tier)",
  },
  {
    id: "gemini-2.5-flash",
    label: "gemini-2.5-flash (Richer writing · Free tier)",
  },
  {
    id: "gemini-2.0-flash-lite",
    label: "gemini-2.0-flash-lite (Legacy compact fallback)",
  },
] as const;

export const AdminAiSettings: React.FC<{ onSettingsSaved?: () => void }> = ({
  onSettingsSaved,
}) => {
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);

  const [savedMeta, setSavedMeta] = useState<AiAssistantSettings | null>(null);
  const [enabled, setEnabled] = useState(true);
  const [allowCoverPhoto, setAllowCoverPhoto] = useState(true);
  const [apiKey, setApiKey] = useState("");
  const [showKey, setShowKey] = useState(false);
  const [model, setModel] = useState("gemini-2.5-flash-lite");
  const [hourlyLimit, setHourlyLimit] = useState("20");

  const [testResult, setTestResult] = useState<{
    success: boolean;
    message: string;
    meta?: string;
  } | null>(null);

  const loadSettings = useCallback(async () => {
    setLoading(true);
    try {
      const res = await AdminComplianceService.getAiSettings();
      if (res?.success && res.data) {
        setSavedMeta(res.data);
        setEnabled(res.data.enabled !== false);
        setAllowCoverPhoto(res.data.allow_cover_photo_analysis !== false);
        setModel(res.data.gemini_model || "gemini-2.5-flash-lite");
        setHourlyLimit(String(res.data.hourly_limit_per_user || 20));
        setApiKey("");
      } else if (res?.error) {
        toast.error(res.error);
      }
    } catch (err: any) {
      toast.error(err?.message || "Could not load AI settings.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadSettings();
  }, [loadSettings]);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (saving) return;
    const parsedLimit = Math.round(Number(hourlyLimit));
    if (!Number.isFinite(parsedLimit) || parsedLimit < 1 || parsedLimit > 100) {
      toast.error("Hourly limit per user must be between 1 and 100.");
      return;
    }

    setSaving(true);
    setTestResult(null);
    try {
      const res = await AdminComplianceService.saveAiSettings({
        enabled,
        apiKey: apiKey.trim() || undefined,
        model: model.trim() || "gemini-2.5-flash-lite",
        hourlyLimit: parsedLimit,
        allowCoverPhoto,
      });
      if (!res?.success || !res.data) {
        toast.error(res?.error || "Could not save AI settings.");
        return;
      }
      setSavedMeta(res.data);
      setApiKey("");
      toast.success("AI Group Assistant settings saved!");
      onSettingsSaved?.();
    } catch (err: any) {
      toast.error(err?.message || "Could not save AI settings.");
    } finally {
      setSaving(false);
    }
  };

  const handleClearKey = async () => {
    if (saving) return;
    setSaving(true);
    setTestResult(null);
    try {
      const res = await AdminComplianceService.saveAiSettings({
        clearApiKey: true,
      });
      if (!res?.success || !res.data) {
        toast.error(res?.error || "Could not clear API key.");
        return;
      }
      setSavedMeta(res.data);
      setApiKey("");
      toast.success("Saved Gemini API key removed (assistant will fall back to templates unless env key is set).");
      onSettingsSaved?.();
    } catch (err: any) {
      toast.error(err?.message || "Could not clear API key.");
    } finally {
      setSaving(false);
    }
  };

  const handleTest = async () => {
    if (testing) return;
    setTesting(true);
    setTestResult(null);
    try {
      const res = await AdminComplianceService.testAiConnection();
      if (res.success) {
        setTestResult({
          success: true,
          message: `Connected to Google AI Studio (${res.model || model}) in ${res.latencyMs}ms`,
          meta: `Key source: ${res.source === "database" ? "Admin Settings (database)" : "Supabase Edge Function secret"}`,
        });
        toast.success("Gemini AI connection verified!");
      } else {
        setTestResult({
          success: false,
          message: res.error || "Gemini rejected the configured API key.",
          meta: `Checked in ${res.latencyMs}ms`,
        });
        toast.error(res.error || "Gemini connection test failed");
      }
    } finally {
      setTesting(false);
    }
  };

  if (loading) {
    return (
      <section className="cp-card-native p-5">
        <p className="flex items-center gap-2 text-sm text-muted-foreground">
          <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
          Loading AI Assistant settings…
        </p>
      </section>
    );
  }

  const updatedLabel =
    savedMeta?.updated_at && isValid(new Date(savedMeta.updated_at))
      ? format(new Date(savedMeta.updated_at), "MMM d, yyyy · h:mm a")
      : null;

  return (
    <section
      id="admin-ai-settings"
      className="cp-card-native space-y-5 p-4 sm:p-6"
      aria-labelledby="admin-ai-settings-title"
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="space-y-1">
          <h3 id="admin-ai-settings-title" className="flex items-center gap-2 text-base font-bold">
            <span className="grid h-8 w-8 place-items-center rounded-xl bg-primary/12 text-primary">
              <Sparkles className="h-4 w-4" aria-hidden="true" />
            </span>
            AI Group Writing Assistant (Google AI Studio)
          </h3>
          <p className="text-xs leading-relaxed text-muted-foreground sm:text-sm">
            Configure your free Google AI Studio (Gemini) API key to power AI group title and description
            generation — including reading uploaded group cover photos. Stored server-side only and never
            exposed to browsers.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Badge
            variant="outline"
            className={cn(
              "text-xs font-semibold",
              !enabled
                ? "border-border bg-muted text-muted-foreground"
                : savedMeta?.has_api_key
                  ? "border-emerald-500/35 bg-emerald-500/12 text-emerald-700 dark:text-emerald-300"
                  : "border-amber-500/35 bg-amber-500/12 text-amber-800 dark:text-amber-300"
            )}
          >
            {!enabled
              ? "Paused"
              : savedMeta?.has_api_key
                ? "Gemini API Key Saved"
                : "Template Fallback (No DB Key)"}
          </Badge>
          <a
            href="https://aistudio.google.com/apikey"
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1 rounded-lg border px-2.5 py-1 text-xs font-semibold text-primary transition-colors hover:bg-accent"
          >
            Get free AI Studio key
            <ExternalLink className="h-3 w-3" aria-hidden="true" />
          </a>
        </div>
      </div>

      <form onSubmit={handleSave} className="space-y-4">
        {/* Feature Toggles */}
        <div className="grid gap-3 sm:grid-cols-2">
          <div className="flex items-center justify-between gap-3 rounded-xl border bg-muted/25 p-3.5">
            <div className="min-w-0 space-y-0.5">
              <Label htmlFor="ai-assistant-enabled" className="text-sm font-semibold">
                Enable AI Assistant
              </Label>
              <p className="text-xs text-muted-foreground">
                Allow organizers to generate or polish titles &amp; descriptions.
              </p>
            </div>
            <Switch
              id="ai-assistant-enabled"
              checked={enabled}
              onCheckedChange={setEnabled}
              disabled={saving}
            />
          </div>

          <div className="flex items-center justify-between gap-3 rounded-xl border bg-muted/25 p-3.5">
            <div className="min-w-0 space-y-0.5">
              <Label htmlFor="ai-cover-photo" className="flex items-center gap-1.5 text-sm font-semibold">
                <ImageIcon className="h-3.5 w-3.5 text-primary" aria-hidden="true" />
                Analyze cover photos
              </Label>
              <p className="text-xs text-muted-foreground">
                Let Gemini read the uploaded group cover picture for tailored ideas.
              </p>
            </div>
            <Switch
              id="ai-cover-photo"
              checked={allowCoverPhoto}
              onCheckedChange={setAllowCoverPhoto}
              disabled={saving}
            />
          </div>
        </div>

        {/* Gemini API Key Input */}
        <div className="space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <Label htmlFor="gemini-api-key" className="flex items-center gap-1.5 text-sm font-semibold">
              <KeyRound className="h-3.5 w-3.5 text-primary" aria-hidden="true" />
              Google AI Studio API Key (Gemini)
            </Label>
            {savedMeta?.has_api_key && (
              <div className="flex items-center gap-2">
                <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/10 px-2.5 py-0.5 font-mono text-[11px] font-medium text-emerald-700 dark:text-emerald-300">
                  <Lock className="h-3 w-3" aria-hidden="true" />
                  Saved: {savedMeta.api_key_masked}
                </span>
                <button
                  type="button"
                  disabled={saving}
                  onClick={() => void handleClearKey()}
                  className="inline-flex items-center gap-1 text-[11px] font-semibold text-destructive hover:underline disabled:opacity-50"
                >
                  <Trash2 className="h-3 w-3" aria-hidden="true" />
                  Clear
                </button>
              </div>
            )}
          </div>
          <div className="relative">
            <Input
              id="gemini-api-key"
              type={showKey ? "text" : "password"}
              autoComplete="off"
              spellCheck={false}
              disabled={saving}
              value={apiKey}
              onChange={(e) => setApiKey(e.target.value)}
              placeholder={
                savedMeta?.has_api_key
                  ? "Leave blank to keep your saved key, or paste a new AIza… key to rotate"
                  : "Paste your Google AI Studio key (starts with AIza…)"
              }
              className="h-11 rounded-xl pr-10 font-mono text-xs sm:text-sm"
            />
            <button
              type="button"
              aria-label={showKey ? "Hide API key" : "Show API key"}
              onClick={() => setShowKey((prev) => !prev)}
              className="absolute right-2.5 top-1/2 -translate-y-1/2 rounded-md p-1.5 text-muted-foreground hover:bg-muted hover:text-foreground"
            >
              {showKey ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
            </button>
          </div>
          <p className="text-[11px] text-muted-foreground">
            Saved directly in admin-only database settings (`platform_ai_settings`). Takes effect immediately with zero redeploy.
          </p>
        </div>

        {/* Model & Rate Limit */}
        <div className="grid gap-4 sm:grid-cols-[1.5fr_1fr]">
          <div className="space-y-2">
            <Label htmlFor="gemini-model" className="text-sm font-semibold">
              Gemini Model
            </Label>
            <Input
              id="gemini-model"
              type="text"
              disabled={saving}
              value={model}
              onChange={(e) => setModel(e.target.value)}
              placeholder="gemini-2.5-flash-lite"
              className="h-10 rounded-xl font-mono text-xs sm:text-sm"
            />
            <div className="flex flex-wrap gap-1.5">
              {MODEL_PRESETS.map((preset) => (
                <button
                  key={preset.id}
                  type="button"
                  disabled={saving}
                  onClick={() => setModel(preset.id)}
                  className={cn(
                    "rounded-full border px-2.5 py-0.5 text-[11px] font-medium transition-colors",
                    model === preset.id
                      ? "border-primary bg-primary text-primary-foreground"
                      : "border-border bg-muted/40 text-muted-foreground hover:border-primary/40 hover:text-foreground"
                  )}
                >
                  {preset.id}
                </button>
              ))}
            </div>
          </div>

          <div className="space-y-2">
            <Label htmlFor="ai-hourly-limit" className="text-sm font-semibold">
              Hourly limit per user
            </Label>
            <Input
              id="ai-hourly-limit"
              type="number"
              min={1}
              max={100}
              disabled={saving}
              value={hourlyLimit}
              onChange={(e) => setHourlyLimit(e.target.value)}
              className="h-10 rounded-xl tabular-nums"
            />
            <p className="text-[11px] text-muted-foreground">
              Protects your free AI Studio quota (1–100 requests/user/hour).
            </p>
          </div>
        </div>

        {/* Connection Test Result */}
        {testResult && (
          <div
            role="status"
            className={cn(
              "flex items-start gap-2.5 rounded-xl border p-3 text-xs",
              testResult.success
                ? "border-emerald-500/35 bg-emerald-500/10 text-emerald-800 dark:text-emerald-200"
                : "border-destructive/35 bg-destructive/10 text-destructive"
            )}
          >
            {testResult.success ? (
              <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
            ) : (
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
            )}
            <div className="space-y-0.5">
              <p className="font-semibold">{testResult.message}</p>
              {testResult.meta && <p className="opacity-80">{testResult.meta}</p>}
            </div>
          </div>
        )}

        {/* Action Row */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-t pt-4">
          <span className="text-[11px] text-muted-foreground">
            {updatedLabel ? `Last updated ${updatedLabel}` : "Not customized yet"}
          </span>
          <div className="flex flex-wrap gap-2">
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={testing || saving}
              onClick={() => void handleTest()}
            >
              {testing ? (
                <>
                  <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                  Testing Gemini…
                </>
              ) : (
                "Test Gemini Connection"
              )}
            </Button>
            <Button type="submit" size="sm" disabled={saving}>
              {saving ? (
                <>
                  <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                  Saving…
                </>
              ) : (
                "Save AI Settings"
              )}
            </Button>
          </div>
        </div>
      </form>
    </section>
  );
};
