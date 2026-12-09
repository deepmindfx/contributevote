import { useQuery } from "@tanstack/react-query";
import { ContributorService } from "@/services/supabase/contributorService";
import type { GroupShareContributor } from "@/components/contribution/groupShareImage";

/**
 * Fetches group contributors formatted cleanly for share cards & captions,
 * respecting anonymous preferences and sorting highest contributions first.
 */
export function useShareGroupContributors(groupId?: string, enabled = true) {
  return useQuery<GroupShareContributor[]>({
    queryKey: ["share-group-contributors", groupId],
    enabled: Boolean(groupId && enabled),
    staleTime: 15_000,
    queryFn: async () => {
      if (!groupId) return [];
      const rows = await ContributorService.getGroupContributors(groupId);
      return rows
        .map((contributor: any) => {
          const amount = Number(contributor.total_contributed || 0);
          const isBankTransfer = contributor.join_method === "bank_transfer";
          const senderName =
            typeof contributor.metadata?.senderName === "string"
              ? contributor.metadata.senderName.trim()
              : "";
          const name = contributor.anonymous
            ? "Anonymous"
            : isBankTransfer && senderName
              ? senderName
              : (contributor.profiles?.name || "Contributor").trim();
          return { name: name || "Contributor", amount };
        })
        .filter((item) => Number.isFinite(item.amount) && item.amount > 0)
        .sort((a, b) => b.amount - a.amount);
    },
  });
}
