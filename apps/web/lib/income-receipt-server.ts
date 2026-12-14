import "server-only";
import { cookies } from "next/headers";
import {
  receiptIdPattern,
  receiptIsLinked,
} from "../components/crm/income-receipt-model";
import type {
  ContractInitialReceipt,
  IncomeReceipt,
} from "../components/crm/income-receipt-model";

type ReceiptSelection =
  | { receipt: ContractInitialReceipt; error?: never }
  | { receipt?: never; error: string };

export async function contractInitialReceipt(
  selected: string | string[],
): Promise<ReceiptSelection> {
  const unavailable = "Este recibo no está disponible para crear un contrato.";
  if (typeof selected !== "string" || !receiptIdPattern.test(selected))
    return { error: unavailable };
  const jar = await cookies();
  const token =
    jar.get("__Host-jardines_session") ?? jar.get("jardines_session");
  const base = process.env.API_BASE_URL;
  if (!token) return { error: unavailable };
  try {
    if (!base) throw new Error("Missing API base");
    const response = await fetch(
      `${base}/crm/advisor-contracts/receipts/${selected}`,
      {
        headers: { Cookie: `${token.name}=${token.value}` },
        cache: "no-store",
        redirect: "error",
        signal: AbortSignal.timeout(8000),
      },
    );
    if ([401, 403, 404].includes(response.status))
      return { error: unavailable };
    if (!response.ok) throw new Error("Receipt fetch failed");
    const receipt = (await response.json()) as IncomeReceipt;
    if (
      receipt.id?.toLowerCase() !== selected.toLowerCase() ||
      !Number.isSafeInteger(receipt.amount) ||
      receipt.amount <= 0 ||
      typeof receipt.payer_name !== "string" ||
      typeof receipt.payer_document !== "string" ||
      typeof receipt.phone !== "string" ||
      typeof receipt.paid_on !== "string"
    )
      throw new Error("Invalid receipt response");
    if (receiptIsLinked(receipt))
      return { error: "Este recibo ya está vinculado a un contrato." };
    const { id, number, amount, paid_on, payer_name, payer_document, phone } =
      receipt;
    return {
      receipt: { id, number, amount, paid_on, payer_name, payer_document, phone },
    };
  } catch {
    return {
      error: "No pudimos verificar el recibo. Vuelve a Recibos e intenta de nuevo.",
    };
  }
}
