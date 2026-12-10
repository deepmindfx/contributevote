import { supabase } from "@/integrations/supabase/client";

export type AdasheFrequency = "weekly" | "biweekly" | "monthly";
export type AdashePayoutOrderMode = "random_draw" | "join_order" | "voted_custom";
export type AdasheCircleStatus =
  | "forming"
  | "voting_schedule"
  | "active"
  | "paused"
  | "completed"
  | "cancelled";
export type AdasheMemberStatus = "pending_approval" | "active" | "removed" | "defaulted";
export type AdasheCycleStatus =
  | "upcoming"
  | "collecting"
  | "ready_for_payout"
  | "paid_out"
  | "refunded"
  | "cancelled";
export type AdasheProposalType =
  | "lock_schedule"
  | "swap_positions"
  | "extend_grace"
  | "pause_circle"
  | "resume_circle"
  | "replace_member"
  | "cancel_and_refund_cycle";
export type AdasheProposalStatus =
  | "pending"
  | "approved"
  | "rejected"
  | "expired"
  | "executed";

export interface AdasheCircle {
  group_id: string;
  member_limit: number;
  contribution_amount: number;
  pot_amount: number;
  frequency: AdasheFrequency;
  start_date: string;
  grace_period_hours: number;
  payout_order_mode: AdashePayoutOrderMode;
  circle_status: AdasheCircleStatus;
  current_cycle_number: number;
  schedule_locked_at: string | null;
  draw_seed: string | null;
  fee_percent_snapshot: number;
  fee_cap_snapshot: number;
  created_at: string;
  updated_at: string;
}

export interface AdasheMember {
  id: string;
  user_id: string;
  name: string;
  avatar?: string | null;
  status: AdasheMemberStatus;
  payout_position: number | null;
  has_received_payout: boolean;
  received_payout_at: string | null;
  approved_by: string | null;
  joined_at: string;
  is_creator: boolean;
}

export interface AdasheMyMembership {
  id: string;
  user_id: string;
  status: AdasheMemberStatus;
  payout_position: number | null;
  has_received_payout: boolean;
  is_creator: boolean;
  has_paid_current_cycle: boolean;
  can_vote: boolean;
}

export interface AdasheCycle {
  id: string;
  cycle_number: number;
  recipient_user_id: string;
  recipient_name: string | null;
  recipient_avatar?: string | null;
  expected_amount: number;
  collected_amount: number;
  paid_count: number;
  due_date: string;
  grace_ends_at: string;
  status: AdasheCycleStatus;
  payout_transaction_id: string | null;
  payout_reference_id?: string | null;
  paid_out_at: string | null;
  overdue_flagged_at?: string | null;
}

export interface AdasheCycleContribution {
  id: string;
  cycle_id: string;
  user_id: string;
  payer_name: string | null;
  payer_avatar?: string | null;
  amount: number;
  transaction_id: string;
  reference_id?: string | null;
  refund_transaction_id?: string | null;
  status: "paid" | "refunded";
  paid_at: string;
  refunded_at?: string | null;
}

export interface AdasheProposalVote {
  user_id: string;
  voter_name?: string | null;
  vote: boolean;
  voted_at: string;
}

export interface AdasheProposal {
  id: string;
  group_id?: string;
  group_name?: string | null;
  cycle_id: string | null;
  proposal_type: AdasheProposalType;
  proposed_by: string;
  proposer_name?: string | null;
  payload: Record<string, any>;
  reason: string | null;
  status: AdasheProposalStatus;
  eligible_voter_ids?: string[];
  total_eligible_voters: number;
  approval_threshold: number;
  voting_deadline: string;
  executed_at: string | null;
  created_at: string;
  votes_for: number;
  votes_against: number;
  my_vote: boolean | null;
  is_eligible?: boolean;
  can_vote?: boolean;
  contribution_amount?: number;
  member_limit?: number;
  circle_status?: AdasheCircleStatus;
  votes?: AdasheProposalVote[];
}

