import { PasadiaPublicRegistration } from "../../components/pasadia-public-registration";
import { pasadia } from "../../lib/pasadia";
import "../crm/pasadia/pasadia.css";
import "./public.css";

export const dynamic = "force-dynamic";
export const metadata = { title: "Inscripción al pasadía | Jardines del Encanto", robots: { index: false }, referrer: "no-referrer" };

export default function PasadiaRegistrationPage() {
  return <main className="pasadia-workspace pasadia-public">
    <header className="pasadia-no-print">
      <a href="/">← Jardines del Encanto</a>
      <p className="pasadia-kicker">JARDINES DEL ENCANTO · ACACÍAS, META</p>
      <h1>Inscripción al pasadía</h1>
      <p>{pasadia.dateLabel} · {pasadia.place}</p>
      <p>Horario y puntos de encuentro por confirmar.</p>
    </header>
    <PasadiaPublicRegistration canRegister={Date.now() < Date.parse(pasadia.closesAt)} />
  </main>;
}
