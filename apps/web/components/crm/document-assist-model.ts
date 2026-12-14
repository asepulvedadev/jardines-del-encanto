export type SourceDocument = {
  filename: string;
  mime_type: string;
  data_base64: string;
};
export type SuggestedFields = Record<string, string>;
export const fieldLabels: Record<string, string> = {
  name: "Nombre completo",
  document_number: "Cédula",
  document_city: "Lugar de expedición",
  amount: "Valor recibido (COP)",
  paid_on: "Fecha del pago",
  reference: "Referencia",
};
export const readerMessages: Record<string, string> = {
  document_hermes_unavailable:
    "Hermes no pudo completar la lectura. Puedes reintentar o completar los datos manualmente.",
  document_reader_unavailable:
    "El lector local no está disponible. Puedes diligenciar los datos manualmente.",
  document_reader_busy:
    "El lector está ocupado. Espera un momento y vuelve a intentar.",
  document_reader_timeout:
    "La lectura tardó demasiado. Prueba una foto más nítida o diligencia los datos manualmente.",
  document_unreadable:
    "No pudimos leer este documento. Usa PDF, PNG o JPEG legible, máximo 2 MiB y dos páginas.",
};
export function readerFileError(
  files: File[],
  purpose: "identity" | "receipt",
) {
  if (!files.length || files.length > (purpose === "identity" ? 2 : 1))
    return "Selecciona hasta dos caras de la cédula o un comprobante.";
  if (
    files.some(
      (f) =>
        !["application/pdf", "image/png", "image/jpeg"].includes(f.type) ||
        !f.size ||
        f.size > 2 * 1024 * 1024,
    )
  )
    return "Usa archivos PDF, PNG o JPEG de máximo 2 MiB cada uno.";
  return "";
}
export function fileBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () =>
      reject(new Error("No se pudo leer el archivo. Selecciónalo de nuevo."));
    reader.onabort = () =>
      reject(new Error("La lectura del archivo se interrumpió."));
    reader.onload = () =>
      typeof reader.result === "string"
        ? resolve(reader.result.split(",")[1])
        : reject(new Error("Archivo no válido."));
    reader.readAsDataURL(file);
  });
}
export function documentFilename(file: Pick<File, "name" | "type">): string {
  const suffix =
    file.type === "application/pdf"
      ? "pdf"
      : file.type === "image/png"
        ? "png"
        : "jpg";
  if (
    file.name.length <= 120 &&
    !/^[. ]/.test(file.name) &&
    file.name.trim() === file.name &&
    /^[\p{L}\p{N} ._-]+\.(pdf|png|jpe?g)$/u.test(file.name) &&
    (file.name.toLowerCase().endsWith(`.${suffix}`) ||
      (suffix === "jpg" && file.name.toLowerCase().endsWith(".jpeg")))
  )
    return file.name;
  const stem = file.name
    .replace(/\.[^.]*$/, "")
    .replace(/[^\p{L}\p{N} ._-]/gu, "_")
    .replace(/^[. ]+/, "")
    .trim()
    .slice(0, 110);
  return `${stem || "documento"}.${suffix}`;
}
export async function sourceDocument(file: File): Promise<SourceDocument> {
  return {
    filename: documentFilename(file),
    mime_type: file.type,
    data_base64: await fileBase64(file),
  };
}
