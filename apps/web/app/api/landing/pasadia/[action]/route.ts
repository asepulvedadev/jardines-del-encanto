import { isPasadiaCoupon } from "../../../../../lib/pasadia";

const headers = { "Cache-Control": "no-store, private" };
const fail = (status: number, detail: string) =>
  Response.json({ detail }, { status, headers: {
    ...headers, ...(status === 429 ? { "Retry-After": "600" } : {}),
  } });

export async function POST(request: Request, { params }: { params: Promise<{ action: string }> }) {
  const { action } = await params;
  if (action !== "register" && action !== "status") return fail(404, "not_found");
  const origin = process.env.CRM_ORIGIN;
  if (!origin || request.headers.get("origin") !== origin) return fail(403, "invalid_origin");
  if (request.headers.get("content-type")?.split(";", 1)[0].trim().toLowerCase() !== "application/json")
    return fail(415, "invalid_content_type");
  if (!process.env.API_BASE_URL) return fail(503, "pasadia_unavailable");

  try {
    const reader = request.body?.getReader();
    const payload = new Uint8Array(2048);
    let length = 0;
    if (reader) {
      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        if (length + value.byteLength > payload.length) {
          void reader.cancel().catch(() => {});
          return fail(413, "request_too_large");
        }
        payload.set(value, length);
        length += value.byteLength;
      }
    }
    const result = await fetch(`${process.env.API_BASE_URL}/public/pasadia/${action}`, {
      method: "POST", body: payload.slice(0, length),
      headers: { "Content-Type": "application/json", Origin: origin },
      cache: "no-store", credentials: "omit", redirect: "error",
      signal: AbortSignal.timeout(10000),
    });
    if (!result.ok) {
      const status = [403, 404, 409, 413, 415, 422, 429].includes(result.status) ? result.status : 503;
      return fail(status, "pasadia_request_failed");
    }
    const data: unknown = await result.json();
    if (!isPasadiaCoupon(data)) return fail(502, "invalid_pasadia_response");
    const { code, paid, total, with_transport, without_transport } = data;
    return Response.json({ code, paid, total, with_transport, without_transport }, {
      headers, status: action === "register" ? 201 : 200,
    });
  } catch {
    return fail(503, "pasadia_unavailable");
  }
}
