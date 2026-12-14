import { eventMoney, pasadia, type PasadiaCoupon } from "../lib/pasadia";

export function PasadiaPaymentBadge({ paid }: { paid: boolean }) {
  return <span className={`pasadia-status ${paid ? "is-paid" : "is-pending"}`}>{paid ? "Pagado" : "Por pagar"}</span>;
}

export function PasadiaCouponDetails({ coupon }: { coupon: PasadiaCoupon }) {
  return <>
    <PasadiaPaymentBadge paid={coupon.paid} />
    <p>{pasadia.dateLabel} · {pasadia.place}</p>
    <dl>
      <div><dt>Con transporte</dt><dd>{coupon.with_transport} × {eventMoney(pasadia.withTransport)}</dd></div>
      <div><dt>Sin transporte</dt><dd>{coupon.without_transport} × {eventMoney(pasadia.withoutTransport)}</dd></div>
      <div><dt>Total del pasadía</dt><dd><strong>{eventMoney(coupon.total)} COP</strong></dd></div>
    </dl>
    <p>{coupon.paid ? "El equipo registró el pago del pasadía." : "Este cupón no acredita un pago. El equipo actualizará el estado cuando confirme que lo recibió."}</p>
  </>;
}
