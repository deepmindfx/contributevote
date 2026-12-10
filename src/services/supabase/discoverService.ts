import { supabase } from '@/integrations/supabase/client';

export interface DiscoverFilters {
  category?: string;
  minAmount?: number;
  maxAmount?: number;
  frequency?: string;
  status?: string;
  progress?: 'low' | 'medium' | 'high' | 'complete';
  search?: string;
  verifiedOnly?: boolean;
  spotlightOnly?: boolean;
}

export type SortOption = 'newest' | 'most_funded' | 'most_contributors' | 'ending_soon' | 'alphabetical';

type PublicCreatorInfo = {
  group_id: string;
  creator_name: string;
  creator_avatar: string | null;
  is_verified_organizer: boolean;
  organizer_badge_label: string | null;
  contributor_count: number;
};

async function attachPublicCreatorInfo(groups: any[]): Promise<any[]> {
  if (!groups || groups.length === 0) return groups;
  const ids = groups.map((g) => g.id).filter(Boolean);
  if (ids.length === 0) return groups;

  try {
    const { data, error } = await (supabase as any).rpc('get_public_group_creators', {
      p_group_ids: ids,
    });
    if (error || !Array.isArray(data)) return groups;

    const byGroupId = new Map<string, PublicCreatorInfo>();
    for (const row of data as PublicCreatorInfo[]) {
      if (row?.group_id) byGroupId.set(row.group_id, row);
    }

    return groups.map((group) => {
      const info = byGroupId.get(group.id);
      if (!info) return group;
      return {
        ...group,
        creator: {
          name: info.creator_name,
          avatar: info.creator_avatar,
          is_verified_organizer: info.is_verified_organizer,
          organizer_badge_label: info.organizer_badge_label,
        },
        contributors: [{ count: info.contributor_count }],
      };
    });
  } catch {
    return groups;
  }
}

