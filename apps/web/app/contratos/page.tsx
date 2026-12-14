import { redirect } from "next/navigation";
import { contractAdvisorSession } from "../../lib/contract-advisor-server";
import { contractInitialReceipt } from "../../lib/income-receipt-server";
import { ContractAdvisorWorkspace } from "../../components/crm/contract-advisor-workspace";
import "../crm/crm.css";

export const dynamic = "force-dynamic";
export const metadata = {
  title: "Contratos | Jardines del Encanto",
  robots: { index: false, follow: false },
  referrer: "no-referrer",
};

export default async function ContractsPage({
  searchParams,
}: {
  searchParams: Promise<{ recibo?: string | string[] }>;
}) {
  const session = await contractAdvisorSession();
  if (!session) redirect("/login");
  const { recibo } = await searchParams;
  const selection = recibo === undefined ? undefined : await contractInitialReceipt(recibo);
  return (
    <ContractAdvisorWorkspace
      key={selection?.receipt?.id ?? selection?.error ?? "standalone"}
      user={session.user}
      csrf={session.csrf_token}
      initialReceipt={selection?.receipt}
      receiptError={selection?.error}
    />
  );
}
