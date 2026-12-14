import { monthlySchedule } from "./sales-model";

export const CONTRACT_INSTALLMENT_OPTIONS = Array.from({ length: 24 }, (_, index) => index + 1);

export function isContractInstallmentCount(count: number) {
  return Number.isSafeInteger(count) && count >= 1 && count <= CONTRACT_INSTALLMENT_OPTIONS.length;
}

export function contractPlan(
  listPrice: number,
  discount: number,
  count: number,
  firstDate: string,
  reservationAmount = 500000,
  initialAmount?: number,
) {
  if (
    !Number.isSafeInteger(listPrice) ||
    listPrice <= 0 ||
    listPrice > 1_000_000_000_000 ||
    !Number.isSafeInteger(discount) ||
    discount < 0 ||
    discount >= listPrice ||
    !isContractInstallmentCount(count)
  )
    throw new Error(
      "Revisa el precio, el descuento y el plazo de 1 a 24 cuotas.",
    );
  const agreed_price = listPrice - discount;
  const initial_amount = initialAmount ?? Math.floor((agreed_price * 30 + 50) / 100);
  if (
    !Number.isSafeInteger(initial_amount) ||
    initial_amount <= 0 ||
    agreed_price - initial_amount < count
  )
    throw new Error(
      "La inicial debe ser positiva y dejar al menos 1 COP por cuota financiada.",
    );
  if (
    !Number.isSafeInteger(reservationAmount) ||
    reservationAmount < 0 ||
    reservationAmount > initial_amount
  )
    throw new Error(
      "La separación no puede ser negativa ni superar la inicial acordada.",
    );
  const financed_amount = agreed_price - initial_amount;
  const base = Math.floor(financed_amount / count);
  const installments = monthlySchedule(financed_amount, count, firstDate).map(
    (row, index) => ({
      ...row,
      amount: index < count - 1 ? base : financed_amount - base * (count - 1),
    }),
  );
  return {
    list_price: listPrice,
    discount,
    agreed_price,
    initial_amount,
    reservation_amount: reservationAmount,
    remaining_initial: initial_amount - reservationAmount,
    financed_amount,
    installments,
  };
}
export type ContractPlan = ReturnType<typeof contractPlan>;
