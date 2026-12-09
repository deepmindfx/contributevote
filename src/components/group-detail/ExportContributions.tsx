import { Button } from "@/components/ui/button";
import { Download } from "lucide-react";
import { Contribution } from "@/services/localStorage";
import { PDFGenerator } from "@/utils/pdfGenerator";

interface ExportContributionsProps {
  contribution: Contribution;
}

const ExportContributions = ({ contribution }: ExportContributionsProps) => {
  const generatePDF = () => {
    const rawContributors = contribution.contributors || [];
    const members = rawContributors.map((contributor: any) => ({
      name: contributor.anonymous ? "Anonymous" : contributor.name || "Contributor",
      totalContributed: Number(contributor.amount || 0),
      contributionCount: 1,
      method: contributor.paymentMethod || contributor.payment_method || "wallet",
      lastContributedAt: contributor.date || contributor.created_at || null,
      anonymous: Boolean(contributor.anonymous),
    }));

    PDFGenerator.generateGroupMembersReport({
      groupId: contribution.id,
      groupName: contribution.name,
      category: (contribution as any).category ?? null,
      privacy: (contribution as any).privacy ?? null,
      frequency: contribution.frequency ?? null,
      targetAmount: Number(contribution.targetAmount || 0),
      currentAmount: Number(contribution.currentAmount || 0),
      bankName: (contribution as any).bankName || (contribution as any).accountDetails?.bankName || null,
      accountNumber:
        (contribution as any).accountNumber || (contribution as any).accountDetails?.accountNumber || null,
      members,
    });
  };

  return (
    <Button onClick={generatePDF} variant="outline" size="sm" className="gap-1.5 rounded-xl font-semibold">
      <Download className="h-4 w-4 text-primary" aria-hidden="true" />
      Export PDF
    </Button>
  );
};

export default ExportContributions;
