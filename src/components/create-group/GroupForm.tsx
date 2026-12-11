import { useEffect, useRef, useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { toast } from "sonner";
import { Lock, ShieldAlert, ShieldCheck } from "lucide-react";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import BrandLoader from "@/components/ui/BrandLoader";
import { TransactionPinDialog } from "@/components/security/TransactionPinDialog";
import { useSupabaseUser } from "@/contexts/SupabaseUserContext";
import { useSupabaseContribution } from "@/contexts/SupabaseContributionContext";
import {
  checkGroupCreationEligibility,
  createGroupWithFee,
  saveUserBvn,
} from "@/services/supabase/groupEnhancementService";
import { AdasheService } from "@/services/supabase/adasheService";
import {
  compressBannerImage,
  formatByteSize,
  readFileAsDataUrl,
  type CompressedBannerBlobResult,
} from "@/lib/imageCompression";
import { GROUP_COVER_MAX_INPUT_BYTES, uploadPreparedGroupCover } from "@/services/supabase/groupImageService";
import { primeGroupCoverCache } from "@/hooks/useGroupCoverUrl";
import { normalizeGroupName } from "@/lib/groupName";
import { normalizeGroupDescription } from "@/lib/groupDescription";
import { createGroupVirtualAccount, groupBankSupportLink } from "@/services/flutterwave/virtualAccounts";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import DetailsStep, { addDaysToIso, getDetailsError, todayIsoDate } from "./DetailsStep";
import type { GroupDetails } from "./DetailsStep";
import SettingsStep from "./SettingsStep";
import type { GroupSettings } from "./SettingsStep";
import StepIndicator from "./StepIndicator";

const FORM_STORAGE_KEY = "group_creation_form_data";
const STEP_STORAGE_KEY = "group_creation_step";
type GroupDraft = GroupDetails & GroupSettings;
type Step = "goal" | "settings";
type CreationAttempt = {
  owner: string;
  groupType?: "standard" | "adashe";
  group: Parameters<typeof createGroupWithFee>[1];
  adashe?: {
    member_limit: number;
    contribution_amount: number;
    frequency: "weekly" | "biweekly" | "monthly";
    start_date: string;
    grace_period_hours: number;
    payout_order_mode: "random_draw" | "join_order" | "voted_custom";
    voting_threshold: number;
  };
  authorization: Parameters<typeof createGroupWithFee>[2];
  groupId?: string;
};

function readCreationAttempt(owner: string): CreationAttempt | null {
  try {
    const attempt: CreationAttempt | null = JSON.parse(localStorage.getItem(`group-creation-request:${owner}`) || "null");
    return attempt?.owner === owner && attempt.group?.name && attempt.authorization?.requestId ? attempt : null;
  } catch {
    return null;
  }
}

function sanitizeAdasheAmount(raw?: string | number | null): string {
  const num = Number(raw);
  if (Number.isFinite(num) && Number.isInteger(num) && num >= 1000 && num <= 500000) {
    return String(num);
  }
  return "10000";
}

function sanitizeAdasheStartDate(raw?: string | null): string {
  const today = todayIsoDate();
  if (typeof raw === "string" && /^\d{4}-\d{2}-\d{2}$/.test(raw) && raw >= today) {
    return raw;
  }
  return addDaysToIso("", 7);
}

function readDraft(storageKey?: string): GroupDraft {
  let saved: Partial<GroupDraft> = {};
  try {
    if (storageKey) saved = JSON.parse(localStorage.getItem(storageKey) || "{}") ?? {};
  } catch {
    // Start a fresh draft if saved data cannot be read.
  }

  const savedIsAdashe = saved.groupType === "adashe";
  const rawAdasheAmount = saved.adasheContributionAmount ?? (savedIsAdashe ? saved.contributionAmount : "");
  const rawAdasheStart = saved.adasheStartDate ?? (savedIsAdashe ? saved.startDate : "");

  return {
    groupType: savedIsAdashe ? "adashe" : "standard",
    name: saved.name ?? "",
    description: saved.description ?? "",
    targetAmount: String(saved.targetAmount || ""),
    contributionAmount: savedIsAdashe && !saved.adasheContributionAmount ? "" : String(saved.contributionAmount || ""),
    adasheContributionAmount: sanitizeAdasheAmount(rawAdasheAmount),
    memberLimit: Math.min(20, Math.max(2, Math.trunc(Number(saved.memberLimit)) || 5)),
    adasheFrequency:
      saved.adasheFrequency === "weekly" || saved.adasheFrequency === "biweekly" || saved.adasheFrequency === "monthly"
        ? saved.adasheFrequency
        : "monthly",
    adasheStartDate: sanitizeAdasheStartDate(rawAdasheStart),
    category: saved.category || "personal",
    frequency: saved.frequency || "weekly",
    startDate: savedIsAdashe && !saved.adasheStartDate ? "" : (saved.startDate ?? ""),
    endDate: saved.endDate ?? "",
    privacy: saved.privacy === "public" ? "public" : "private",
    enableVotingRights: saved.enableVotingRights !== false,
    votingThreshold: Number(saved.votingThreshold) || 60,
    payoutOrderMode:
      saved.payoutOrderMode === "join_order" || saved.payoutOrderMode === "voted_custom"
        ? saved.payoutOrderMode
        : "random_draw",
    gracePeriodHours:
      saved.gracePeriodHours === 24 || saved.gracePeriodHours === 72
        ? saved.gracePeriodHours
        : 48,
  };
}

export default function GroupForm() {
  const { user } = useSupabaseUser();
  return user ? <AccountGroupForm key={user.id} owner={user.id} /> : null;
}

function AccountGroupForm({ owner }: { owner: string }) {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const preselectAdashe = searchParams.get("type") === "adashe";
  const { user, refreshCurrentUser } = useSupabaseUser();
  const { refreshContributionData } = useSupabaseContribution();
  const progressHeading = useRef<HTMLDivElement>(null);
  const submitPending = useRef(false);
  const mounted = useRef(false);
  const quoteRevision = useRef(0);
  const draftKey = `${FORM_STORAGE_KEY}:${owner}`;
  const stepKey = `${STEP_STORAGE_KEY}:${owner}`;
  const attemptKey = `group-creation-request:${owner}`;
  const [pendingAttempt, setPendingAttempt] = useState(() => readCreationAttempt(owner));
  const [bankSetupError, setBankSetupError] = useState("");
  const [bankSetupNeedsReview, setBankSetupNeedsReview] = useState(false);
  const [formData, setFormData] = useState(() => {
    const draft = readDraft(draftKey);
    if (!preselectAdashe) return draft;
    return {
      ...draft,
      groupType: "adashe" as const,
      adasheContributionAmount: sanitizeAdasheAmount(draft.adasheContributionAmount),
      adasheStartDate: sanitizeAdasheStartDate(draft.adasheStartDate),
    };
  });
  const [step, setStep] = useState<Step>(() => {
    try {
      const savedDraft = readDraft(draftKey);
      // If navigating to /create-group?type=adashe while saved draft was standard, always start on Step 1
      if (preselectAdashe && savedDraft.groupType !== "adashe") {
        return "goal";
      }
      const savedStep = localStorage.getItem(stepKey);
      return (savedStep === "settings" || savedStep === "3") && !getDetailsError(formData) ? "settings" : "goal";
    } catch {
      return "goal";
    }
  });
  const prevPreselectAdasheRef = useRef(preselectAdashe);
  const groupTypeRef = useRef(formData.groupType);
  groupTypeRef.current = formData.groupType;
  const verifyingBvnRef = useRef(false);

  // Sync URL ?type=adashe transitions while mounted (e.g. clicking sidebar "Start Adashe" while on /create-group)
  useEffect(() => {
    const wasPreselected = prevPreselectAdasheRef.current;
    prevPreselectAdasheRef.current = preselectAdashe;
    if (preselectAdashe && !wasPreselected) {
      if (groupTypeRef.current !== "adashe") {
        setStep("goal");
      }
      setFormData((previous) => ({
        ...previous,
        groupType: "adashe",
        adasheContributionAmount: sanitizeAdasheAmount(previous.adasheContributionAmount),
        adasheStartDate: sanitizeAdasheStartDate(previous.adasheStartDate),
      }));
    }
  }, [preselectAdashe]);
  const [checkingFee, setCheckingFee] = useState(false);
  const [freeRemaining, setFreeRemaining] = useState<number | null>(null);
  const [adasheEligibility, setAdasheEligibility] = useState<{
    freeRemaining: number | null;
    freeLimit: number;
    paidFee: number;
    payoutPercent: number;
    payoutFeeCap: number;
  }>({
    freeRemaining: null,
    freeLimit: 1,
    paidFee: 1000,
    payoutPercent: 1,
    payoutFeeCap: 2500,
  });
  const [creating, setCreating] = useState(false);
  const [showFeeConfirmation, setShowFeeConfirmation] = useState(false);
  const [pendingFeeAmount, setPendingFeeAmount] = useState<number>(500);
  const [pinDialogOpen, setPinDialogOpen] = useState(false);
  const [pinTargetAttempt, setPinTargetAttempt] = useState<CreationAttempt | null>(null);
  const [bvnInput, setBvnInput] = useState("");
  const [verifyingBvn, setVerifyingBvn] = useState(false);
  const [coverPrepared, setCoverPrepared] = useState<CompressedBannerBlobResult | null>(null);
  const [coverPreviewUrl, setCoverPreviewUrl] = useState<string | null>(null);
  const [isCompressingCover, setIsCompressingCover] = useState(false);
  const coverSelection = useRef(0);
  const uploadedCoverRef = useRef<{ prepared: CompressedBannerBlobResult; reference: string } | null>(null);

  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);

  const handleCoverSelect = async (file: File | null) => {
    const selection = ++coverSelection.current;
    uploadedCoverRef.current = null;
    if (!file) {
      setCoverPrepared(null);
      setCoverPreviewUrl(null);
      setIsCompressingCover(false);
      return;
    }
    if (file.type && !file.type.startsWith("image/")) {
      toast.error("Please select an image file (JPG, PNG, or WebP).");
      return;
    }
    if (file.size > GROUP_COVER_MAX_INPUT_BYTES) {
      toast.error(`Image must be smaller than ${formatByteSize(GROUP_COVER_MAX_INPUT_BYTES)}.`);
      return;
    }
    setIsCompressingCover(true);
    try {
      const compressed = await compressBannerImage(file, {
        maxInputBytes: GROUP_COVER_MAX_INPUT_BYTES,
        maxWidth: 1600,
        maxHeight: 1200,
        targetMaxBytes: 320 * 1024,
      });
      const preview = await readFileAsDataUrl(compressed.blob);
      if (!mounted.current || coverSelection.current !== selection) return;
      setCoverPrepared(compressed);
      setCoverPreviewUrl(preview);
      if (compressed.originalBytes > compressed.compressedBytes) {
        toast.success(
          `Cover photo optimized (${formatByteSize(compressed.originalBytes)} → ${formatByteSize(compressed.compressedBytes)} HD)`
        );
      }
    } catch (error) {
      if (mounted.current && coverSelection.current === selection) {
        toast.error(error instanceof Error ? error.message : "Could not process the selected cover photo.");
      }
    } finally {
      if (mounted.current && coverSelection.current === selection) {
        setIsCompressingCover(false);
      }
    }
  };

  const stepNumber = step === "goal" ? 1 : 2;
  const hasVerifiedBvn = /^\d{11}$/.test(String(user?.bvn || "").trim());
  const accountRestricted = Boolean(user?.status && user.status !== "active");

  useEffect(() => {
    if (!hasVerifiedBvn || accountRestricted) return;
    const revision = ++quoteRevision.current;
    if (step === "settings") {
      void refreshCurrentUser().catch(() => undefined);
    }
    void checkGroupCreationEligibility(owner).then((eligibility) => {
      if (!mounted.current || quoteRevision.current !== revision) return;
      if (typeof eligibility?.free_remaining === "number") {
        setFreeRemaining(eligibility.free_remaining);
      }
      setAdasheEligibility({
        freeRemaining:
          typeof eligibility?.adashe_free_remaining === "number"
            ? eligibility.adashe_free_remaining
            : typeof eligibility?.can_create_free_adashe === "boolean"
              ? eligibility.can_create_free_adashe
                ? 1
                : 0
              : null,
        freeLimit: Number(eligibility?.adashe_free_limit ?? 1),
        paidFee: Number(eligibility?.adashe_paid_fee ?? 1000),
        payoutPercent: Number(eligibility?.adashe_payout_percent ?? 1),
        payoutFeeCap: Number(eligibility?.adashe_payout_fee_cap ?? 2500),
      });
    }).catch(() => {
      if (mounted.current && quoteRevision.current === revision) {
        setFreeRemaining(null);
        setAdasheEligibility((prev) => ({ ...prev, freeRemaining: null }));
      }
    });
    return () => { quoteRevision.current++; };
  }, [accountRestricted, hasVerifiedBvn, owner, refreshCurrentUser, step]);

  useEffect(() => {
    try {
      localStorage.setItem(draftKey, JSON.stringify(formData));
    } catch {
      // Ignore storage quota or restricted-mode errors
    }
  }, [draftKey, formData]);

  useEffect(() => {
    try {
      localStorage.setItem(stepKey, step);
    } catch {
      // Ignore storage quota or restricted-mode errors
    }
  }, [stepKey, step]);

  const update = <K extends keyof GroupDraft>(field: K, value: GroupDraft[K]) => {
    setFormData((previous) => {
      const next = { ...previous, [field]: value };
      if (field === "groupType" && value === "adashe") {
        next.adasheContributionAmount = sanitizeAdasheAmount(previous.adasheContributionAmount);
        next.adasheStartDate = sanitizeAdasheStartDate(previous.adasheStartDate);
      }
      return next;
    });
  };

  const moveToStep = (next: Step) => {
    setStep(next);
    requestAnimationFrame(() => {
      progressHeading.current?.scrollIntoView({ block: "start", behavior: "smooth" });
      progressHeading.current?.focus({ preventScroll: true });
    });
  };

  const handleVerifyBvn = async (e: React.FormEvent) => {
    e.preventDefault();
    if (verifyingBvnRef.current || verifyingBvn) return;
    const clean = bvnInput.replace(/\D/g, "");
    if (clean.length !== 11) {
      toast.error("Enter a valid 11-digit Bank Verification Number (BVN).");
      return;
    }

    verifyingBvnRef.current = true;
    setVerifyingBvn(true);
    try {
      const res = await saveUserBvn(clean);
      if (!res?.success) {
        toast.error(res?.error || "Could not verify BVN.");
        return;
      }
      toast.success(`BVN ending in ${res.bvn_last4} verified! Group creation unlocked.`);
      setBvnInput("");
      await refreshCurrentUser();
    } catch (error: any) {
      toast.error(error?.message || "Failed to save BVN. Please try again.");
    } finally {
      verifyingBvnRef.current = false;
      setVerifyingBvn(false);
    }
  };

  const rememberAttempt = (attempt: CreationAttempt) => {
    if (mounted.current) setPendingAttempt(attempt);
    try { localStorage.setItem(attemptKey, JSON.stringify(attempt)); } catch { /* Storage unavailable. */ }
  };

  const clearAttempt = (attempt: CreationAttempt) => {
    try {
      if (readCreationAttempt(owner)?.authorization.requestId === attempt.authorization.requestId) localStorage.removeItem(attemptKey);
    } catch { /* Storage unavailable. */ }
    if (mounted.current) setPendingAttempt(null);
  };

  const clearDraft = () => {
    try {
      localStorage.removeItem(draftKey);
      localStorage.removeItem(stepKey);
    } catch { /* Storage unavailable. */ }
  };

  const cancelPendingAttempt = () => {
    if (!pendingAttempt || pendingAttempt.groupId || submitPending.current || creating) return;
    clearAttempt(pendingAttempt);
    setBankSetupError("");
    setBankSetupNeedsReview(false);
  };

  const startDifferentGroup = () => {
    if (!pendingAttempt?.groupId || submitPending.current) return;
    clearAttempt(pendingAttempt);
    clearDraft();
    setFormData(readDraft());
    setStep("goal");
    coverSelection.current++;
    uploadedCoverRef.current = null;
    setCoverPrepared(null);
    setCoverPreviewUrl(null);
    setIsCompressingCover(false);
  };

  const finishGroupCreation = (attempt: CreationAttempt) => {
    if (!attempt.groupId || !mounted.current) return;
    clearAttempt(attempt);
    clearDraft();
    void Promise.allSettled([refreshCurrentUser(), refreshContributionData(true)]);
    navigate(`/groups/${attempt.groupId}`, { replace: true });
  };

  const createGroup = async (expectedFee: number, retry?: CreationAttempt, pin?: string | null) => {
    if (user?.id !== owner) return;
    const unresolved = retry ? null : readCreationAttempt(owner) ?? pendingAttempt;
    if (unresolved) {
      setPendingAttempt(unresolved);
      return;
    }

    const usingPinDialog = Boolean(pin);
    let pinClosed = false;
    setCreating(true);
    setShowFeeConfirmation(false);
    setBankSetupError("");
    setBankSetupNeedsReview(false);
    try {
      let attempt = retry;

      if (!attempt) {
        const toSafeIso = (raw: string, suffix: string) => {
          if (!raw) return null;
          const parsed = new Date(`${raw}${suffix}`);
          return Number.isFinite(parsed.getTime()) ? parsed.toISOString() : null;
        };
        const existingCoverRef =
          coverPrepared && uploadedCoverRef.current?.prepared === coverPrepared
            ? uploadedCoverRef.current.reference
            : null;
        const isAdasheDraft = formData.groupType === "adashe";
        const adasheContribution = Number(formData.adasheContributionAmount);
        const adasheMembers = Math.min(20, Math.max(2, Math.trunc(Number(formData.memberLimit)) || 5));
        const adasheStartIso = (() => {
          if (formData.adasheStartDate && formData.adasheStartDate === todayIsoDate()) {
            const noonTs = new Date(`${formData.adasheStartDate}T12:00:00`).getTime();
            const safeTs = Number.isFinite(noonTs)
              ? Math.max(Date.now() + 5 * 60_000, noonTs)
              : Date.now() + 5 * 60_000;
            return new Date(safeTs).toISOString();
          }
          return (
            toSafeIso(formData.adasheStartDate, "T12:00:00") ||
            new Date(`${addDaysToIso("", 7)}T12:00:00`).toISOString()
          );
        })();
        attempt = {
          owner,
          groupType: isAdasheDraft ? "adashe" : "standard",
          authorization: { expectedFee, requestId: crypto.randomUUID() },
          group: {
            name: normalizeGroupName(formData.name),
            description: normalizeGroupDescription(formData.description),
            target_amount: isAdasheDraft ? adasheContribution * adasheMembers : Number(formData.targetAmount),
            category: isAdasheDraft ? "personal" : formData.category,
            frequency: isAdasheDraft ? formData.adasheFrequency : formData.frequency,
            privacy: isAdasheDraft ? "private" : formData.privacy,
            enable_voting_rights: isAdasheDraft ? true : formData.enableVotingRights,
            contribution_amount: isAdasheDraft ? adasheContribution : Number(formData.contributionAmount) || null,
            start_date: isAdasheDraft ? adasheStartIso : toSafeIso(formData.startDate, "T00:00:00"),
            end_date: isAdasheDraft ? null : toSafeIso(formData.endDate, "T23:59:59"),
            voting_threshold: formData.votingThreshold,
            cover_image_url: existingCoverRef,
          },
          adashe: isAdasheDraft
            ? {
                member_limit: adasheMembers,
                contribution_amount: adasheContribution,
                frequency: formData.adasheFrequency,
                start_date: adasheStartIso,
                grace_period_hours: formData.gracePeriodHours,
                payout_order_mode: formData.payoutOrderMode,
                voting_threshold: formData.votingThreshold,
              }
            : undefined,
        };
        // Persist requestId to localStorage BEFORE async cover upload so a second
        // open tab cannot generate a separate requestId and double-charge creation fees.
        rememberAttempt(attempt);

        if (coverPrepared && !existingCoverRef) {
          try {
            const uploaded = await uploadPreparedGroupCover(owner, coverPrepared);
            const coverReference = uploaded.coverReference;
            uploadedCoverRef.current = { prepared: coverPrepared, reference: coverReference };
            attempt = {
              ...attempt,
              group: { ...attempt.group, cover_image_url: coverReference },
            };
            rememberAttempt(attempt);
          } catch (uploadError) {
            clearAttempt(attempt);
            throw uploadError;
          }
        }
        if (!mounted.current) return;
      }
      let groupId = attempt.groupId;
      const isAdasheAttempt = attempt.groupType === "adashe" && Boolean(attempt.adashe);
      if (!groupId) {
        const result = isAdasheAttempt
          ? await AdasheService.createAdasheCircle({
              name: attempt.group.name,
              description: attempt.group.description,
              category: attempt.group.category,
              contribution_amount: attempt.adashe!.contribution_amount,
              member_limit: attempt.adashe!.member_limit,
              frequency: attempt.adashe!.frequency,
              start_date: attempt.adashe!.start_date,
              grace_period_hours: attempt.adashe!.grace_period_hours,
              payout_order_mode: attempt.adashe!.payout_order_mode,
              voting_threshold: attempt.adashe!.voting_threshold,
              cover_image_url: attempt.group.cover_image_url ?? null,
              expected_fee: attempt.authorization.expectedFee,
              request_id: attempt.authorization.requestId,
              pin: pin ?? null,
            })
          : await createGroupWithFee(owner, attempt.group, attempt.authorization, pin ?? null);
        if (!result?.success) {
          clearAttempt(attempt);
          if (!mounted.current) return;
          if (result?.code === "GROUP_CREATION_FEE_CHANGED") {
            setPinDialogOpen(false);
            setPinTargetAttempt(null);
            pinClosed = true;
            const required = Number(result.required_amount || 0);
            if (isAdasheAttempt) {
              setAdasheEligibility((prev) => ({
                ...prev,
                freeRemaining:
                  typeof result.free_remaining === "number"
                    ? result.free_remaining
                    : required === 0
                      ? Math.max(1, prev.freeRemaining ?? 1)
                      : 0,
                paidFee: required > 0 ? required : prev.paidFee,
              }));
            } else {
              setFreeRemaining(result.free_remaining ?? null);
            }
            if (required > 0) {
              setPendingFeeAmount(required);
              setShowFeeConfirmation(true);
              return;
            }
            setPendingFeeAmount(0);
            toast.info(
              "Good news — your creation fee is now ₦0 (free). Tap Create again to continue without a fee."
            );
            return;
          }
          const failureMessage = result?.message || result?.error || "Couldn’t create the group. Try again.";
          if (usingPinDialog) {
            throw new Error(failureMessage);
          }
          toast.error(failureMessage);
          return;
        }
        if (!result.group_id) throw new Error("Couldn’t confirm the group ID. Retry the same request.");
        groupId = result.group_id;
        setPinDialogOpen(false);
        setPinTargetAttempt(null);
        pinClosed = true;
        uploadedCoverRef.current = null;
        if (attempt.group.cover_image_url && coverPreviewUrl) {
          primeGroupCoverCache(owner, attempt.group.cover_image_url, coverPreviewUrl);
        }
        attempt = { ...attempt, groupId };
        rememberAttempt(attempt);
      }

      // Adashe circles use instant CollectiPay wallet payments — never create a direct group virtual account.
      if (isAdasheAttempt) {
        if (!mounted.current) return;
        toast.success("Adashe circle created! Invite your members to start.");
        finishGroupCreation(attempt);
        return;
      }

      const account = await createGroupVirtualAccount(groupId);
      if (!account.success) {
        if (mounted.current) {
          setBankSetupError(account.message || "The bank account couldn’t be linked. Try again.");
          setBankSetupNeedsReview(Boolean(account.needsReview));
        }
        return;
      }
      if (!mounted.current) return;
      toast.success("Group created and bank account linked.");
      finishGroupCreation(attempt);
    } catch (error: any) {
      console.error("Error creating group:", error);
      if (usingPinDialog && !pinClosed) {
        throw error instanceof Error ? error : new Error(error?.message || "Couldn’t confirm group creation. Try again.");
      }
      if (mounted.current) toast.error(error?.message || "Couldn’t confirm group creation. Try again.");
    } finally {
      if (mounted.current) setCreating(false);
    }
  };

  const submit = async () => {
    if (!user || submitPending.current || isCompressingCover) return;

    const detailsError = getDetailsError(formData);
    if (detailsError) {
      moveToStep("goal");
      toast.error(detailsError.message);
      return;
    }

    submitPending.current = true;
    setCheckingFee(true);
    try {
      const attempt = readCreationAttempt(owner) ?? pendingAttempt;
      if (attempt) {
        setPendingAttempt(attempt);
        return;
      }
      quoteRevision.current++;
      const [eligibility] = await Promise.all([
        checkGroupCreationEligibility(user.id),
        refreshCurrentUser().catch(() => undefined),
      ]);
      if (!mounted.current) return;
      setFreeRemaining(typeof eligibility?.free_remaining === "number" ? eligibility.free_remaining : null);
      const nextAdasheFreeRemaining =
        typeof eligibility?.adashe_free_remaining === "number"
          ? eligibility.adashe_free_remaining
          : eligibility?.can_create_free_adashe
            ? 1
            : 0;
      const nextAdashePaidFee = Number(eligibility?.adashe_paid_fee ?? 1000);
      setAdasheEligibility({
        freeRemaining: nextAdasheFreeRemaining,
        freeLimit: Number(eligibility?.adashe_free_limit ?? 1),
        paidFee: nextAdashePaidFee,
        payoutPercent: Number(eligibility?.adashe_payout_percent ?? 1),
        payoutFeeCap: Number(eligibility?.adashe_payout_fee_cap ?? 2500),
      });
      if (eligibility?.can_create_group === false) {
        toast.error(eligibility.message || "You are not currently eligible to create a group.");
        return;
      }
      const isAdasheDraft = formData.groupType === "adashe";
      const isPublic = !isAdasheDraft && formData.privacy === "public";
      const publicFee = Number(eligibility?.public_creation_fee ?? 1000);
      const privatePaidFee = Number(eligibility?.private_paid_fee ?? 500);
      const canCreateFreePrivate = Boolean(
        eligibility?.can_create_free_private ?? eligibility?.can_create_free
      );
      const requiredFee = isAdasheDraft
        ? nextAdasheFreeRemaining > 0
          ? 0
          : nextAdashePaidFee
        : isPublic
          ? publicFee
          : canCreateFreePrivate
            ? 0
            : privatePaidFee;

      if (requiredFee === 0) {
        await createGroup(0);
      } else {
        setPendingFeeAmount(requiredFee);
        setShowFeeConfirmation(true);
      }
    } catch (error) {
      console.error("Error checking group creation fee:", error);
      toast.error("Couldn’t check the group creation fee. Try again.");
    } finally {
      setCheckingFee(false);
      submitPending.current = false;
    }
  };

  const confirmFee = () => {
    if (submitPending.current) return;
    setShowFeeConfirmation(false);
    setPinTargetAttempt(null);
    setPinDialogOpen(true);
  };

  const handlePinVerified = async (pin: string) => {
    if (submitPending.current) return;
    submitPending.current = true;
    try {
      const targetFee = pinTargetAttempt
        ? pinTargetAttempt.authorization.expectedFee
        : pendingFeeAmount;
      await createGroup(targetFee, pinTargetAttempt ?? undefined, pin);
    } finally {
      submitPending.current = false;
    }
  };

  const retryCreation = async () => {
    if (!pendingAttempt || submitPending.current) return;
    if (!pendingAttempt.groupId && pendingAttempt.authorization.expectedFee > 0) {
      setPendingFeeAmount(pendingAttempt.authorization.expectedFee);
      setPinTargetAttempt(pendingAttempt);
      setPinDialogOpen(true);
      return;
    }
    submitPending.current = true;
    try {
      await createGroup(pendingAttempt.authorization.expectedFee, pendingAttempt);
    } finally {
      submitPending.current = false;
    }
  };

  // AML Gate 1: Frozen / Paused account restriction
  if (accountRestricted) {
    return (
      <Card className="cp-card-native cp-page-enter p-6 text-center">
        <span className="mx-auto grid h-14 w-14 place-items-center rounded-2xl bg-destructive/12 text-destructive">
          <ShieldAlert className="h-7 w-7" />
        </span>
        <h2 className="mt-4 text-xl font-bold text-foreground">
          Account Currently {user?.status}
        </h2>
        <p className="mx-auto mt-2 max-w-md text-sm text-muted-foreground">
          Creating new contribution pools is temporarily paused while your account status is{" "}
          <strong className="capitalize text-foreground">{user?.status}</strong>. Contact CollectiPay compliance support if you believe this is an error.
        </p>
        <Button variant="outline" onClick={() => navigate("/dashboard")} className="mt-5 h-11 rounded-xl">
          Return to Dashboard
        </Button>
      </Card>
    );
  }

  // AML Gate 2: Mandatory BVN Verification before creating any pool
  if (!hasVerifiedBvn) {
    return (
      <>
        {verifyingBvn && (
          <BrandLoader
            variant="overlay"
            message="Verifying your BVN"
            submessage="Running identity & anti-fraud checks before unlocking group creation…"
          />
        )}
        <Card className="cp-card-native cp-page-enter overflow-hidden">
          <div className="border-b bg-gradient-to-r from-[#075847] to-[#063b32] p-5 text-white sm:p-6">
            <div className="flex items-start gap-3.5">
              <span className="grid h-12 w-12 shrink-0 place-items-center rounded-2xl bg-[#dbf5b4] text-[#0c3027]">
                <ShieldCheck className="h-6 w-6" />
              </span>
              <div>
                <span className="inline-flex items-center gap-1 rounded-full bg-white/15 px-2.5 py-0.5 text-[10px] font-bold uppercase tracking-wider text-[#dbf5b4]">
                  Mandatory KYC &amp; AML Safeguard
                </span>
                <h2 className="mt-1.5 text-xl font-extrabold tracking-tight text-white">
                  Verify your BVN to create a group pool
                </h2>
                <p className="mt-1 text-xs leading-relaxed text-[#cce9da]">
                  To keep CollectiPay safe from fraud and money laundering, every group organizer must verify a unique 11-digit Bank Verification Number before launching a pool.
                </p>
              </div>
            </div>
          </div>

          <form onSubmit={handleVerifyBvn} className="space-y-5 p-5 sm:p-6">
            <div className="space-y-2">
              <Label htmlFor="kyc-bvn" className="text-sm font-semibold">
                11-Digit Bank Verification Number (BVN)
              </Label>
              <Input
                id="kyc-bvn"
                type="text"
                inputMode="numeric"
                autoComplete="off"
                maxLength={11}
                placeholder="Enter your 11-digit BVN"
                value={bvnInput}
                onChange={(e) => setBvnInput(e.target.value.replace(/\D/g, "").slice(0, 11))}
                className="h-12 rounded-xl font-mono text-base font-bold tracking-[0.14em]"
              />
              <div className="flex items-center justify-between text-xs text-muted-foreground">
                <span>One unique BVN per CollectiPay identity.</span>
                <span className="font-mono font-semibold tabular-nums">
                  {bvnInput.length}/11 digits
                </span>
              </div>
            </div>

            <div className="rounded-2xl border bg-muted/35 p-4 text-xs leading-relaxed text-muted-foreground space-y-1.5">
              <p className="flex items-center gap-2 font-semibold text-foreground">
                <Lock className="h-3.5 w-3.5 text-primary" />
                How your BVN protects every pool:
              </p>
              <p>• Prevents anonymous shell groups and duplicate mule accounts.</p>
              <p>• Stored privately under strict row-level security — never visible to other members.</p>
              <p>• Automatically reused when issuing your group’s dedicated Flutterwave bank account.</p>
            </div>

            <Button
              type="submit"
              disabled={verifyingBvn || bvnInput.length !== 11}
              className="h-12 w-full rounded-xl font-bold"
            >
              Verify BVN &amp; Unlock Group Builder
            </Button>
          </form>
        </Card>
      </>
    );
  }

  const activePinAmount = pinTargetAttempt
    ? pinTargetAttempt.authorization.expectedFee
    : pendingFeeAmount;
  const activePinIsAdashe = (pinTargetAttempt?.groupType ?? formData.groupType) === "adashe";
  const activePinPrivacy = pinTargetAttempt?.group.privacy ?? formData.privacy;
  const isAdasheMode = formData.groupType === "adashe";

  return (
    <>
      {creating && !pinDialogOpen && (
        <BrandLoader
          variant="overlay"
          message={activePinIsAdashe ? "Creating your Adashe circle" : "Creating your group pool"}
          submessage={
            activePinIsAdashe
              ? "Setting up your private circle rules and opening your workspace…"
              : "Configuring your pool rules and opening your group workspace…"
          }
        />
      )}

      {pendingAttempt ? (
        <Card className="cp-card-native space-y-3 p-5">
          <h2 className="text-lg font-semibold">{pendingAttempt.groupId ? "Linking your group bank account" : "Group creation pending"}</h2>
          <p className="break-words text-sm text-muted-foreground">
            {pendingAttempt.group.name} ·{" "}
            {pendingAttempt.authorization.expectedFee === 0
              ? pendingAttempt.groupType === "adashe"
                ? "Free (Adashe)"
                : "Free (Private)"
              : `₦${Number(pendingAttempt.authorization.expectedFee).toLocaleString("en-NG")} confirmed`}
          </p>
          <p className="text-sm text-muted-foreground">
            {pendingAttempt.groupId ? "Your group is saved. Bank setup uses your saved BVN and won’t charge another group creation fee." : "Retry to confirm the result of this group creation request."}
          </p>
          {bankSetupError && <p role="alert" className="text-sm text-destructive">{bankSetupError}</p>}
          <div className="flex flex-wrap gap-2">
            <Button onClick={() => void retryCreation()} disabled={creating}>
              {pendingAttempt.groupId ? creating ? "Setting up bank account…" : "Retry bank setup" : creating ? "Creating group…" : "Retry group creation"}
            </Button>
            {!pendingAttempt.groupId && !creating && (
              <Button variant="outline" onClick={cancelPendingAttempt}>
                Cancel &amp; edit form
              </Button>
            )}
            {pendingAttempt.groupId && !creating && <>
              <Button variant="outline" onClick={() => navigate(`/groups/${pendingAttempt.groupId}`)}>View saved group</Button>
              <Button variant="ghost" onClick={startDifferentGroup}>Create a different group</Button>
            </>}
          </div>
          {bankSetupNeedsReview && pendingAttempt.groupId && (
            <a className="inline-block text-sm font-medium text-primary underline" href={groupBankSupportLink(pendingAttempt.groupId)}>Contact support about this bank request</a>
          )}
        </Card>
      ) : (
        <Card className="group-form-shell cp-card-native cp-page-enter min-w-0 overflow-hidden">
          <div
            ref={progressHeading}
            tabIndex={-1}
            className="group-form-heading scroll-mt-20 border-b bg-muted/35 py-3.5"
          >
            <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2 text-xs">
              <div className="flex items-center gap-2">
                <p className="font-bold uppercase tracking-wider text-primary">
                  Step {stepNumber} of 2
                </p>
                <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/12 px-2 py-0.5 text-[10px] font-bold text-emerald-700 dark:text-emerald-300">
                  <ShieldCheck className="h-3 w-3" /> BVN Verified
                </span>
              </div>
              {formData.name && (
                <span className="rounded-full bg-accent px-2.5 py-0.5 font-semibold text-primary">
                  Draft auto-saved
                </span>
              )}
            </div>
            <StepIndicator currentStep={stepNumber} isAdashe={isAdasheMode} />
          </div>
          {step === "goal" ? (
            <DetailsStep
              formData={formData}
              handleChange={update}
              coverPreviewUrl={coverPreviewUrl}
              isCompressingCover={isCompressingCover}
              adashePayoutPercent={adasheEligibility.payoutPercent}
              adashePayoutFeeCap={adasheEligibility.payoutFeeCap}
              onCoverSelect={handleCoverSelect}
              onContinue={() => moveToStep("settings")}
            />
          ) : (
            <SettingsStep
              formData={formData}
              coverPreviewUrl={coverPreviewUrl}
              freeRemaining={freeRemaining}
              adasheEligibility={adasheEligibility}
              walletBalance={Number(user?.wallet_balance ?? 0)}
              onPrivacyChange={(privacy) => update("privacy", privacy)}
              onVotingChange={(enabled) => update("enableVotingRights", enabled)}
              onThresholdChange={(threshold) => update("votingThreshold", threshold)}
              onPayoutOrderChange={(mode) => update("payoutOrderMode", mode)}
              onGracePeriodChange={(hours) => update("gracePeriodHours", hours)}
              onBack={() => moveToStep("goal")}
              onSubmit={submit}
              pending={checkingFee || creating}
            />
          )}
        </Card>
      )}

      <AlertDialog open={showFeeConfirmation} onOpenChange={setShowFeeConfirmation}>
        <AlertDialogContent className="w-[calc(100%-2rem)] max-w-md rounded-2xl">
          <AlertDialogHeader>
            <AlertDialogTitle>
              Confirm the ₦{pendingFeeAmount.toLocaleString("en-NG")}{" "}
              {isAdasheMode
                ? "Adashe circle fee"
                : `${formData.privacy === "public" ? "public" : "private"} group fee`}
            </AlertDialogTitle>
            <AlertDialogDescription asChild>
              <div className="space-y-2.5 text-sm text-muted-foreground">
                <p>
                  {isAdasheMode
                    ? `You’ve used your ${adasheEligibility.freeLimit === 1 ? "free Adashe circle" : `${adasheEligibility.freeLimit} free Adashe circles`}. Creating another Adashe circle will deduct ₦${pendingFeeAmount.toLocaleString("en-NG")} from your wallet balance (this does not use your 3 free standard private groups).`
                    : formData.privacy === "public"
                      ? `Public pools appear on Discover so anyone can find and contribute to them. Creating this public pool will deduct ₦${pendingFeeAmount.toLocaleString("en-NG")} from your wallet balance (this does not use your free private group quota).`
                      : `You’ve used all three free private groups. Creating this private pool will deduct ₦${pendingFeeAmount.toLocaleString("en-NG")} from your wallet balance.`}
                </p>
                <div className="flex items-center justify-between rounded-xl border bg-muted/40 px-3 py-2 text-xs">
                  <span>Your wallet balance</span>
                  <strong className="font-bold text-foreground tabular-nums">
                    ₦{Number(user?.wallet_balance ?? 0).toLocaleString("en-NG", { maximumFractionDigits: 2 })}
                  </strong>
                </div>
                {Number(user?.wallet_balance ?? 0) < pendingFeeAmount && (
                  <p className="rounded-xl border border-amber-500/35 bg-amber-500/10 px-3 py-2 text-xs font-medium text-amber-800 dark:text-amber-300">
                    {isAdasheMode
                      ? `Your wallet needs at least ₦${pendingFeeAmount.toLocaleString("en-NG")} to create this Adashe circle. Fund your wallet first to continue.`
                      : `Your wallet needs at least ₦${pendingFeeAmount.toLocaleString("en-NG")} to create this ${formData.privacy} pool. Fund your wallet first, or cancel and switch to a free private pool if you have free slots left.`}
                  </p>
                )}
              </div>
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel className="rounded-xl">Cancel</AlertDialogCancel>
            {Number(user?.wallet_balance ?? 0) < pendingFeeAmount ? (
              <AlertDialogAction onClick={() => navigate("/dashboard?wallet=add")} className="rounded-xl">
                Fund wallet
              </AlertDialogAction>
            ) : (
              <AlertDialogAction onClick={confirmFee} className="rounded-xl">
                Continue to PIN · ₦{pendingFeeAmount.toLocaleString("en-NG")}
              </AlertDialogAction>
            )}
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <TransactionPinDialog
        open={pinDialogOpen}
        onOpenChange={(open) => {
          setPinDialogOpen(open);
          if (!open) setPinTargetAttempt(null);
        }}
        title={
          activePinIsAdashe
            ? "Authorize Adashe Circle Fee"
            : `Authorize ${activePinPrivacy === "public" ? "Public" : "Private"} Group Fee`
        }
        description={`Enter your 4-digit Transaction PIN to pay the ₦${activePinAmount.toLocaleString("en-NG")} ${activePinIsAdashe ? "Adashe circle" : "group"} creation fee from your wallet.`}
        amount={activePinAmount}
        confirmLabel={activePinIsAdashe ? "Pay & Create Circle" : "Pay & Create Group"}
        pending={creating}
        verifyInAction={true}
        onVerified={handlePinVerified}
      />
    </>
  );
}
