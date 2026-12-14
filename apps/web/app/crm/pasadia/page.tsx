import { redirect } from "next/navigation";
import { contractAdvisorSession } from "../../../lib/contract-advisor-server";
import { PasadiaWorkspace } from "../../../components/crm/pasadia-workspace";
import "./pasadia.css";

export const dynamic = "force-dynamic";
export const metadata = { title: "Pasadía | CRM Jardines del Encanto", robots: { index: false, follow: false } };

export default async function PasadiaPage() {
  const session = await contractAdvisorSession();
  if (!session) redirect("/login");
  return <PasadiaWorkspace backHref={session.user.role === "admin" ? "/crm" : "/contratos"} />;
}
