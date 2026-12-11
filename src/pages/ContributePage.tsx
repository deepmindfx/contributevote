import { GroupCoverImage } from "@/components/contribution/GroupCover";
import { useState, useEffect, useRef } from "react";
import { useParams, Link, useNavigate, Navigate } from "react-router-dom";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from "@/components/ui/card";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import { Separator } from "@/components/ui/separator";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { Label } from "@/components/ui/label";
import { Wallet, ArrowLeft, AlertCircle } from "lucide-react";
import { applyFormattedAmountChange, formatAmountInputDisplay } from "@/utils/amountInput";
import { toast } from "sonner";
import { useSupabaseUser } from "@/contexts/SupabaseUserContext";
import { useSupabaseContribution } from "@/contexts/SupabaseContributionContext";
import { ContributionService } from "@/services/supabase/contributionService";
import { WalletContributionService } from "@/services/supabase/walletContributionService";
import Header from "@/components/layout/Header";
import BrandLoader from "@/components/ui/BrandLoader";
import { GroupRules } from "@/components/contribution/GroupRules";
import { ExpandableDescription } from "@/components/contribution/ExpandableDescription";
import { TransactionPinDialog } from "@/components/security/TransactionPinDialog";
import {
  SpotlightBadge,
  VerifiedCrowdfunderBadge,
} from "@/components/contribution/VerifiedCrowdfunderBadge";

