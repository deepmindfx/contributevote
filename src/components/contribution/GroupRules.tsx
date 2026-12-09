import { ExpandableDescription } from "./ExpandableDescription";

export type GroupRuleDetails = {
  description?: string | null;
  frequency?: string | null;
  contribution_amount?: number | null;
  end_date?: string | null;
  enable_voting_rights?: boolean | null;
  voting_threshold?: number | null;
};

export const groupRuleColumns = "description, frequency, contribution_amount, end_date, enable_voting_rights, voting_threshold";

export function GroupRules({
  group,
  showTitle = true,
  showDescription = true,
}: {
  group: GroupRuleDetails;
  showTitle?: boolean;
  showDescription?: boolean;
}) {
  const amount = Number(group.contribution_amount || 0);
  const schedule = group.frequency ? group.frequency.replace(/^./, (letter) => letter.toUpperCase()) : "Flexible";
  const deadline = group.end_date
    ? new Date(group.end_date).toLocaleDateString("en-NG", { day: "numeric", month: "short", year: "numeric" })
    : null;
  const threshold =
    group.voting_threshold && group.voting_threshold >= 50 && group.voting_threshold <= 100
      ? Math.round(group.voting_threshold)
      : 60;

  return (
    <section className="space-y-2 text-sm" aria-label="Group rules">
      {showTitle && <p className="font-semibold">Group rules</p>}
      {showDescription && group.description?.trim() && (
        <ExpandableDescription
          text={group.description}
          maxChars={160}
          maxLines={3}
          className="text-muted-foreground"
        />
      )}
      <dl className="space-y-2 text-muted-foreground">
        <div>
          <dt className="font-medium text-foreground">Contribution plan</dt>
          <dd>{schedule}{amount > 0 && ` · ₦${amount.toLocaleString("en-NG")} per member`}{deadline && ` · Ends ${deadline}`}</dd>
        </div>
        <div>
          <dt className="font-medium text-foreground">Refunds</dt>
          <dd>The creator can propose a refund. If at least 70% of eligible contributors vote and {threshold}% approve, funds are returned proportionally.</dd>
        </div>
        <div>
          <dt className="font-medium text-foreground">Withdrawals and voting</dt>
          <dd>
            {group.enable_voting_rights === false
              ? "The group creator can withdraw funds directly."
              : `Eligible contributors vote on withdrawals. At least 70% must participate and ${threshold}% of votes cast must approve within seven days.`}
          </dd>
          {group.enable_voting_rights !== false && (
            <dd className="mt-1">Confirmed wallet, card, and bank payments through CollectiPay grant voting rights. Outside bank transfers require an admin to verify and link the payment to a registered account.</dd>
          )}
          <dd className="mt-1">A platform fee may apply to group withdrawals. Charity groups are exempt.</dd>
        </div>
      </dl>
    </section>
  );
}
