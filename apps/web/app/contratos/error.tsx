"use client";

import "../crm/crm.css";

export default function ContractsError({ reset }: { reset: () => void }) {
  return (
    <main className="crm-service-error">
      <div>
        <span className="crm-eyebrow">CONTRATOS</span>
        <h1>No pudimos abrir tu espacio.</h1>
        <p role="alert">
          El servicio no está disponible en este momento. No se han confirmado
          cambios desde esta pantalla.
        </p>
        <button className="crm-button" type="button" onClick={reset}>
          Intentar de nuevo
        </button>
        <a className="crm-button crm-secondary" href="/login">
          Volver al acceso
        </a>
      </div>
    </main>
  );
}
