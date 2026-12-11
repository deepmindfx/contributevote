import { Link, useSearchParams } from "react-router-dom";
import { ChevronRight, Plus, Repeat, Snowflake } from "lucide-react";
import Header from "@/components/layout/Header";
import WalletCard from "@/components/dashboard/WalletCard";
import GroupsList from "@/components/dashboard/GroupsList";
import RecentActivity from "@/components/dashboard/RecentActivity";
import ReservedAccount from "@/components/wallet/ReservedAccount";
import { WalletFlow } from "@/components/wallet/WalletFlow";
import { Button } from "@/components/ui/button";
import { useSupabaseUser } from "@/contexts/SupabaseUserContext";
import { useSupabaseContribution } from "@/contexts/SupabaseContributionContext";

export default function Dashboard() {
  const { user } = useSupabaseUser();
  const { contributions } = useSupabaseContribution();
  const adasheCount = contributions.filter(
    (g) => !g.archived && (g as { group_type?: string }).group_type === "adashe"
  ).length;
  const [search, setSearch] = useSearchParams();
  const showBankAccount = search.get("wallet") === "bank";
  const showAddMoney = search.get("wallet") === "add";
  const firstName = user?.name?.trim().split(/\s+/)[0];
  const greeting = firstName ? `Hi, ${firstName}` : "Welcome";

  const setWalletMode = (mode: "bank" | "add" | null) => {
    setSearch((previous) => {
      const next = new URLSearchParams(previous);
      if (mode) next.set("wallet", mode);
      else next.delete("wallet");
      return next;
    }, { replace: true });
  };

  if (showBankAccount) {
    return <WalletFlow title="Bank account" description="Receive transfers directly into your wallet."><ReservedAccount /></WalletFlow>;
  }

  return (
    <div className="dashboard-wallet-mode min-h-dvh">
      <Header mobileGreeting={greeting} />
      <main className="app-page dashboard-page max-w-[82rem]">
        <div className="app-page-intro dashboard-intro desktop-dashboard-hero flex flex-wrap items-center justify-between gap-3">
          <h1 className="app-page-title">{greeting}</h1>
          <div className="dashboard-intro-actions flex w-full flex-wrap items-center gap-2 md:w-auto md:gap-2.5">
            <Button
              asChild
              className="app-panel-primary h-11 flex-1 rounded-xl px-3.5 font-semibold shadow-sm md:flex-none md:px-4"
            >
              <Link to="/create-group?type=adashe">
                <Repeat size={17} aria-hidden="true" />
                Start Adashe
              </Link>
            </Button>
            <Button
              asChild
              variant="ghost"
              className="app-panel-secondary h-11 flex-1 rounded-xl px-3.5 font-semibold md:flex-none md:px-4"
            >
              <Link to="/create-group">
                <Plus size={17} aria-hidden="true" />
                Create group
              </Link>
            </Button>
          </div>
        </div>

        <div className="dashboard-grid">
          <section className="min-w-0" aria-labelledby="wallet-heading">
            <div className="dashboard-wallet-heading mb-3 flex min-h-11 items-center justify-between gap-2">
              <h2 id="wallet-heading" className="app-section-title">Wallet</h2>
            </div>
            <WalletCard
              onOpenBankAccount={() => setWalletMode("bank")}
              isDepositOpen={showAddMoney}
              setIsDepositOpen={(open) => setWalletMode(open ? "add" : null)}
            />
            <div className="mt-3 grid gap-2.5 sm:grid-cols-2 lg:grid-cols-1">
              {adasheCount === 0 ? (
                <Link to="/create-group?type=adashe" className="flex min-h-16 items-center gap-3 rounded-2xl border border-primary/25 bg-primary/[0.04] p-3 text-card-foreground transition-colors hover:bg-primary/[0.09]">
                  <span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-primary text-primary-foreground"><Repeat size={18} aria-hidden="true" /></span>
                  <span className="min-w-0 flex-1">
                    <span className="flex items-center gap-1.5 text-sm font-semibold">
                      Adashe Circle
                      <span className="rounded-full bg-primary/15 px-1.5 py-0.5 text-[10px] font-bold text-primary">New</span>
                    </span>
                    <span className="block text-xs text-muted-foreground">Ajo · Esusu · Rotating savings (1st free)</span>
                  </span>
                  <ChevronRight size={17} aria-hidden="true" />
                </Link>
              ) : (
                <Link to="/all-groups?type=adashe" className="flex min-h-16 items-center gap-3 rounded-2xl border border-primary/25 bg-primary/[0.04] p-3 text-card-foreground transition-colors hover:bg-primary/[0.09]">
                  <span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-primary text-primary-foreground"><Repeat size={18} aria-hidden="true" /></span>
                  <span className="min-w-0 flex-1">
                    <span className="flex items-center gap-1.5 text-sm font-semibold">
                      My Adashe Circles
                      <span className="rounded-full bg-primary/15 px-2 py-0.5 text-[10px] font-bold tabular-nums text-primary">
                        {adasheCount}
                      </span>
                    </span>
                    <span className="block text-xs text-muted-foreground">View turns, due dates &amp; round payouts</span>
                  </span>
                  <ChevronRight size={17} aria-hidden="true" />
                </Link>
              )}
              <Link to="/fixed-savings" className="flex min-h-16 items-center gap-3 rounded-2xl border bg-card p-3 text-card-foreground transition-colors hover:bg-accent">
                <span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-primary/10 text-primary"><Snowflake size={18} aria-hidden="true" /></span>
                <span className="min-w-0 flex-1"><span className="block text-sm font-semibold">Ice Vault</span><span className="block text-xs text-muted-foreground">Lock money until a date you choose</span></span>
                <ChevronRight size={17} aria-hidden="true" />
              </Link>
            </div>
          </section>

          <section className="min-w-0" aria-labelledby="groups-heading">
            <GroupsList />
          </section>
          <section className="min-w-0 lg:col-span-2" aria-labelledby="activity-heading">
            <RecentActivity />
          </section>
        </div>
      </main>
    </div>
  );
}