export const DiscoverService = {
  /**
   * Get public groups with filters, sorting, and pagination
   */
  async getPublicGroups(
    filters: DiscoverFilters = {},
    sortBy: SortOption = 'newest',
    page: number = 1,
    limit: number = 12
  ) {
    try {
      let query = (supabase as any)
        .from('contribution_groups')
        .select('*', { count: 'exact' })
        .eq('privacy', 'public')
        .eq('group_type', 'standard')
        .not('archived', 'is', true)
        .not('privacy', 'is', null);

      // Apply filters
      if (filters.category && filters.category !== 'all') {
        query = query.eq('category', filters.category);
      }

      if (filters.minAmount) {
        query = query.gte('target_amount', filters.minAmount);
      }

      if (filters.maxAmount) {
        query = query.lte('target_amount', filters.maxAmount);
      }

      if (filters.frequency && filters.frequency !== 'all') {
        query = query.eq('frequency', filters.frequency);
      }

      if (filters.status && filters.status !== 'all') {
        query = query.eq('status', filters.status);
      }

      if (filters.search) {
        const safeSearch = filters.search.replace(/[,()\\]/g, ' ').replace(/\s+/g, ' ').trim();
        if (safeSearch) {
          query = query.or(
            `name.ilike.%${safeSearch}%,description.ilike.%${safeSearch}%,spotlight_label.ilike.%${safeSearch}%`
          );
        }
      }

      if (filters.verifiedOnly) {
        query = query.eq('is_verified', true);
      }

      if (filters.spotlightOnly) {
        query = query.or('is_pinned.eq.true,spotlight_label.not.is.null');
      }

      // Always keep Admin Pinned ("Most Needed" / Spotlight) & Verified groups elevated at the top!
      query = query
        .order('is_pinned', { ascending: false })
        .order('featured_priority', { ascending: false })
        .order('is_verified', { ascending: false });

      // Apply user-chosen secondary sorting
      switch (sortBy) {
        case 'newest':
          query = query.order('created_at', { ascending: false });
          break;
        case 'most_funded':
          query = query.order('current_amount', { ascending: false });
          break;
        case 'ending_soon':
          query = query.order('end_date', { ascending: true, nullsFirst: false });
          break;
        case 'alphabetical':
          query = query.order('name', { ascending: true });
          break;
        default:
          query = query.order('created_at', { ascending: false });
      }

      // Apply pagination
      const from = (page - 1) * limit;
      const to = from + limit - 1;
      const { data, error, count } = await query.range(from, to);

      if (error) throw error;

      // Filter by progress if specified
      let filteredData = await attachPublicCreatorInfo(data || []);
      if (sortBy === 'most_contributors') {
        filteredData = [...filteredData].sort((a, b) => {
          const ac = Array.isArray(a.contributors) ? Number(a.contributors[0]?.count ?? 0) : 0;
          const bc = Array.isArray(b.contributors) ? Number(b.contributors[0]?.count ?? 0) : 0;
          return bc - ac;
        });
      }
      if (filters.progress) {
        filteredData = filteredData.filter(group => {
          const progress = group.target_amount > 0 
            ? (group.current_amount / group.target_amount) * 100 
            : 0;
          
          switch (filters.progress) {
            case 'low':
              return progress < 25;
            case 'medium':
              return progress >= 25 && progress < 75;
            case 'high':
              return progress >= 75 && progress < 100;
            case 'complete':
              return progress >= 100;
            default:
              return true;
          }
        });
      }

      return {
        groups: filteredData,
        total: count || 0,
        page,
        totalPages: Math.ceil((count || 0) / limit),
        hasMore: (count || 0) > page * limit
      };
    } catch (error) {
      console.error('Error fetching public groups:', error);
      throw error;
    }
  },

  /**
   * Get group statistics for the marketplace
   */
  async getMarketplaceStats() {
    try {
      const { data, error } = await (supabase as any)
        .from('contribution_groups')
        .select('current_amount, target_amount, status')
        .eq('privacy', 'public')
        .eq('group_type', 'standard')
        .not('archived', 'is', true);

      if (error) throw error;

      const rows = (data || []) as Array<{ current_amount?: number | null; target_amount?: number | null; status?: string | null }>;
      const totalGroups = rows.length;
      const totalFunded = rows.reduce((sum, g) => sum + (g.current_amount || 0), 0);
      const activeGroups = rows.filter((g) => g.status === 'active').length;
      const completedGroups = rows.filter((g) =>
        (g.current_amount || 0) >= (g.target_amount || 0) && (g.target_amount || 0) > 0
      ).length;

      return {
        totalGroups,
        totalFunded,
        activeGroups,
        completedGroups
      };
    } catch (error) {
      console.error('Error fetching marketplace stats:', error);
      return {
        totalGroups: 0,
        totalFunded: 0,
        activeGroups: 0,
        completedGroups: 0
      };
    }
  },

  /**
   * Get trending groups (most activity in last 7 days)
   */
  async getTrendingGroups(limit: number = 6) {
    try {
      const sevenDaysAgo = new Date();
      sevenDaysAgo.setDate(sevenDaysAgo.getDate() - 7);

      const { data, error } = await (supabase as any)
        .from('contribution_groups')
        .select('*')
        .eq('privacy', 'public')
        .eq('group_type', 'standard')
        .not('archived', 'is', true)
        .gte('updated_at', sevenDaysAgo.toISOString())
        .order('updated_at', { ascending: false })
        .limit(limit);

      if (error) throw error;
      return attachPublicCreatorInfo(data || []);
    } catch (error) {
      console.error('Error fetching trending groups:', error);
      return [];
    }
  },

  /**
   * Get featured groups (high progress, active)
   */
  async getFeaturedGroups(limit: number = 6) {
    try {
      const { data, error } = await (supabase as any)
        .from('contribution_groups')
        .select('*')
        .eq('privacy', 'public')
        .eq('group_type', 'standard')
        .not('archived', 'is', true)
        .eq('status', 'active')
        .order('current_amount', { ascending: false })
        .limit(limit);

      if (error) throw error;
      return attachPublicCreatorInfo(data || []);
    } catch (error) {
      console.error('Error fetching featured groups:', error);
      return [];
    }
  },

  /**
   * Get categories with group counts
   */
  async getCategoriesWithCounts() {
    try {
      const { data, error } = await (supabase as any)
        .from('contribution_groups')
        .select('category')
        .eq('privacy', 'public')
        .eq('group_type', 'standard')
        .not('archived', 'is', true);

      if (error) throw error;

      // Count groups per category
      const categoryCounts: Record<string, number> = {};
      ((data || []) as Array<{ category?: string | null }>).forEach((group) => {
        if (group.category) {
          categoryCounts[group.category] = (categoryCounts[group.category] || 0) + 1;
        }
      });

      return categoryCounts;
    } catch (error) {
      console.error('Error fetching category counts:', error);
      return {};
    }
  }
};
