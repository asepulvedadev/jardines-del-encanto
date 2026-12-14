export type SalesRequest = <T>(
  path: string,
  method?: string,
  payload?: unknown,
) => Promise<T>;
export type InstallmentInput = { due_date: string; amount: number };
export type SaleTerms = {
  agreed_price: number;
  initial_amount: number;
  initial_due_date: string;
  installments: InstallmentInput[];
};
export type Sale = Omit<SaleTerms, "installments" | "initial_amount" | "initial_due_date"> & {
  id: string;
  contact_id: string;
  block: string;
  lot: string;
  status: "reserved" | "purchased";
  initial_amount: number | null;
  initial_due_date: string | null;
  initial_paid: number;
  initial_balance: number | null;
  terms_pending?: boolean;
  opening_paid?: number;
  overdue_incomplete?: boolean;
  import_metadata?: {
    source_installment_count?: number | null;
    source_installment_amount?: number | null;
    source_contract_date?: string | null;
    source_last_payment_date?: string | null;
    contract_prepared_confirmed_by_owner?: boolean;
    owner_display_name?: string;
    source_cells?: Record<string, string | number | null>;
    issues?: string[];
  } | null;
  paid_total: number;
  balance: number;
  overdue_total: number;
  version: number;
  installments: (InstallmentInput & {
    id: string;
    paid_amount: number;
    balance: number;
    status: "pending" | "partial" | "paid" | "overdue";
  })[];
  payments: {
    id: string;
    amount: number;
    paid_on: string;
    kind: "initial" | "installment";
    installment_id: string | null;
    reference: string;
    created_at: string;
  }[];
  documents: {
    id: string;
    kind: "contract" | "receipt";
    filename: string;
    mime_type: string;
    size: number;
    payment_id: string | null;
    signed_on: string | null;
    created_at: string;
  }[];
  history: { id: string; body: string; created_at: string; actor_username?: string | null }[];
};
export type SalesData = {
  sales: Sale[];
  summary: {
    agreed_total: number;
    paid_total: number;
    balance: number;
    overdue_total: number;
    overdue_incomplete?: boolean;
  };
};

export type CustomerProfile = { display_name: string; notes: string };
export type CustomerDirectoryEntry = {
  contact: import("./types").Contact;
  profile?: CustomerProfile | null;
  owner_names?: string[];
  lots: { block: string; lot: string; status: "reserved" | "purchased" }[];
  summary: SalesData["summary"];
};
export type CustomerSummaryData = SalesData["summary"] & {
  customers: number;
  lots: number;
  reserved: number;
  purchased: number;
  pending_terms: number;
  missing_phone: number;
};