export interface AdasheAuditEvent {
  id: string;
  actor_user_id: string | null;
  actor_name?: string | null;
  event_type: string;
  summary: string;
  metadata: Record<string, any>;
  created_at: string;
}

export interface AdasheGroupSummary {
  id: string;
  name: string;
  description: string | null;
  creator_id: string;
  category: string;
  cover_image_url?: string | null;
  status?: string | null;
  archived?: boolean;
  current_amount: number;
  target_amount: number;
  voting_threshold?: number | null;
  created_at: string;
}

export interface AdasheCircleDetails {
  success: boolean;
  error?: string;
  group: AdasheGroupSummary;
  circle: AdasheCircle;
  members: AdasheMember[];
  cycles: AdasheCycle[];
  current_cycle_payments: AdasheCycleContribution[];
  proposals: AdasheProposal[];
  audit_events: AdasheAuditEvent[];
  my_membership: AdasheMyMembership | null;
}

export interface AdasheJoinPreview {
  group_id: string;
  name: string;
  description?: string | null;
  cover_image_url?: string | null;
  category?: string | null;
  creator_name?: string | null;
  contribution_amount: number;
  member_limit: number;
  pot_amount: number;
  active_member_count: number;
  spots_remaining: number;
  frequency: AdasheFrequency;
  start_date: string;
  grace_period_hours: number;
  payout_order_mode: AdashePayoutOrderMode;
  circle_status: AdasheCircleStatus;
  fee_percent_snapshot?: number;
  fee_cap_snapshot?: number;
  voting_threshold?: number;
  my_status?: AdasheMemberStatus | null;
  is_creator?: boolean;
  user_bvn_verified?: boolean;
  user_active_circles_count?: number;
}

export interface CreateAdasheCircleParams {
  name: string;
  description: string;
  category: string;
  contribution_amount: number;
  member_limit: number;
  frequency: AdasheFrequency;
  start_date: string;
  grace_period_hours: number;
  payout_order_mode: AdashePayoutOrderMode;
  voting_threshold: number;
  cover_image_url?: string | null;
  expected_fee: number;
  request_id: string;
  pin?: string | null;
}

export interface CreateAdasheCircleResult {
  success: boolean;
  group_id?: string;
  privacy?: string;
  group_type?: string;
  fee_charged?: number;
  free_remaining?: number;
  transaction_id?: string | null;
  pot_amount?: number;
  message?: string;
  error?: string;
  code?: string;
  required_amount?: number;
}

export interface PayAdasheCycleResult {
  success: boolean;
  error?: string;
  code?: string;
  transaction_id?: string;
  reference_id?: string;
  amount?: number;
  new_balance?: number;
  cycle_id?: string;
  cycle_number?: number;
  paid_count?: number;
  member_limit?: number;
  payout_triggered?: boolean;
  payout?: Record<string, any> | null;
  replayed?: boolean;
}

export interface AdasheActionResult {
  success: boolean;
  error?: string;
  message?: string;
  code?: string;
  proposal_id?: string;
  status?: string;
  circle_status?: AdasheCircleStatus;
  active_member_count?: number;
  member_limit?: number;
  executed?: boolean;
  [key: string]: any;
}

export interface MyAdasheProposalsResult {
  proposals: AdasheProposal[];
  pendingActionCount: number;
}

export function getAdasheMemberDisplayName(member?: { name?: string | null } | null): string {
  return member?.name?.trim() || "Circle Member";
}

export function formatAdasheFrequency(freq?: string | null): string {
  switch (freq) {
    case "weekly":
      return "Weekly";
    case "biweekly":
      return "Every 2 Weeks";
    case "monthly":
      return "Monthly";
    default:
      return "Monthly";
  }
}

export function formatAdasheFrequencyAdverb(freq?: string | null): string {
  switch (freq) {
    case "weekly":
      return "every week";
    case "biweekly":
      return "every 2 weeks";
    case "monthly":
      return "every month";
    default:
      return "each round";
  }
}