const ContributePage = () => {
  const { id } = useParams<{ id: string }>();
  const { user, isAuthenticated, refreshCurrentUser } = useSupabaseUser();
  const { contributions, refreshContributionData } = useSupabaseContribution();
  const [contribution, setContribution] = useState<any>(null);
  const [fetching, setFetching] = useState(true);
  const [amount, setAmount] = useState<number>(0);
  const initializedAmountForIdRef = useRef<string | null>(null);
  const [anonymousOverride, setIsAnonymous] = useState<boolean>();
  const isAnonymous = anonymousOverride ?? (user?.preferences as { anonymousContributions?: boolean } | null)?.anonymousContributions === true;
  const [pinDialogOpen, setPinDialogOpen] = useState(false);
  const [isLoading, setIsLoading] = useState(false);
  const submittingRef = useRef(false);
  const navigate = useNavigate();

  useEffect(() => {
    let active = true;

    const loadGroup = async () => {
      if (!id) {
        if (active) setFetching(false);
        return;
      }

      const found = contributions.find((c) => c.id === id);
      if (found) {
        if (!active) return;
        setContribution(found);
        if (initializedAmountForIdRef.current !== found.id) {
          initializedAmountForIdRef.current = found.id;
          if (found.contribution_amount) {
            setAmount(Number(found.contribution_amount));
          }
        }
        setFetching(false);
        return;
      }

      try {
        const fetched = await ContributionService.getContributionGroupById(id);
        if (!active) return;
        if (fetched) {
          setContribution(fetched);
          if (initializedAmountForIdRef.current !== fetched.id) {
            initializedAmountForIdRef.current = fetched.id;
            if (fetched.contribution_amount) {
              setAmount(Number(fetched.contribution_amount));
            }
          }
        } else {
          setContribution(null);
        }
      } catch (error) {
        if (active) console.error("Error loading group:", error);
      } finally {
        if (active) setFetching(false);
      }
    };

    void loadGroup();
    return () => {
      active = false;
    };
  }, [id, contributions]);

  const handleAmountChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    applyFormattedAmountChange(e.target, (sanitized) => {
      const value = parseFloat(sanitized);
      setAmount(Number.isNaN(value) ? 0 : value);
    }, { allowDecimals: false });
  };

  const handleContribute = async () => {
    if (!isAuthenticated || !user) {
      toast.error("Please log in to contribute");
      navigate(`/auth?redirect=/contribute/${id}`);
      return;
    }

    if (user.status && user.status !== "active") {
      toast.error(`Your account is currently ${user.status}. Contributions are temporarily disabled.`);
      return;
    }

    if (!contribution || contribution.archived || (contribution.status && contribution.status !== "active")) {
      toast.error("This contribution group is not currently accepting contributions.");
      return;
    }

    if (amount < 100) {
      toast.error("Minimum contribution amount is ₦100");
      return;
    }

    const minAmount = Number(contribution?.contribution_amount || 0);
    if (minAmount > 0 && amount < minAmount) {
      toast.error(`Minimum contribution amount is ₦${minAmount.toLocaleString()}`);
      return;
    }

    const walletBalance = Number(user.wallet_balance || 0);
    if (walletBalance < amount) {
      toast.error("Insufficient funds in your wallet");
      return;
    }

    setPinDialogOpen(true);
  };

  const executeContribution = async (verifiedPin: string) => {
    if (!user || !contribution || submittingRef.current) return;
    submittingRef.current = true;
    setIsLoading(true);
    try {
      const result = await WalletContributionService.contributeFromWallet(
        user.id,
        contribution.id,
        amount,
        isAnonymous,
        verifiedPin
      );

      if (!result.success) {
        throw new Error(result.error || "Failed to process contribution");
      }

      setPinDialogOpen(false);
      await Promise.all([refreshCurrentUser(), refreshContributionData(true)]);
      navigate(`/groups/${contribution.id}`);
    } finally {
      submittingRef.current = false;
      setIsLoading(false);
    }
  };

  if (fetching) {
    return (
      <div className="min-h-screen">
        <Header />
        <div className="app-page max-w-xl">
          <BrandLoader
            variant="page"
            message="Loading contribution"
            submessage="Preparing group details…"
          />
        </div>
      </div>
    );
  }

  if (!contribution) {
    return (
      <div className="min-h-screen">
        <Header />
        <div className="flex flex-col items-center justify-center p-4 pt-24">
          <Card className="w-full max-w-md text-center">
            <CardHeader>
              <AlertCircle className="mx-auto h-12 w-12 text-destructive" />
              <CardTitle className="mt-4">Contribution Not Found</CardTitle>
              <CardDescription>
                The contribution you're looking for doesn't exist or may have been deleted.
              </CardDescription>
            </CardHeader>
            <CardFooter className="flex justify-center">
              <Button asChild>
                <Link to="/dashboard">Return to Dashboard</Link>
              </Button>
            </CardFooter>
          </Card>
        </div>
      </div>
    );
  }

  if ((contribution as any).group_type === "adashe") {
    return <Navigate to={`/groups/${contribution.id}`} replace />;
  }

  const currentAmount = Number(contribution.current_amount || 0);
  const targetAmount = Number(contribution.target_amount || 1);
  const minContribution = Number(contribution.contribution_amount || 0);
  const description = contribution.description || "";

  return (
    <div className="min-h-screen">
      {isLoading && !pinDialogOpen && (
        <BrandLoader
          variant="overlay"
          badge="Group Contribution"
          message={`Pooling ₦${Number(amount || 0).toLocaleString()}`}
          submessage={`Confirming your contribution to ${contribution?.name || "this group"}…`}
        />
      )}
      <Header />
      <div className="flex flex-col items-center justify-center p-4 pt-24 bg-background">
        <Card className="w-full max-w-md overflow-hidden rounded-[1.35rem]">
          {contribution.cover_image_url && (
            <div className="aspect-[16/9] w-full overflow-hidden bg-muted">
              <GroupCoverImage
                reference={contribution.cover_image_url}
                alt={contribution.name}
                className="h-full w-full object-cover"
              />
            </div>
          )}
          <CardHeader className="text-center">
            <div className="flex justify-center mb-4">
              <div className="rounded-full bg-primary p-2 text-primary-foreground">
                <Wallet className="h-6 w-6" />
              </div>
            </div>
            <CardTitle>Contribute to {contribution.name}</CardTitle>
            {(contribution.is_verified || contribution.is_pinned || contribution.spotlight_label) && (
              <div className="mt-2 flex flex-wrap items-center justify-center gap-1.5">
                {(contribution.is_pinned || contribution.spotlight_label) && (
                  <SpotlightBadge label={contribution.spotlight_label} isPinned={Boolean(contribution.is_pinned)} />
                )}
                {contribution.is_verified && <VerifiedCrowdfunderBadge />}
              </div>
            )}
            <CardDescription>
              Wallet Balance: ₦{Number(user?.wallet_balance || 0).toLocaleString()}
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="flex items-center space-x-3 p-3 bg-secondary/50 rounded-lg">
              <Avatar className="h-10 w-10">
                <AvatarFallback>{contribution.name?.charAt(0) || "G"}</AvatarFallback>
              </Avatar>
              <div className="min-w-0">
                <p className="font-medium">{contribution.name}</p>
                {description && (
                  <ExpandableDescription
                    text={description}
                    maxChars={100}
                    maxLines={2}
                    className="text-sm text-muted-foreground"
                  />
                )}
              </div>
            </div>

            <div>
              <p className="text-sm font-medium mb-1">Contribution Progress</p>
              <div className="w-full bg-secondary h-2 rounded-full overflow-hidden">
                <div
                  className="bg-primary h-full rounded-full"
                  style={{ width: `${Math.min((currentAmount / targetAmount) * 100, 100)}%` }}
                ></div>
              </div>
              <div className="flex justify-between text-sm mt-1">
                <span>₦{currentAmount.toLocaleString()}</span>
                <span>₦{targetAmount.toLocaleString()}</span>
              </div>
            </div>

            <Separator />

            <GroupRules group={contribution} showDescription={false} />

            <div className="space-y-3">
              <Label htmlFor="amount">Contribution Amount (₦)</Label>
              <Input
                id="amount"
                type="text"
                inputMode="numeric"
                autoComplete="off"
                placeholder="Enter amount"
                value={amount ? formatAmountInputDisplay(String(amount)) : ""}
                onChange={handleAmountChange}
              />
              {minContribution > 0 && (
                <p className="text-xs text-muted-foreground">
                  Suggested minimum: ₦{minContribution.toLocaleString()}
                </p>
              )}

              <div className="flex flex-wrap gap-2 pt-2">
                {[500, 1000, 5000, 10000].map((value) => (
                  <Button
                    key={value}
                    type="button"
                    variant="outline"
                    className="flex-1"
                    onClick={() => setAmount(value)}
                    disabled={minContribution > 0 && value < minContribution}
                  >
                    ₦{value.toLocaleString()}
                  </Button>
                ))}
              </div>
            </div>

            <div className="space-y-2">
              <Label>Contribution Privacy</Label>
              <RadioGroup
                value={isAnonymous ? "anonymous" : "public"}
                onValueChange={(v) => setIsAnonymous(v === "anonymous")}
                className="pt-2"
              >
                <div className="flex items-center space-x-2">
                  <RadioGroupItem value="public" id="public" />
                  <Label htmlFor="public" className="cursor-pointer">
                    Public (Your name will be visible)
                  </Label>
                </div>
                <div className="flex items-center space-x-2">
                  <RadioGroupItem value="anonymous" id="anonymous" />
                  <Label htmlFor="anonymous" className="cursor-pointer">
                    Anonymous (Your name will be hidden)
                  </Label>
                </div>
              </RadioGroup>
            </div>
          </CardContent>
          <CardFooter className="flex flex-col space-y-3">
            <Button
              className="w-full"
              onClick={handleContribute}
              disabled={isLoading || amount <= 0}
            >
              {isLoading ? "Processing..." : `Contribute ₦${amount.toLocaleString()}`}
            </Button>
            <Button variant="ghost" asChild className="w-full">
              <Link to="/dashboard">
                <ArrowLeft className="mr-2 h-4 w-4" />
                Return to Dashboard
              </Link>
            </Button>
          </CardFooter>
        </Card>
      </div>

      <TransactionPinDialog
        open={pinDialogOpen}
        onOpenChange={setPinDialogOpen}
        title="Authorize Contribution"
        description={`Enter your 4-digit Transaction PIN to contribute to ${contribution.name}.`}
        amount={amount}
        confirmLabel="Contribute Now"
        pending={isLoading}
        verifyInAction={true}
        onVerified={executeContribution}
      />
    </div>
  );
};

export default ContributePage;
