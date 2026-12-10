
import { useEffect, useState, useMemo, useRef } from 'react';
import { ContributorService } from '@/services/supabase/contributorService';
import { Card, CardHeader, CardContent, CardTitle } from '@/components/ui/card';
import { Avatar, AvatarFallback, AvatarImage } from '@/components/ui/avatar';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import {
  Users,
  UserPlus,
  Search,
  TrendingUp,
  ShieldCheck,
  Clock,
  ArrowRight,
  Wallet,
  Landmark,
  Download,
  ChevronLeft,
  ChevronRight
} from 'lucide-react';
import { toast } from 'sonner';
import { ContributionHistoryDialog } from './ContributionHistoryDialog';
import BrandLoader from '@/components/ui/BrandLoader';
import { PDFGenerator } from '@/utils/pdfGenerator';

interface ContributorsListProps {
  groupId: string;
}

const MEMBERS_PAGE_SIZE = 10;

type MemberTab = 'contributors' | 'joined';

function getContributorDisplayName(contributor: any): string {
  const isBankTransfer = contributor.join_method === 'bank_transfer';
  const senderName = contributor.metadata?.senderName;
  return contributor.anonymous
    ? 'Anonymous'
    : contributor.contributor_name ||
      (isBankTransfer && senderName ? senderName : contributor.profiles?.name || 'Contributor');
}

function formatRowTimestamp(ts?: string | null): string | null {
  if (!ts) return null;
  const d = new Date(ts);
  if (Number.isNaN(d.getTime())) return null;
  const datePart = d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
  const timePart = d.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', hour12: true });
  return `${datePart} · ${timePart}`;
}