export function formatAdasheDuration(memberLimit: number, freq?: string | null): string {
  const n = Math.max(2, Number(memberLimit) || 2);
  switch (freq) {
    case "weekly":
      return `${n} ${n === 1 ? "week" : "weeks"}`;
    case "biweekly":
      return `${n * 2} weeks (${n} rounds)`;
    case "monthly":
      return `${n} ${n === 1 ? "month" : "months"}`;
    default:
      return `${n} rounds`;
  }
}

export function formatPayoutOrderMode(mode?: string | null): string {
  switch (mode) {
    case "random_draw":
      return "Fair Random Draw";
    case "join_order":
      return "First-Come First-Served";
    case "voted_custom":
      return "Group Votes on Order";
    default:
      return "Fair Random Draw";
  }
}

export function formatProposalTypeLabel(type?: string | null): string {
  switch (type) {
    case "lock_schedule":
      return "Approve Turn Order";
    case "swap_positions":
      return "Swap Turn";
    case "extend_grace":
      return "Extend Due Date";
    case "pause_circle":
      return "Pause Circle";
    case "resume_circle":
      return "Resume Circle";
    case "replace_member":
      return "Replace Member";
    case "cancel_and_refund_cycle":
      return "Cancel & Refund Round";
    default:
      return "Circle Vote";
  }
}

