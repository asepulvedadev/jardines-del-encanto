"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import { PasadiaCouponDetails } from "./pasadia-coupon";
import { couponCodePattern, eventMoney, isPasadiaCoupon, pasadia, pasadiaTotal, type PasadiaCoupon } from "../lib/pasadia";
import { whatsappLink } from "../lib/project";

const initial = { name: "", phone: "", withTransport: 0, withoutTransport: 1, consent: false };

export function PasadiaPublicRegistration({ canRegister }: { canRegister: boolean }) {
  const [fields, setFields] = useState(initial);
  const [coupon, setCoupon] = useState<PasadiaCoupon | null>(null);
  const [existingCode, setExistingCode] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [checkingLink, setCheckingLink] = useState(true);
  const checkedLink = useRef(false);
  const busyRef = useRef(false);
  const requestId = useRef("");
  const statusHeading = useRef<HTMLHeadingElement>(null);
  const quantity = fields.withTransport + fields.withoutTransport;

  function edit(patch: Partial<typeof initial>) {
    requestId.current = "";
    setFields(current => ({ ...current, ...patch }));
  }

  async function request(action: "register" | "status", data: object) {
    if (busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    setError("");
    try {
      const response = await fetch(`/api/landing/pasadia/${action}`, {
        method: "POST", headers: { "Content-Type": "application/json" },
        credentials: "omit", cache: "no-store", body: JSON.stringify(data),
        signal: AbortSignal.timeout(12000),
      });
      if (response.status === 429) return setError("Hay varios intentos recientes. Espera unos minutos y vuelve a intentarlo.");
      if (response.status === 404) return setError("No encontramos ese cupón. Revisa el código o consulta al equipo.");
      if (response.status === 409) return setError("No pudimos crear otra inscripción. Si ya tienes un cupón, consulta su estado con tu código; si no, contacta al equipo.");
      if (response.status === 422) return setError("Revisa el celular colombiano, la cantidad de asistentes y tu autorización.");
      if (!response.ok) throw new Error();
      const payload: unknown = await response.json();
      if (!isPasadiaCoupon(payload)) throw new Error();
      setCoupon(payload);
      if (action === "register") setFields(initial);
      setExistingCode(payload.code);
      window.history.replaceState(null, "", `/pasadia#${payload.code}`);
    } catch {
      setError("No pudimos confirmar la operación. Intenta de nuevo con los mismos datos.");
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  }

  useEffect(() => {
    if (checkedLink.current) return;
    checkedLink.current = true;
    const code = window.location.hash.slice(1);
    async function checkLink() {
      if (couponCodePattern.test(code)) {
        setExistingCode(code);
        await request("status", { code });
      }
      setCheckingLink(false);
    }
    void checkLink();
  }, []);

  useEffect(() => { if (coupon) statusHeading.current?.focus(); }, [coupon]);

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!canRegister || quantity < 1 || quantity > pasadia.maxAttendees || !fields.consent || busyRef.current) return;
    requestId.current ||= crypto.randomUUID();
    void request("register", {
      name: fields.name, phone: fields.phone, consent: fields.consent,
      with_transport: fields.withTransport, without_transport: fields.withoutTransport,
      request_id: requestId.current, website: new FormData(event.currentTarget).get("website") || "",
    });
  }

  return <>
    {error && <p role="alert" className="pasadia-no-print">{error}</p>}
    {checkingLink && <p role="status">Consultando tu cupón…</p>}
    {coupon ? <section className="pasadia-panel pasadia-ticket" aria-labelledby="public-coupon-title">
      <h2 tabIndex={-1} ref={statusHeading} id="public-coupon-title">Tu cupón del pasadía</h2>
      <p>Código: <strong className="pasadia-coupon-code">{coupon.code}</strong></p>
      <PasadiaCouponDetails coupon={coupon} />
      <p>Guarda este enlace para consultar el estado del pago:</p>
      <a className="pasadia-coupon-code" href={`/pasadia#${coupon.code}`}>Enlace de mi cupón</a>
      <div className="pasadia-actions pasadia-no-print">
        <button type="button" disabled={busy} onClick={() => void request("status", { code: coupon.code })}>Actualizar estado</button>
        <button type="button" onClick={() => window.print()}>Imprimir o guardar</button>
        <a href={whatsappLink(`Hola, quiero consultar el pago de mi cupón del pasadía: ${coupon.code}.`)}>Consultar con un asesor</a>
      </div>
    </section> : !checkingLink && <>
      {canRegister ? <form className="pasadia-panel pasadia-no-print" onSubmit={submit}>
        <h2>Datos de la inscripción</h2>
        <p>Un solo cupón para todo tu grupo. No se cobra en esta página.</p>
        <fieldset disabled={busy}>
          <legend>Contacto y asistentes</legend>
          <label>Nombre completo <input required minLength={2} maxLength={120} autoComplete="name" value={fields.name} onChange={e => edit({ name: e.target.value })} /></label>
          <label>Celular colombiano <input required type="tel" minLength={10} maxLength={24} autoComplete="tel" value={fields.phone} onChange={e => edit({ phone: e.target.value })} /></label>
          <label>Personas con transporte · {eventMoney(pasadia.withTransport)} COP c/u
            <input required type="number" min={0} max={pasadia.maxAttendees} value={fields.withTransport} onChange={e => edit({ withTransport: Number(e.target.value) })} />
          </label>
          <label>Personas sin transporte · {eventMoney(pasadia.withoutTransport)} COP c/u
            <input required type="number" min={0} max={pasadia.maxAttendees} value={fields.withoutTransport} onChange={e => edit({ withoutTransport: Number(e.target.value) })} />
          </label>
          <div hidden><label>Sitio web <input name="website" autoComplete="off" tabIndex={-1} /></label></div>
          <label className="pasadia-consent">
            <input required type="checkbox" checked={fields.consent} onChange={e => edit({ consent: e.target.checked })} />
            Autorizo usar mis datos para gestionar la inscripción y contactarme sobre este pasadía.
          </label>
        </fieldset>
        <p className="pasadia-total" aria-live="polite"><span>{quantity} asistentes</span><strong>{eventMoney(pasadiaTotal(fields.withTransport, fields.withoutTransport))} COP</strong></p>
        <button type="submit" disabled={busy || quantity < 1 || quantity > pasadia.maxAttendees}>{busy ? "Un momento…" : "Generar cupón por pagar"}</button>
      </form> : <p>No estamos recibiendo nuevas inscripciones. Si ya tienes cupón, puedes consultarlo.</p>}
      <form className="pasadia-panel pasadia-no-print" onSubmit={e => {
        e.preventDefault();
        const code = existingCode.trim();
        if (!couponCodePattern.test(code)) { setError("Ingresa el código completo de tu cupón."); return; }
        void request("status", { code });
      }}>
        <h2>¿Ya tienes cupón?</h2>
        <label>Código de cupón <input required maxLength={36} autoComplete="off" value={existingCode} onChange={e => setExistingCode(e.target.value)} /></label>
        <button type="submit" disabled={busy}>Consultar estado</button>
      </form>
    </>}
  </>;
}
