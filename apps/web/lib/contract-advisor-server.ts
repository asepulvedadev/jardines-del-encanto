import "server-only";
import { cookies } from "next/headers";

// This endpoint never grants access to the global CRM workspace.
export async function contractAdvisorSession() {
  const jar = await cookies();
  const token =
    jar.get("__Host-jardines_session") ?? jar.get("jardines_session");
  if (!token) return null;
  const base = process.env.API_BASE_URL;
  if (!base) throw new Error("CRM service is not configured");
  const response = await fetch(`${base}/crm/advisor-contracts/session`, {
    headers: { Cookie: `${token.name}=${token.value}` },
    cache: "no-store",
    signal: AbortSignal.timeout(8000),
  });
  if (response.status === 401 || response.status === 403) return null;
  if (!response.ok) throw new Error("Contract advisor service is unavailable");
  return response.json() as Promise<{
    user: { username: string; role: "admin" | "contracts_advisor" };
    csrf_token: string;
  }>;
}