export const AdasheService = {
  async createAdasheCircle(params: CreateAdasheCircleParams): Promise<CreateAdasheCircleResult> {
    const { data, error } = await (supabase as any).rpc("create_adashe_circle", {
      p_name: params.name,
      p_description: params.description,
      p_contribution_amount: params.contribution_amount,
      p_member_limit: params.member_limit,
      p_frequency: params.frequency,
      p_start_date: params.start_date,
      p_grace_period_hours: params.grace_period_hours,
      p_payout_order_mode: params.payout_order_mode,
      p_category: params.category,
      p_voting_threshold: params.voting_threshold,
      p_cover_image_url: params.cover_image_url ?? null,
      p_expected_fee: params.expected_fee,
      p_request_id: params.request_id,
      p_pin: params.pin ?? null,
    });

    if (error) {
      throw new Error(error.message || "Couldn’t create your Adashe circle.");
    }
    return (data || { success: false, error: "Empty response from server." }) as CreateAdasheCircleResult;
  },

  async getAdasheCircleDetails(groupId: string): Promise<AdasheCircleDetails> {
    const { data, error } = await (supabase as any).rpc("get_adashe_circle_details", {
      p_group_id: groupId,
    });
    if (error) {
      throw new Error(error.message || "Couldn’t load this Adashe circle.");
    }
    const result = data as AdasheCircleDetails | null;
    if (!result?.success) {
      throw new Error(result?.error || "Couldn’t load this Adashe circle.");
    }
    return result;
  },

  async getAdasheJoinPreview(groupId: string): Promise<AdasheJoinPreview | null> {
    const { data, error } = await (supabase as any).rpc("get_adashe_join_preview", {
      p_group_id: groupId,
    });
    if (error) {
      return null;
    }
    const result = data as { success?: boolean; preview?: AdasheJoinPreview } | null;
    if (!result?.success || !result.preview) {
      return null;
    }
    return result.preview;
  },

  async requestJoinAdasheCircle(groupId: string): Promise<AdasheActionResult> {
    const { data, error } = await (supabase as any).rpc("request_join_adashe_circle", {
      p_group_id: groupId,
    });
    if (error) {
      throw new Error(error.message || "Couldn’t send your join request.");
    }
    return (data || { success: false, error: "Couldn’t send your join request." }) as AdasheActionResult;
  },

  async reviewAdasheJoinRequest(
    groupId: string,
    memberUserId: string,
    approve: boolean
  ): Promise<AdasheActionResult> {
    const { data, error } = await (supabase as any).rpc("review_adashe_join_request", {
      p_group_id: groupId,
      p_member_user_id: memberUserId,
      p_approve: approve,
    });
    if (error) {
      throw new Error(error.message || "Couldn’t update this join request.");
    }
    return (data || { success: false, error: "Couldn’t update this join request." }) as AdasheActionResult;
  },

  async leaveOrRemoveAdasheMember(
    groupId: string,
    memberUserId: string
  ): Promise<AdasheActionResult> {
    const { data, error } = await (supabase as any).rpc("leave_or_remove_adashe_member", {
      p_group_id: groupId,
      p_member_user_id: memberUserId,
    });
    if (error) {
      throw new Error(error.message || "Couldn’t update circle membership.");
    }
    return (data || { success: false, error: "Couldn’t update circle membership." }) as AdasheActionResult;
  },

  async activateAdasheCircle(
    groupId: string,
    proposedOrder?: string[] | null
  ): Promise<AdasheActionResult> {
    const { data, error } = await (supabase as any).rpc("activate_adashe_circle", {
      p_group_id: groupId,
      p_proposed_order: proposedOrder && proposedOrder.length > 0 ? proposedOrder : null,
    });
    if (error) {
      throw new Error(error.message || "Couldn’t start the circle.");
    }
    return (data || { success: false, error: "Couldn’t start the circle." }) as AdasheActionResult;
  },

  async payAdasheCycleContribution(
    groupId: string,
    cycleId: string,
    pin: string,
    attemptId?: string
  ): Promise<PayAdasheCycleResult> {
    const idempotencyKey = attemptId || crypto.randomUUID();
    const { data, error } = await (supabase as any).rpc("pay_adashe_cycle_contribution", {
      p_group_id: groupId,
      p_cycle_id: cycleId,
      p_pin: pin,
      p_attempt_id: idempotencyKey,
    });
    if (error) {
      throw new Error(error.message || "Couldn’t complete your round payment.");
    }
    return (data || { success: false, error: "Couldn’t complete your round payment." }) as PayAdasheCycleResult;
  },

  async createAdasheProposal(
    groupId: string,
    proposalType: AdasheProposalType,
    payload: Record<string, any> = {},
    reason?: string | null,
    pin?: string | null
  ): Promise<AdasheActionResult> {
    const { data, error } = await (supabase as any).rpc("create_adashe_proposal", {
      p_group_id: groupId,
      p_proposal_type: proposalType,
      p_payload: payload,
      p_reason: reason ?? null,
      p_pin: pin ?? null,
    });
    if (error) {
      throw new Error(error.message || "Couldn’t submit this proposal.");
    }
    return (data || { success: false, error: "Couldn’t submit this proposal." }) as AdasheActionResult;
  },

  async voteAdasheProposal(proposalId: string, approve: boolean): Promise<AdasheActionResult> {
    const { data, error } = await (supabase as any).rpc("vote_adashe_proposal", {
      p_proposal_id: proposalId,
      p_approve: approve,
    });
    if (error) {
      throw new Error(error.message || "Couldn’t record your vote.");
    }
    return (data || { success: false, error: "Couldn’t record your vote." }) as AdasheActionResult;
  },

  async getMyAdasheProposals(): Promise<MyAdasheProposalsResult> {
    const { data, error } = await (supabase as any).rpc("get_my_adashe_proposals");
    if (error) {
      console.warn("Could not fetch Adashe proposals:", error.message);
      return { proposals: [], pendingActionCount: 0 };
    }
    const result = data as {
      success?: boolean;
      proposals?: AdasheProposal[];
      pending_action_count?: number;
    } | null;
    const proposals = Array.isArray(result?.proposals) ? result.proposals : [];
    const pendingActionCount = Number(result?.pending_action_count ?? 0);
    return { proposals, pendingActionCount };
  },

  async getAdasheCirclesSummary(groupIds: string[]): Promise<Record<string, AdasheCircle>> {
    if (!groupIds.length) return {};
    const { data, error } = await (supabase as any)
      .from("adashe_circles")
      .select("*")
      .in("group_id", groupIds);
    if (error || !Array.isArray(data)) return {};
    const map: Record<string, AdasheCircle> = {};
    for (const row of data as AdasheCircle[]) {
      if (row?.group_id) map[row.group_id] = row;
    }
    return map;
  },
};
