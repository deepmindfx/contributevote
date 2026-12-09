import { useQuery } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { useSupabaseUser } from "@/contexts/SupabaseUserContext";
import { ContributorService } from "@/services/supabase/contributorService";
import { cleanPartyName } from "@/utils/transactionDisplay";
import type { GroupShareContributor } from "@/components/contribution/groupShareImage";

async function fetchPublicGroupContributors(groupId: string): Promise<GroupShareContributor[]> {
  try {
    const { data, error } = await (supabase as any).rpc("get_public_group_contributors", {
      p_group_id: groupId,
    });
    if (error || !Array.isArray(data)) return [];
    return data
      .map((row: any) => {
        const rawName = typeof row.contributor_name === "string" ? row.contributor_name.trim() : "";
        const isAnon = rawName.toLowerCase() === "anonymous";
        const name = isAnon ? "Anonymous" : cleanPartyName(rawName) || "Contributor";
        return {
          name,
          amount: Number(row.total_contributed || 0),
        };
      })
      .filter((item) => Number.isFinite(item.amount) && item.amount > 0)
      .sort((a, b) => b.amount - a.amount);
  } catch {
    return [];
  }
}

/**
 * Fetches group contributors formatted cleanly for share cards, captions, and public group stats.
 * Waits for auth hydration to avoid double-fetching or flashing empty state, scopes cache keys
 * by user ID, and respects anonymous flags & platform-name filtering.
 */
export function useShareGroupContributors(groupId?: string, enabled = true) {
  const { user, isAuthenticated, loading: authLoading } = useSupabaseUser();
  const userScope = isAuthenticated && user?.id ? user.id : "guest";
  const shouldFetch = Boolean(groupId && enabled && !authLoading);

  const query = useQuery<GroupShareContributor[]>({
    queryKey: ["share-group-contributors", groupId, userScope],
    enabled: shouldFetch,
    staleTime: 15_000,
    queryFn: async () => {
      if (!groupId) return [];

      if (isAuthenticated && user?.id) {
        try {
          const rows = await ContributorService.getGroupContributors(groupId);
          const mapped = rows
            .map((contributor: any) => {
              const amount = Number(contributor.total_contributed || 0);
              const isBankTransfer = contributor.join_method === "bank_transfer";
              const senderName = cleanPartyName(contributor.metadata?.senderName);
              const profileName = cleanPartyName(contributor.profiles?.name);
              const name = contributor.anonymous
                ? "Anonymous"
                : isBankTransfer && senderName
                  ? senderName
                  : profileName || "Contributor";
              return { name, amount };
            })
            .filter((item) => Number.isFinite(item.amount) && item.amount > 0)
            .sort((a, b) => b.amount - a.amount);

          if (mapped.length > 0) return mapped;
        } catch {
          // Fall through cleanly to the public RPC fallback for non-members viewing public pools.
        }
      }

      return fetchPublicGroupContributors(groupId);
    },
  });

  // Treat auth hydration while enabled as loading so share UIs don't flash "No contributions"
  // or render a contributor-less PNG before the query runs.
  const isResolving = Boolean(groupId && enabled) && (authLoading || query.isLoading);

  return {
    ...query,
    isLoading: isResolving,
  };
}
