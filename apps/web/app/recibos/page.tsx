import { redirect } from "next/navigation";
import { IncomeReceiptsWorkspace } from "../../components/crm/income-receipts-workspace";
import { contractAdvisorSession } from "../../lib/contract-advisor-server";
import "../crm/crm.css";

export const dynamic = "force-dynamic";
export const metadata = {
  title: "Recibos de ingreso | Jardines del Encanto",
  robots: { index: false, follow: false },
  referrer: "no-referrer",
};

export default async function IncomeReceiptsPage() {
  const session = await contractAdvisorSession();
  if (!session) redirect("/login");
  return <IncomeReceiptsWorkspace user={session.user} csrf={session.csrf_token} />;
}
