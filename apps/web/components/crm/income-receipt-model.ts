export const incomeReceiptsApi = "/api/crm/advisor-contracts/receipts";
export const receiptIdPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const receiptMethods = {
  cash: "Efectivo",
  transfer: "Transferencia",
  check: "Cheque",
} as const;

export type ReceiptMethod = keyof typeof receiptMethods;

export type IncomeReceipt = {
  id: string;
  number: number | string;
  city: string;
  paid_on: string;
  amount: number;
  payer_name: string;
  payer_document: string;
  phone: string;
  concept: string;
  method: ReceiptMethod;
  reference: string | null;
  bank: string | null;
  approved_by: string | null;
  accounted_by: string | null;
  prepared_by: string;
  amount_words?: string;
  linked_at: string | null;
  sale_id: string | null;
};

export type ContractInitialReceipt = Pick<
  IncomeReceipt,
  "id" | "number" | "amount" | "paid_on" | "payer_name" | "payer_document" | "phone"
>;

export const receiptPdfHref = (id: string) =>
  `${incomeReceiptsApi}/${encodeURIComponent(id)}/pdf`;

export const receiptIsLinked = (receipt: IncomeReceipt) =>
  Boolean(receipt.linked_at || receipt.sale_id);