export function ContributorsList({ groupId }: ContributorsListProps) {
  const [contributors, setContributors] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [activeTab, setActiveTab] = useState<MemberTab>('contributors');
  const [searchQuery, setSearchQuery] = useState('');
  const [page, setPage] = useState(1);
  const [selectedContributor, setSelectedContributor] = useState<any>(null);
  const [dialogOpen, setDialogOpen] = useState(false);
  const [groupName, setGroupName] = useState('Group');
  const [groupMeta, setGroupMeta] = useState<{
    name: string;
    target_amount: number;
    current_amount: number;
    category: string | null;
    privacy: string | null;
    frequency: string | null;
    account_number: string | null;
    bank_name: string | null;
  } | null>(null);
  const [exportingPdf, setExportingPdf] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const requestSeqRef = useRef(0);

  useEffect(() => {
    setActiveTab('contributors');
    setPage(1);
    setSearchQuery('');
    setDialogOpen(false);
    setSelectedContributor(null);
    let active = true;

    const loadContributors = async (isInitialLoad = false) => {
      const seq = ++requestSeqRef.current;
      try {
        if (isInitialLoad) setLoading(true);
        else setRefreshing(true);

        const data = await ContributorService.getGroupContributors(groupId);
        if (!active || seq !== requestSeqRef.current) return;
        setContributors(data);

        // Fetch group metadata on initial load only
        if (isInitialLoad) {
          const { supabase } = await import('@/integrations/supabase/client');
          const { data: groupData } = await supabase
            .from('contribution_groups')
            .select('name, target_amount, current_amount, category, privacy, frequency, account_number, bank_name')
            .eq('id', groupId)
            .single();

          if (!active || seq !== requestSeqRef.current) return;
          if (groupData) {
            setGroupName(groupData.name);
            setGroupMeta({
              name: groupData.name,
              target_amount: Number(groupData.target_amount || 0),
              current_amount: Number(groupData.current_amount || 0),
              category: groupData.category ?? null,
              privacy: groupData.privacy ?? null,
              frequency: groupData.frequency ?? null,
              account_number: groupData.account_number ?? null,
              bank_name: groupData.bank_name ?? null,
            });
          }
        }
      } catch (error) {
        if (active) console.error('Error loading contributors:', error);
      } finally {
        if (active && seq === requestSeqRef.current) {
          if (isInitialLoad) setLoading(false);
          else setRefreshing(false);
        }
      }
    };

    void loadContributors(true);

    const interval = setInterval(() => {
      void loadContributors(false);
    }, 10000);

    return () => {
      active = false;
      requestSeqRef.current += 1;
      clearInterval(interval);
    };
  }, [groupId]);

  const paidContributors = useMemo(
    () => contributors.filter((c) => Number(c.total_contributed || 0) > 0),
    [contributors]
  );

  const joinedOnlyMembers = useMemo(
    () => contributors.filter((c) => Number(c.total_contributed || 0) <= 0),
    [contributors]
  );

  const effectiveTab: MemberTab = joinedOnlyMembers.length > 0 ? activeTab : 'contributors';

  useEffect(() => {
    if (activeTab === 'joined' && joinedOnlyMembers.length === 0) {
      setActiveTab('contributors');
      setPage(1);
    }
  }, [activeTab, joinedOnlyMembers.length]);

  const handleTabChange = (tab: MemberTab) => {
    setActiveTab(tab);
    setPage(1);
  };

  const trimmedQuery = searchQuery.trim().toLowerCase();

  const filteredPaidContributors = useMemo(() => {
    if (!trimmedQuery) return paidContributors;
    return paidContributors.filter((c) =>
      getContributorDisplayName(c).toLowerCase().includes(trimmedQuery)
    );
  }, [paidContributors, trimmedQuery]);

  const filteredJoinedOnlyMembers = useMemo(() => {
    if (!trimmedQuery) return joinedOnlyMembers;
    return joinedOnlyMembers.filter((c) =>
      getContributorDisplayName(c).toLowerCase().includes(trimmedQuery)
    );
  }, [joinedOnlyMembers, trimmedQuery]);

  const filteredMembers =
    effectiveTab === 'joined' ? filteredJoinedOnlyMembers : filteredPaidContributors;

  const otherTab: MemberTab = effectiveTab === 'joined' ? 'contributors' : 'joined';
  const otherTabLabel = otherTab === 'joined' ? 'Joined · Not paid' : 'Contributors';
  const otherTabMatchCount =
    otherTab === 'joined' ? filteredJoinedOnlyMembers.length : filteredPaidContributors.length;

  const totalPages = Math.max(1, Math.ceil(filteredMembers.length / MEMBERS_PAGE_SIZE));
  const safePage = Math.min(page, totalPages);
  const pageStart = (safePage - 1) * MEMBERS_PAGE_SIZE;
  const pageEnd = Math.min(pageStart + MEMBERS_PAGE_SIZE, filteredMembers.length);
  const visibleMembers = filteredMembers.slice(pageStart, pageEnd);

  useEffect(() => {
    if (page > totalPages) setPage(totalPages);
  }, [page, totalPages]);

  const totalAmount = useMemo(() => {
    return paidContributors.reduce((sum, c) => sum + Number(c.total_contributed || 0), 0);
  }, [paidContributors]);

  const handleExportMembersPdf = () => {
    if (exportingPdf || paidContributors.length === 0) return;
    setExportingPdf(true);
    try {
      const members = paidContributors.map((c) => ({
        name: getContributorDisplayName(c),
        totalContributed: Number(c.total_contributed || 0),
        contributionCount: Number(c.contribution_count ?? 0),
        method: c.join_method || 'wallet',
        lastContributedAt: c.last_contribution_at || c.joined_at || null,
        hasVotingRights: Boolean(c.has_voting_rights),
        anonymous: Boolean(c.anonymous),
      }));

      PDFGenerator.generateGroupMembersReport({
        groupId,
        groupName: groupMeta?.name || groupName,
        category: groupMeta?.category,
        privacy: groupMeta?.privacy,
        frequency: groupMeta?.frequency,
        targetAmount: groupMeta?.target_amount ?? 0,
        currentAmount: Math.max(groupMeta?.current_amount ?? 0, totalAmount),
        bankName: groupMeta?.bank_name,
        accountNumber: groupMeta?.account_number,
        members,
      });
      toast.success('Group members PDF report downloaded');
    } catch (error) {
      console.error('Error exporting members PDF:', error);
      toast.error('Could not generate the group members PDF report.');
    } finally {
      setExportingPdf(false);
    }
  };

  if (loading) {
    return (
      <Card className="rounded-[1.35rem] shadow-sm">
        <CardContent className="flex items-center justify-center py-12">
          <BrandLoader variant="inline" message="Loading members…" />
        </CardContent>
      </Card>
    );
  }

  return (
    <Card className="overflow-hidden rounded-[1.35rem] border bg-card shadow-sm">
      <CardHeader className="border-b bg-muted/20 p-4 sm:p-6 pb-4">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div className="min-w-0">
            <CardTitle className="flex flex-wrap items-center gap-2 text-xl">
              <div className="p-2 bg-primary/10 rounded-xl shrink-0">
                <Users className="h-5 w-5 text-primary" />
              </div>
              <span>Contributors</span>
              <Badge variant="secondary" className="ml-1 font-normal tabular-nums">
                {paidContributors.length}
              </Badge>
            </CardTitle>
            <div className="flex flex-wrap items-center gap-x-2 gap-y-1 mt-2 text-sm text-muted-foreground">
              <TrendingUp className="h-4 w-4 text-emerald-500 shrink-0" />
              <span>Total Raised:</span>
              <span className="font-semibold text-foreground tabular-nums">₦{totalAmount.toLocaleString()}</span>
              {refreshing && <span className="text-xs animate-pulse ml-1 text-primary">Updating...</span>}
            </div>
          </div>

          <div className="flex items-center gap-2 w-full md:w-auto">
            <div className="relative min-w-0 flex-1 md:w-60">
              <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
              <Input
                placeholder={joinedOnlyMembers.length > 0 ? 'Search members...' : 'Search contributors...'}
                value={searchQuery}
                onChange={(e) => {
                  setSearchQuery(e.target.value);
                  setPage(1);
                }}
                className="pl-9 bg-background/50 border-border/50 focus:bg-background transition-all"
              />
            </div>
            {paidContributors.length > 0 && (
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={exportingPdf}
                onClick={handleExportMembersPdf}
                title="Export combined group contributors PDF report"
                className="h-10 shrink-0 gap-1.5 rounded-xl bg-background px-3 font-semibold"
              >
                <Download className="h-4 w-4 text-primary" aria-hidden="true" />
                <span>{exportingPdf ? 'Exporting…' : 'Export PDF'}</span>
              </Button>
            )}
          </div>
        </div>

        {joinedOnlyMembers.length > 0 && (
          <div
            role="tablist"
            aria-label="Member contribution status"
            className="mt-4 flex w-full flex-wrap items-center gap-1 rounded-xl border border-border/60 bg-muted/60 p-1 sm:inline-flex sm:w-auto sm:flex-nowrap"
          >
            <button
              type="button"
              role="tab"
              aria-selected={effectiveTab === 'contributors'}
              onClick={() => handleTabChange('contributors')}
              className={`inline-flex min-w-0 flex-auto items-center justify-center gap-1 rounded-lg px-2 py-1.5 text-[11px] font-medium transition-all sm:flex-initial sm:gap-1.5 sm:px-3 sm:text-sm ${
                effectiveTab === 'contributors'
                  ? 'bg-background text-foreground shadow-sm'
                  : 'text-muted-foreground hover:text-foreground'
              }`}
            >
              <span className="whitespace-nowrap">Contributors</span>
              <span
                className={`inline-flex min-w-[1.25rem] shrink-0 items-center justify-center rounded-full px-1.5 py-0.5 text-[11px] font-semibold tabular-nums leading-none ${
                  effectiveTab === 'contributors'
                    ? 'bg-primary/10 text-primary'
                    : 'bg-background/60 text-muted-foreground'
                }`}
              >
                {paidContributors.length}
              </span>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={effectiveTab === 'joined'}
              onClick={() => handleTabChange('joined')}
              className={`inline-flex min-w-0 flex-auto items-center justify-center gap-1 rounded-lg px-2 py-1.5 text-[11px] font-medium transition-all sm:flex-initial sm:gap-1.5 sm:px-3 sm:text-sm ${
                effectiveTab === 'joined'
                  ? 'bg-background text-foreground shadow-sm'
                  : 'text-muted-foreground hover:text-foreground'
              }`}
            >
              <span className="whitespace-nowrap">Joined · Not paid</span>
              <span
                className={`inline-flex min-w-[1.25rem] shrink-0 items-center justify-center rounded-full px-1.5 py-0.5 text-[11px] font-semibold tabular-nums leading-none ${
                  effectiveTab === 'joined'
                    ? 'bg-primary/10 text-primary'
                    : 'bg-background/60 text-muted-foreground'
                }`}
              >
                {joinedOnlyMembers.length}
              </span>
            </button>
          </div>
        )}
      </CardHeader>

      <CardContent className="p-0">
        {filteredMembers.length === 0 ? (
          <div className="flex flex-col items-center justify-center py-12 px-4 text-center">
            <div className="h-16 w-16 bg-muted/50 rounded-full flex items-center justify-center mb-4">
              {effectiveTab === 'joined' ? (
                <UserPlus className="h-7 w-7 text-muted-foreground/60" aria-hidden="true" />
              ) : (
                <Users className="h-8 w-8 text-muted-foreground/50" aria-hidden="true" />
              )}
            </div>
            {trimmedQuery ? (
              <>
                <h3 className="font-semibold text-lg text-foreground">
                  {effectiveTab === 'joined' ? 'No joined members found' : 'No contributors found'}
                </h3>
                <p className="text-muted-foreground text-sm max-w-xs mt-1">
                  {otherTabMatchCount > 0
                    ? `No matches in "${effectiveTab === 'joined' ? 'Joined · Not paid' : 'Contributors'}".`
                    : 'Try adjusting your search terms.'}
                </p>
                {otherTabMatchCount > 0 && (
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => handleTabChange(otherTab)}
                    className="mt-4 h-auto min-h-9 max-w-full gap-1.5 whitespace-normal rounded-xl py-2 text-center"
                  >
                    <span>
                      {otherTabMatchCount} {otherTabMatchCount === 1 ? 'match' : 'matches'} in &ldquo;{otherTabLabel}&rdquo; — View
                    </span>
                    <ArrowRight className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                  </Button>
                )}
              </>
            ) : paidContributors.length === 0 && joinedOnlyMembers.length > 0 && effectiveTab === 'contributors' ? (
              <>
                <h3 className="font-semibold text-lg text-foreground">No contributions yet</h3>
                <p className="text-muted-foreground text-sm max-w-xs mt-1">
                  Members have joined this group, but no one has contributed yet.
                </p>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => handleTabChange('joined')}
                  className="mt-4 h-auto min-h-9 max-w-full gap-1.5 whitespace-normal rounded-xl py-2 text-center"
                >
                  <UserPlus className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                  <span>Joined · Not paid ({joinedOnlyMembers.length})</span>
                </Button>
              </>
            ) : (
              <>
                <h3 className="font-semibold text-lg text-foreground">No contributors yet</h3>
                <p className="text-muted-foreground text-sm max-w-xs mt-1">
                  Be the first to contribute to this group!
                </p>
              </>
            )}
          </div>
        ) : (
          <>
          {trimmedQuery && otherTabMatchCount > 0 && (
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border/50 bg-muted/30 px-4 py-2.5 text-xs">
              <span className="text-muted-foreground">
                Also found in <span className="font-medium text-foreground">{otherTabLabel}</span>
              </span>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => handleTabChange(otherTab)}
                className="h-auto min-h-7 max-w-full gap-1 whitespace-normal rounded-lg bg-background px-2.5 py-1 text-left text-xs font-medium"
              >
                <span>
                  {otherTabMatchCount} {otherTabMatchCount === 1 ? 'match' : 'matches'} in &ldquo;{otherTabLabel}&rdquo; — View
                </span>
                <ArrowRight className="h-3 w-3 shrink-0" aria-hidden="true" />
              </Button>
            </div>
          )}
          <div className="divide-y divide-border/50">
            {visibleMembers.map((contributor) => {
              const isBankTransfer = contributor.join_method === 'bank_transfer';
              const totalContributed = Number(contributor.total_contributed || 0);
              const isJoinedOnly = totalContributed <= 0;
              const contributionCount = Number(contributor.contribution_count ?? 0);
              const name = getContributorDisplayName(contributor);
              const initials = name.substring(0, 2).toUpperCase();
              const hasVotingRights = Boolean((contributor as any).has_voting_rights);
              const timestampLabel = isJoinedOnly
                ? (() => {
                    const formatted = formatRowTimestamp(
                      (contributor as any).joined_at || (contributor as any).created_at
                    );
                    return formatted ? `Joined ${formatted}` : 'Joined';
                  })()
                : formatRowTimestamp(
                    (contributor as any).last_contribution_at || (contributor as any).joined_at
                  ) || '—';

              return (
                <div
                  key={contributor.id}
                  role="button"
                  tabIndex={0}
                  className="group flex items-center justify-between gap-2.5 px-3.5 py-3.5 sm:gap-3 sm:p-4 hover:bg-muted/30 transition-colors cursor-pointer relative overflow-hidden focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-primary/40"
                  onClick={() => {
                    setSelectedContributor(contributor);
                    setDialogOpen(true);
                  }}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      setSelectedContributor(contributor);
                      setDialogOpen(true);
                    }
                  }}
                >
                  {/* Hover Highlight Line */}
                  <div className="absolute left-0 top-0 bottom-0 w-1 bg-primary opacity-0 group-hover:opacity-100 transition-opacity" />

                  <div className="flex items-center gap-2.5 sm:gap-4 min-w-0 flex-1">
                    <Avatar className="h-9 w-9 sm:h-10 sm:w-10 shrink-0 border border-border/50 shadow-sm">
                      <AvatarImage src={contributor.profiles?.avatar_url} className="object-cover" />
                      <AvatarFallback className="bg-primary/5 text-primary font-medium text-xs">
                        {initials}
                      </AvatarFallback>
                    </Avatar>

                    <div className="min-w-0 space-y-1">
                      <div className="flex items-center gap-1.5">
                        <p className="font-medium text-sm truncate text-foreground">
                          {name}
                        </p>
                        {hasVotingRights && (
                          <ShieldCheck
                            className="h-3.5 w-3.5 shrink-0 text-emerald-500"
                            fill="currentColor"
                            fillOpacity={0.2}
                          />
                        )}
                      </div>

                      <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                        {isJoinedOnly ? (
                          <span className="flex items-center gap-1">
                            <UserPlus className="h-3 w-3 shrink-0" aria-hidden="true" />
                            <span>{contributor.join_method === 'link' ? 'Joined via link' : 'Joined group'}</span>
                          </span>
                        ) : (
                          <>
                            <span className="flex items-center gap-1">
                              {isBankTransfer ? (
                                <Landmark className="h-3 w-3 shrink-0" aria-hidden="true" />
                              ) : (
                                <Wallet className="h-3 w-3 shrink-0" aria-hidden="true" />
                              )}
                              <span>
                                {contributionCount} contribution{contributionCount !== 1 ? 's' : ''}
                              </span>
                            </span>
                            {isBankTransfer && !hasVotingRights && (
                              <Badge
                                variant="outline"
                                className="h-4 px-1 text-[10px] border-amber-500/30 text-amber-600 bg-amber-50 dark:bg-amber-900/10"
                              >
                                <Clock className="h-2.5 w-2.5 mr-1" /> Pending
                              </Badge>
                            )}
                          </>
                        )}
                      </div>
                    </div>
                  </div>

                  <div className="flex items-center gap-2 sm:gap-4 shrink-0">
                    <div className="text-right space-y-1">
                      {isJoinedOnly ? (
                        <div>
                          <span className="inline-flex items-center rounded-full border border-border/70 bg-muted/60 px-2.5 py-0.5 text-[11px] font-medium text-muted-foreground whitespace-nowrap">
                            Not contributed yet
                          </span>
                        </div>
                      ) : (
                        <p className="font-bold text-sm text-foreground tabular-nums">
                          ₦{totalContributed.toLocaleString()}
                        </p>
                      )}
                      <p className="text-[11px] sm:text-xs text-muted-foreground tabular-nums whitespace-nowrap">
                        {timestampLabel}
                      </p>
                    </div>
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon"
                      tabIndex={-1}
                      aria-hidden="true"
                      className="hidden sm:inline-flex h-8 w-8 opacity-0 group-hover:opacity-100 transition-all translate-x-2 group-hover:translate-x-0"
                    >
                      <ArrowRight className="h-4 w-4 text-muted-foreground" />
                    </Button>
                  </div>
                </div>
              );
            })}
          </div>
          {filteredMembers.length > MEMBERS_PAGE_SIZE && (
            <nav
              aria-label={effectiveTab === 'joined' ? 'Joined members pagination' : 'Contributors pagination'}
              className="flex flex-wrap items-center justify-between gap-2 border-t bg-muted/20 px-4 py-3 text-xs"
            >
              <span className="text-muted-foreground tabular-nums">
                Showing <strong className="font-semibold text-foreground">{pageStart + 1}–{pageEnd}</strong> of{' '}
                <strong className="font-semibold text-foreground">{filteredMembers.length}</strong>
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
                  <ChevronLeft className="h-3.5 w-3.5" aria-hidden="true" />
                  Prev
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
                  Next
                  <ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />
                </Button>
              </div>
            </nav>
          )}
          </>
        )}
      </CardContent>

      {selectedContributor && (() => {
        const liveContributor =
          contributors.find((c) => c.id === selectedContributor.id) ?? selectedContributor;
        return (
          <ContributionHistoryDialog
            open={dialogOpen}
            onOpenChange={setDialogOpen}
            contributorId={liveContributor.id}
            contributorName={getContributorDisplayName(liveContributor)}
            groupId={groupId}
            groupName={groupName}
            joinMethod={liveContributor.join_method ?? null}
            joinedAt={liveContributor.joined_at || liveContributor.created_at || null}
            totalContributed={Number(liveContributor.total_contributed || 0)}
          />
        );
      })()}
    </Card>
  );
}
