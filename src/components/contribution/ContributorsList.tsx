
import { useEffect, useState, useMemo } from 'react';
import { ContributorService } from '@/services/supabase/contributorService';
import { Card, CardHeader, CardContent, CardTitle } from '@/components/ui/card';
import { Avatar, AvatarFallback, AvatarImage } from '@/components/ui/avatar';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { 
  Users, 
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

export function ContributorsList({ groupId }: ContributorsListProps) {
  const [contributors, setContributors] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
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

  useEffect(() => {
    setPage(1);
    setSearchQuery('');
    loadContributors(true);
    
    const interval = setInterval(() => {
      loadContributors(false);
    }, 10000);
    
    return () => clearInterval(interval);
  }, [groupId]);

  const loadContributors = async (isInitialLoad = false) => {
    try {
      if (isInitialLoad) setLoading(true);
      else setRefreshing(true);

      const data = await ContributorService.getGroupContributors(groupId);
      setContributors(data);
      
      // Fetch group metadata on initial load only
      if (isInitialLoad) {
        const { supabase } = await import('@/integrations/supabase/client');
        const { data: groupData } = await supabase
          .from('contribution_groups')
          .select('name, target_amount, current_amount, category, privacy, frequency, account_number, bank_name')
          .eq('id', groupId)
          .single();
        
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
      console.error('Error loading contributors:', error);
    } finally {
      if (isInitialLoad) setLoading(false);
      else setRefreshing(false);
    }
  };

  const filteredContributors = useMemo(() => {
    if (!searchQuery) return contributors;
    const lowerQuery = searchQuery.toLowerCase();
    return contributors.filter(c => {
      const name = c.anonymous
        ? 'Anonymous'
        : c.contributor_name || c.metadata?.senderName || c.profiles?.name || 'Contributor';
      return name.toLowerCase().includes(lowerQuery);
    });
  }, [contributors, searchQuery]);

  const totalPages = Math.max(1, Math.ceil(filteredContributors.length / MEMBERS_PAGE_SIZE));
  const safePage = Math.min(page, totalPages);
  const pageStart = (safePage - 1) * MEMBERS_PAGE_SIZE;
  const pageEnd = Math.min(pageStart + MEMBERS_PAGE_SIZE, filteredContributors.length);
  const visibleContributors = filteredContributors.slice(pageStart, pageEnd);

  useEffect(() => {
    if (page > totalPages) setPage(totalPages);
  }, [page, totalPages]);

  const totalAmount = useMemo(() => {
    return contributors.reduce((sum, c) => sum + (c.total_contributed || 0), 0);
  }, [contributors]);

  const handleExportMembersPdf = () => {
    if (exportingPdf || contributors.length === 0) return;
    setExportingPdf(true);
    try {
      const members = contributors.map((c) => {
        const isBankTransfer = c.join_method === 'bank_transfer';
        const senderName = c.metadata?.senderName;
        const resolvedName = c.anonymous
          ? 'Anonymous'
          : c.contributor_name ||
            (isBankTransfer && senderName ? senderName : c.profiles?.name || 'Contributor');
        return {
          name: resolvedName,
          totalContributed: Number(c.total_contributed || 0),
          contributionCount: Number(c.contribution_count || 1),
          method: c.join_method || 'wallet',
          lastContributedAt: c.last_contribution_at || c.joined_at || null,
          hasVotingRights: Boolean(c.has_voting_rights),
          anonymous: Boolean(c.anonymous),
        };
      });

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
      <CardHeader className="border-b bg-muted/20 pb-4">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div>
            <CardTitle className="flex items-center gap-2 text-xl">
              <div className="p-2 bg-primary/10 rounded-xl">
                <Users className="h-5 w-5 text-primary" />
              </div>
              Contributors
              <Badge variant="secondary" className="ml-2 font-normal">
                {contributors.length}
              </Badge>
            </CardTitle>
            <div className="flex items-center gap-2 mt-2 text-sm text-muted-foreground">
              <TrendingUp className="h-4 w-4 text-emerald-500" />
              <span>Total Raised:</span>
              <span className="font-semibold text-foreground">₦{totalAmount.toLocaleString()}</span>
              {refreshing && <span className="text-xs animate-pulse ml-2 text-primary">Updating...</span>}
            </div>
          </div>

          <div className="flex items-center gap-2 w-full md:w-auto">
            <div className="relative min-w-0 flex-1 md:w-60">
              <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
              <Input 
                placeholder="Search contributors..." 
                value={searchQuery}
                onChange={(e) => {
                  setSearchQuery(e.target.value);
                  setPage(1);
                }}
                className="pl-9 bg-background/50 border-border/50 focus:bg-background transition-all"
              />
            </div>
            {contributors.length > 0 && (
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={exportingPdf}
                onClick={handleExportMembersPdf}
                title="Export combined group members PDF report"
                className="h-10 shrink-0 gap-1.5 rounded-xl bg-background px-3 font-semibold"
              >
                <Download className="h-4 w-4 text-primary" aria-hidden="true" />
                <span>{exportingPdf ? 'Exporting…' : 'Export PDF'}</span>
              </Button>
            )}
          </div>
        </div>
      </CardHeader>

      <CardContent className="p-0">
        {filteredContributors.length === 0 ? (
          <div className="flex flex-col items-center justify-center py-12 px-4 text-center">
            <div className="h-16 w-16 bg-muted/50 rounded-full flex items-center justify-center mb-4">
              <Users className="h-8 w-8 text-muted-foreground/50" />
            </div>
            <h3 className="font-semibold text-lg text-foreground">No contributors found</h3>
            <p className="text-muted-foreground text-sm max-w-xs mt-1">
              {searchQuery ? "Try adjusting your search terms." : "Be the first to contribute to this group!"}
            </p>
          </div>
        ) : (
          <>
          <div className="divide-y divide-border/50">
            {visibleContributors.map((contributor) => {
              const isBankTransfer = contributor.join_method === 'bank_transfer';
              const senderName = contributor.metadata?.senderName;
              const name = contributor.anonymous
                ? 'Anonymous'
                : contributor.contributor_name ||
                  (isBankTransfer && senderName ? senderName : contributor.profiles?.name || 'Contributor');
              const initials = name.substring(0, 2).toUpperCase();
              const hasVotingRights = (contributor as any).has_voting_rights;

              return (
                <div
                  key={contributor.id}
                  className="group flex items-center justify-between p-4 hover:bg-muted/30 transition-colors cursor-pointer relative overflow-hidden"
                  onClick={() => {
                    setSelectedContributor(contributor);
                    setDialogOpen(true);
                  }}
                >
                  {/* Hover Highlight Line */}
                  <div className="absolute left-0 top-0 bottom-0 w-1 bg-primary opacity-0 group-hover:opacity-100 transition-opacity" />

                  <div className="flex items-center gap-4 min-w-0">
                    <Avatar className="h-10 w-10 border border-border/50 shadow-sm">
                      <AvatarImage src={contributor.profiles?.avatar_url} className="object-cover" />
                      <AvatarFallback className="bg-primary/5 text-primary font-medium text-xs">
                        {initials}
                      </AvatarFallback>
                    </Avatar>
                    
                    <div className="min-w-0 space-y-1">
                      <div className="flex items-center gap-2">
                        <p className="font-medium text-sm truncate text-foreground">
                          {name}
                        </p>
                        {hasVotingRights && (
                          <ShieldCheck className="h-3.5 w-3.5 text-emerald-500" fill="currentColor" fillOpacity={0.2} />
                        )}
                      </div>
                      
                      <div className="flex items-center gap-2 text-xs text-muted-foreground">
                        <span className="flex items-center gap-1">
                          {isBankTransfer ? <Landmark className="h-3 w-3" /> : <Wallet className="h-3 w-3" />}
                          {contributor.contribution_count} contribution{contributor.contribution_count !== 1 ? 's' : ''}
                        </span>
                        {isBankTransfer && !hasVotingRights && (
                          <Badge variant="outline" className="h-4 px-1 text-[10px] border-amber-500/30 text-amber-600 bg-amber-50 dark:bg-amber-900/10">
                            <Clock className="h-2.5 w-2.5 mr-1" /> Pending
                          </Badge>
                        )}
                      </div>
                    </div>
                  </div>

                  <div className="flex items-center gap-4">
                    <div className="text-right">
                      <p className="font-bold text-sm text-foreground">
                        ₦{(contributor.total_contributed || 0).toLocaleString()}
                      </p>
                      <p className="text-xs text-muted-foreground tabular-nums">
                        {(() => {
                          const ts = (contributor as any).last_contribution_at || (contributor as any).joined_at;
                          const d = ts ? new Date(ts) : null;
                          if (!d || Number.isNaN(d.getTime())) return '—';
                          return `${d.toLocaleDateString('en-NG', { month: 'short', day: 'numeric' })} · ${d.toLocaleTimeString('en-NG', { hour: 'numeric', minute: '2-digit', hour12: true })}`;
                        })()}
                      </p>
                    </div>
                    <Button 
                      variant="ghost" 
                      size="icon" 
                      className="h-8 w-8 opacity-0 group-hover:opacity-100 transition-all translate-x-2 group-hover:translate-x-0"
                    >
                      <ArrowRight className="h-4 w-4 text-muted-foreground" />
                    </Button>
                  </div>
                </div>
              );
            })}
          </div>
          {filteredContributors.length > MEMBERS_PAGE_SIZE && (
            <nav
              aria-label="Contributors pagination"
              className="flex flex-wrap items-center justify-between gap-2 border-t bg-muted/20 px-4 py-3 text-xs"
            >
              <span className="text-muted-foreground tabular-nums">
                Showing <strong className="font-semibold text-foreground">{pageStart + 1}–{pageEnd}</strong> of{' '}
                <strong className="font-semibold text-foreground">{filteredContributors.length}</strong>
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

      {selectedContributor && (
        <ContributionHistoryDialog
          open={dialogOpen}
          onOpenChange={setDialogOpen}
          contributorId={selectedContributor.id}
          contributorName={
            selectedContributor.anonymous
              ? 'Anonymous'
              : selectedContributor.contributor_name ||
                (selectedContributor.join_method === 'bank_transfer' && selectedContributor.metadata?.senderName
                  ? selectedContributor.metadata.senderName
                  : selectedContributor.profiles?.name || 'Contributor')
          }
          groupId={groupId}
          groupName={groupName}
        />
      )}
    </Card>
  );
}
