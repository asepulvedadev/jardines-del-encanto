import type { NextRequest } from "next/server";

const workflowId =
  "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}";
const rules: [RegExp, string[]][] = [
  [/^advisor-contracts\/session$/, ["GET"]],
  [/^advisor-contracts\/logout$/, ["POST"]],
  [/^advisor-contracts\/contracts\/options$/, ["GET"]],
  [/^advisor-contracts\/contracts(?:\/preview)?$/, ["POST"]],
  [/^advisor-contracts\/documents\/extract$/, ["POST"]],
  [/^advisor-contracts\/customers$/, ["GET", "POST"]],
  [/^advisor-contracts\/receipts$/, ["GET", "POST"]],
  [new RegExp(`^advisor-contracts/receipts/${workflowId}(?:/pdf)?$`), ["GET"]],
  [new RegExp(`^advisor-contracts/customers/${workflowId}$`), ["GET", "PATCH"]],
  [new RegExp(`^advisor-contracts/customers/${workflowId}/cancel$`), ["POST"]],
  [new RegExp(`^advisor-contracts/sales/${workflowId}/contract(?:/preview)?$`), ["POST"]],
  [new RegExp(`^advisor-contracts/sales/${workflowId}/cancel$`), ["POST"]],
  [new RegExp(`^advisor-contracts/sales/${workflowId}$`), ["DELETE"]],
  [new RegExp(`^advisor-contracts/sales/${workflowId}/documents/${workflowId}/content$`), ["GET"]],
  [/^contracts\/options$/, ["GET"]],
  [/^contracts\/summary$/, ["GET"]],
  [/^contracts(?:\/preview)?$/, ["POST"]],
  [/^documents\/extract$/, ["POST"]],
  [new RegExp(`^sales/${workflowId}/payments/with-receipt$`), ["POST"]],
  [new RegExp(`^contacts/${workflowId}/contract-options$`), ["GET"]],
  [new RegExp(`^contacts/${workflowId}/contracts(?:/preview)?$`), ["POST"]],
  [/^customers(?:\/(candidates|summary))?$/, ["GET"]],
  [new RegExp(`^customers/${workflowId}$`), ["PATCH"]],
  [new RegExp(`^customers/${workflowId}/context$`), ["GET"]],
  [new RegExp(`^contacts/${workflowId}/sales$`), ["GET", "POST"]],
  [new RegExp(`^sales/${workflowId}$`), ["PATCH", "DELETE"]],
  [new RegExp(`^sales/${workflowId}/(payments|documents|complete-terms)$`), ["POST"]],
  [
    new RegExp(`^sales/${workflowId}/documents/${workflowId}/content$`),
    ["GET"],
  ],
  [/^pasadia$/, ["GET", "POST"]],
  [/^pasadia\/[1-9][0-9]{0,15}\/payment$/, ["PATCH"]],
  [/^broadcasts$/, ["GET", "POST"]],
  [/^broadcasts\/catalog$/, ["GET"]],
  [/^broadcasts\/(preview|templates|filter)$/, ["POST"]],
  [new RegExp(`^broadcasts/${workflowId}$`), ["GET"]],
  [new RegExp(`^broadcasts/${workflowId}/(send|refresh)$`), ["POST"]],
  [
    /^inbox\/(catalog|accounts|actions|lead-capture|comment-moderation)$/,
    ["GET"],
  ],
  [/^inbox\/(read|prepare|templates)$/, ["POST"]],
  [/^inbox\/actions\/[0-9a-f-]{36}$/, ["GET"]],
  [/^inbox\/actions\/[0-9a-f-]{36}\/confirm$/, ["POST"]],
  [/^campaigns$/, ["GET", "POST"]],
  [/^campaigns\/review-accounts$/, ["GET"]],
  [/^campaigns\/[a-z0-9-]{1,80}\/review-preview$/, ["POST"]],
  [/^campaigns\/[a-z0-9-]{1,80}\/reviews$/, ["GET", "POST"]],
  [/^campaigns\/[a-z0-9-]{1,80}\/reviews\/[0-9a-f-]{36}\/refresh$/, ["POST"]],
  [/^campaigns\/review-media\/[0-9a-f-]{36}\/[A-Za-z0-9_-]{43}$/, ["GET"]],
  [/^campaigns\/[a-z0-9-]{1,80}$/, ["PATCH"]],
  [/^campaigns\/media\/campaign-(0[1-9]|1[0-6])$/, ["GET"]],
  [/^workflows\/(catalog|definitions|runs)$/, ["GET"]],
  [/^workflows\/(definitions|options)$/, ["POST"]],
  [new RegExp(`^workflows/definitions/${workflowId}$`), ["PATCH"]],
  [new RegExp(`^workflows/definitions/${workflowId}/prepare$`), ["POST"]],
  [new RegExp(`^workflows/runs/${workflowId}$`), ["GET"]],
  [
    new RegExp(`^workflows/runs/${workflowId}/(activate|pause|resume|stop)$`),
    ["POST"],
  ],
  [/^auth\/login$/, ["POST"]],
  [/^auth\/logout$/, ["POST"]],
  [/^auth\/session$/, ["GET"]],
  [/^workspace$/, ["GET"]],
  [/^analytics\/summary$/, ["GET"]],
  [/^control\/catalog$/, ["GET"]],
  [/^control\/items$/, ["POST"]],
  [/^control\/items\/[0-9a-f-]{36}$/, ["PATCH"]],
  [/^control\/items\/[0-9a-f-]{36}\/run$/, ["POST"]],
  [
    /^control\/connections\/(hermes|elevenlabs|retell|zernio|facebook|instagram|tiktok|whatsapp|telegram)$/,
    ["PATCH"],
  ],
  [/^sara\/(status|skills)$/, ["GET"]],
  [/^sara\/config$/, ["GET", "PATCH"]],
  [/^sara\/config\/versions$/, ["GET"]],
  [/^sara\/simulations$/, ["GET", "POST"]],
  [new RegExp(`^sara/simulations/${workflowId}$`), ["GET"]],
  [/^images$/, ["POST"]],
  [/^images\/catalog$/, ["GET"]],
  [new RegExp(`^images/${workflowId}(?:/content)?$`), ["GET"]],
  [
    /^images\/assets\/(logo-white|logo-transparent|photo-aerial|photo-entrance|photo-gate)\/content$/,
    ["GET"],
  ],
  [/^sara\/conversations$/, ["GET", "POST"]],
  [/^sara\/conversations\/[0-9a-f-]{36}$/, ["PATCH", "DELETE"]],
  [/^sara\/conversations\/[0-9a-f-]{36}\/messages$/, ["GET", "POST"]],
  [
    /^sara\/conversations\/[0-9a-f-]{36}\/messages\/[0-9a-f-]{36}\/progress$/,
    ["GET"],
  ],
  [/^sara\/attachments$/, ["POST"]],
  [/^sara\/attachments\/[0-9a-f-]{36}\/content$/, ["GET"]],
  [/^retell\/settings$/, ["GET", "POST"]],
  [/^retell\/results$/, ["GET"]],
  [/^retell\/(catalog|schema|disconnect|inventory|read|editor)$/, ["POST"]],
  [
    /^retell\/sessions\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\/claim$/,
    ["POST"],
  ],
  [/^voice\/settings$/, ["GET", "POST"]],
  [/^voice\/(catalog|disconnect|attachments)$/, ["POST"]],
  [
    /^voice\/sessions\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\/claim$/,
    ["POST"],
  ],
  [
    /^voice\/artifacts\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\/content$/,
    ["GET"],
  ],
  [/^hermes\/status$/, ["GET"]],
  [/^hermes\/(chat|actions)$/, ["POST"]],
  [/^hermes\/proposals\/[0-9a-f-]{36}\/(approve|reject)$/, ["POST"]],
  [/^social\/settings$/, ["GET", "POST"]],
  [/^social\/whatsapp-agent$/, ["GET", "PATCH"]],
  [
    new RegExp(
      `^social/whatsapp-agent/lessons/${workflowId}/(approve|reject)$`,
    ),
    ["POST"],
  ],
  [/^social\/(sync|complete)$/, ["POST"]],
  [/^social\/mcp\/status$/, ["GET"]],
  [/^social\/mcp\/(start|complete|check|disconnect)$/, ["POST"]],
  [
    /^social\/connect\/(facebook|instagram|tiktok|whatsapp|telegram)$/,
    ["POST"],
  ],
  [/^contacts$/, ["POST"]],
  [/^contacts\/[0-9a-f-]{36}$/, ["PATCH"]],
  [/^deals\/[0-9a-f-]{36}$/, ["PATCH"]],
  [/^deals\/[0-9a-f-]{36}\/activities$/, ["GET"]],
  [/^deals\/[0-9a-f-]{36}\/notes$/, ["POST"]],
  [/^tasks$/, ["POST"]],
  [/^tasks\/[0-9a-f-]{36}$/, ["PATCH"]],
];
const privateHeaders = { "Cache-Control": "no-store, private" };
const fail = (status: number, detail: string) =>
  Response.json({ detail }, { status, headers: privateHeaders });

async function boundedResult(upstream: Response, maximum: number) {
  const reader = upstream.body?.getReader();
  const chunks: Uint8Array[] = [];
  let length = 0;
  if (reader)
    while (true) {
      const part = await reader.read();
      if (part.done) break;
      length += part.value.byteLength;
      if (length > maximum) {
        await reader.cancel();
        return null;
      }
      chunks.push(part.value);
    }
  const result = new Uint8Array(length);
  let offset = 0;
  for (const part of chunks) {
    result.set(part, offset);
    offset += part.byteLength;
  }
  return result;
}

async function proxy(
  request: NextRequest,
  context: { params: Promise<{ path: string[] }> },
) {
  const { path } = await context.params;
  const endpoint = path.join("/");
  if (
    !rules.some(
      ([pattern, methods]) =>
        pattern.test(endpoint) && methods.includes(request.method),
    )
  ) {
    return fail(404, "not_found");
  }
  let query = "";
  const advisor = endpoint.startsWith("advisor-contracts/");
  const advisorCustomers = request.method === "GET" && endpoint === "advisor-contracts/customers";
  if (advisor && !advisorCustomers && new URL(request.url).searchParams.size)
    return fail(422, "invalid_input");
  const customerProfile = new RegExp(`^(?:advisor-contracts/)?customers/${workflowId}$`).test(endpoint);
  if ((customerProfile || endpoint === "customers/summary") && new URL(request.url).searchParams.size)
    return fail(422, "invalid_input");
  if (/^customers\/[^/]+\/context$/.test(endpoint) && new URL(request.url).searchParams.size)
    return fail(422, "invalid_input");
  if (endpoint === "customers" || endpoint === "customers/candidates" || advisorCustomers) {
    const params = new URL(request.url).searchParams;
    if ([...params.keys()].some((key) => !(advisorCustomers ? ["q", "offset", "limit", "status"] : ["q", "offset", "limit"]).includes(key)) ||
        [...params.keys()].some((key) => params.getAll(key).length > 1) ||
        (advisorCustomers && params.has("status") && !["active", "cancelled", "all"].includes(params.get("status")!)) ||
        (params.get("q") || "").length > 100 ||
        (endpoint.endsWith("candidates") && (params.get("q") || "").trim().length < 2) ||
        (params.has("offset") && !/^(0|[1-9]\d{0,5}|1000000)$/.test(params.get("offset")!)) ||
        (params.has("limit") && !/^([1-9]|[1-9]\d|100)$/.test(params.get("limit")!)))
      return fail(422, "invalid_input");
    query = params.size ? `?${params.toString()}` : "";
  }
  const sales =
    advisor || endpoint === "contracts" || endpoint.startsWith("contracts/") || endpoint === "documents/extract" || endpoint.startsWith("sales/") || /^contacts\/[^/]+\/(?:contract-options|contracts(?:\/preview)?)$/.test(endpoint) || /^contacts\/[^/]+\/sales$/.test(endpoint) || customerProfile || endpoint === "customers/summary";
  const salesUpload =
    sales && endpoint.endsWith("/documents") && request.method === "POST";
  if (sales && !advisorCustomers && new URL(request.url).searchParams.size)
    return fail(422, "invalid_input");
  const analytics = endpoint === "analytics/summary";
  if (analytics) {
    const params = new URL(request.url).searchParams;
    if (
      [...params.keys()].some((key) => key !== "days") ||
      params.getAll("days").length > 1 ||
      (params.has("days") && !["1", "7", "30"].includes(params.get("days")!))
    )
      return fail(422, "invalid_input");
    query = `?days=${params.get("days") || "7"}`;
  }
  const sara = endpoint.startsWith("sara/");
  const images = endpoint === "images" || endpoint.startsWith("images/");
  const voice = endpoint.startsWith("voice/");
  const retell = endpoint.startsWith("retell/");
  const workflows = endpoint.startsWith("workflows/");
  const inbox = endpoint.startsWith("inbox/");
  if (inbox && new URL(request.url).searchParams.size)
    return fail(422, "invalid_input");
  const broadcasts =
    endpoint === "broadcasts" || endpoint.startsWith("broadcasts/");
  if (broadcasts && new URL(request.url).searchParams.size)
    return fail(422, "invalid_input");
  const campaigns =
    endpoint === "campaigns" || endpoint.startsWith("campaigns/");
  if (campaigns && new URL(request.url).searchParams.size)
    return fail(422, "invalid_input");
  const whatsappAgent =
    endpoint === "social/whatsapp-agent" ||
    endpoint.startsWith("social/whatsapp-agent/");
  if (
    (voice || retell || workflows || whatsappAgent || images) &&
    new URL(request.url).searchParams.size
  )
    return fail(422, "invalid_input");
  if (endpoint === "retell/results" && request.body !== null)
    return fail(422, "invalid_input");
  if (sara) {
    const params = new URL(request.url).searchParams;
    const paginated =
      request.method === "GET" &&
      (endpoint === "sara/conversations" ||
        /^sara\/conversations\/[0-9a-f-]{36}\/messages$/.test(endpoint));
    if (
      [...params.keys()].some((key) => key !== "before") ||
      params.getAll("before").length > 1 ||
      (params.size && !paginated)
    )
      return fail(422, "invalid_input");
    const cursor = params.get("before");
    if (cursor !== null) {
      if (
        !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(
          cursor,
        )
      )
        return fail(422, "invalid_input");
      query = `?before=${cursor}`;
    }
  }
  const base = process.env.API_BASE_URL;
  if (!base) return fail(503, "crm_not_configured");
  const mutation = request.method !== "GET";
  if (
    mutation &&
    (!process.env.CRM_ORIGIN ||
      request.headers.get("origin") !== process.env.CRM_ORIGIN)
  ) {
    return fail(403, "invalid_origin");
  }
  let body: Uint8Array | undefined;
  if (mutation) {
    const definitionWrite =
      (request.method === "POST" && endpoint === "control/items") ||
      (workflows &&
        /^workflows\/definitions(?:\/[^/]+(?:\/prepare)?)?$/.test(endpoint)) ||
      (request.method === "PATCH" &&
        /^control\/items\/[0-9a-f-]{36}$/.test(endpoint));
    const bodyLimit = customerProfile
      ? 16384
      : endpoint === "documents/extract" || endpoint === "advisor-contracts/documents/extract"
        ? 6 * 1024 * 1024
        : endpoint === "contracts" || endpoint === "advisor-contracts/contracts"
          ? 9 * 1024 * 1024
        : endpoint.endsWith("/payments/with-receipt")
          ? 3 * 1024 * 1024
      : salesUpload
      ? 7 * 1024 * 1024
      : ["broadcasts", "broadcasts/preview"].includes(endpoint)
        ? 1024 * 1024
        : ["sara/attachments", "voice/attachments"].includes(endpoint)
          ? 768 * 1024
          : definitionWrite ||
              inbox ||
              (sales &&
                (endpoint.endsWith("/sales") || endpoint.endsWith("/complete-terms") || request.method === "PATCH"))
            ? 65536
            : 16384;
    if (!request.headers.get("content-type")?.startsWith("application/json"))
      return fail(415, "invalid_content_type");
    const reader = request.body?.getReader();
    const chunks: Uint8Array[] = [];
    let length = 0;
    if (reader) {
      while (true) {
        const part = await reader.read();
        if (part.done) break;
        length += part.value.byteLength;
        if (length > bodyLimit) {
          await reader.cancel();
          return fail(413, "request_too_large");
        }
        chunks.push(part.value);
      }
    }
    body = new Uint8Array(length);
    let offset = 0;
    for (const chunk of chunks) {
      body.set(chunk, offset);
      offset += chunk.length;
    }
  }
  const headers = new Headers({ "Content-Type": "application/json" });
  for (const name of ["origin", "x-csrf-token"]) {
    const value = request.headers.get(name);
    if (value) headers.set(name, value);
  }
  const session =
    request.cookies.get("__Host-jardines_session") ??
    request.cookies.get("jardines_session");
  if (session) headers.set("cookie", `${session.name}=${session.value}`);
  const timeout = (endpoint === "documents/extract" || endpoint === "advisor-contracts/documents/extract") ? 45000 : salesUpload
    ? 35000
    : broadcasts
      ? 95000
      : analytics
        ? 20000
        : /^campaigns\/.*\/(?:reviews(?:\/.*\/refresh)?|review-preview)$/.test(
              endpoint,
            ) ||
            endpoint.startsWith("voice/") ||
            endpoint.startsWith("retell/") ||
            workflows ||
            inbox ||
            /^hermes\/proposals\/[0-9a-f-]{36}\/approve$/.test(endpoint)
          ? 95000
          : /^sara\/conversations\/[0-9a-f-]{36}\/messages$/.test(endpoint) &&
              mutation
            ? 95000
            : ["sara/attachments", "voice/attachments"].includes(endpoint)
              ? 35000
              : endpoint === "hermes/chat"
                ? 90000
                : endpoint.startsWith("hermes/") ||
                    /^control\/items\/[0-9a-f-]{36}\/run$/.test(endpoint)
                  ? 30000
                  : endpoint.startsWith("social/mcp/")
                    ? 20000
                    : 8000;
  try {
    const upstream = await fetch(`${base}/crm/${endpoint}${query}`, {
      method: request.method,
      headers,
      body: body as BodyInit | undefined,
      cache: "no-store",
      redirect: "error",
      signal: AbortSignal.timeout(timeout),
    });
    const resultHeaders = new Headers({
      ...privateHeaders,
      "Content-Type": "application/json",
    });
    for (const cookie of upstream.headers.getSetCookie())
      resultHeaders.append("Set-Cookie", cookie);
    const retry = upstream.headers.get("retry-after");
    if (retry) resultHeaders.set("Retry-After", retry);
    if (sales) {
      const receiptPdf =
        advisor && endpoint.startsWith("advisor-contracts/receipts/") && endpoint.endsWith("/pdf");
      const download = (receiptPdf || endpoint.endsWith("/content")) && upstream.ok;
      const type = upstream.headers
        .get("content-type")
        ?.split(";")[0]
        .toLowerCase();
      if (
        download
          ? receiptPdf
            ? type !== "application/pdf"
            : !["application/pdf", "image/png", "image/jpeg"].includes(type ?? "")
          : type !== "application/json"
      )
        return fail(502, "invalid_upstream_response");
      const bytes = await boundedResult(
        upstream,
        (download ? 5 : 2) * 1024 * 1024,
      );
      if (!bytes) return fail(502, "upstream_response_too_large");
      resultHeaders.set("X-Content-Type-Options", "nosniff");
      resultHeaders.set("Referrer-Policy", "no-referrer");
      if (download) {
        const signatures: Record<string, number[]> = {
          "application/pdf": [37, 80, 68, 70, 45],
          "image/png": [137, 80, 78, 71, 13, 10, 26, 10],
          "image/jpeg": [255, 216, 255],
        };
        const disposition =
          upstream.headers.get("content-disposition") ?? "attachment";
        if (
          !signatures[type!].every((value, index) => bytes[index] === value) ||
          disposition.length > 1536 ||
          !/^attachment(?:;|$)/i.test(disposition) ||
          /[\r\n]/.test(disposition)
        )
          return fail(502, "invalid_upstream_response");
        resultHeaders.set("Content-Type", type!);
        resultHeaders.set("Content-Disposition", disposition);
        resultHeaders.set("Content-Security-Policy", "sandbox");
      } else {
        try {
          JSON.parse(new TextDecoder().decode(bytes));
        } catch {
          return fail(502, "invalid_upstream_response");
        }
      }
      return new Response(bytes as BodyInit, {
        status: upstream.status,
        headers: resultHeaders,
      });
    }
    if (broadcasts) {
      const bytes = await boundedResult(upstream, 2 * 1024 * 1024);
      if (
        !bytes ||
        !upstream.headers.get("content-type")?.startsWith("application/json")
      )
        return fail(502, "broadcast_unavailable");
      return new Response(bytes, {
        status: upstream.status,
        headers: { ...privateHeaders, "Content-Type": "application/json" },
      });
    }
    if (analytics) {
      const bytes = await boundedResult(upstream, 65536);
      if (
        !bytes ||
        !upstream.headers.get("content-type")?.startsWith("application/json")
      )
        return fail(502, "invalid_analytics_response");
      if (!upstream.ok)
        return fail(
          [401, 403, 422].includes(upstream.status) ? upstream.status : 503,
          upstream.status === 401
            ? "authentication_required"
            : "analytics_unavailable",
        );
      try {
        JSON.parse(new TextDecoder().decode(bytes));
      } catch {
        return fail(502, "invalid_analytics_response");
      }
      return new Response(bytes, {
        status: 200,
        headers: { ...privateHeaders, "Content-Type": "application/json" },
      });
    }
    if (campaigns) {
      const media =
        (endpoint.startsWith("campaigns/media/") ||
          endpoint.startsWith("campaigns/review-media/")) &&
        upstream.ok;
      const type = upstream.headers
        .get("content-type")
        ?.split(";")[0]
        .toLowerCase();
      if (type !== (media ? "image/png" : "application/json"))
        return fail(502, "invalid_upstream_response");
      const raw = await boundedResult(upstream, (media ? 5 : 2) * 1024 * 1024);
      if (!raw) return fail(502, "upstream_response_too_large");
      if (
        media &&
        ![137, 80, 78, 71, 13, 10, 26, 10].every(
          (byte, index) => raw[index] === byte,
        )
      )
        return fail(502, "invalid_upstream_response");
      resultHeaders.set("Content-Type", type!);
      resultHeaders.set("X-Content-Type-Options", "nosniff");
      resultHeaders.set("Referrer-Policy", "no-referrer");
      return new Response(raw as BodyInit, {
        status: upstream.status,
        headers: resultHeaders,
      });
    }
    if (sara || voice || retell || workflows || inbox || images) {
      const voiceDownload =
        /^voice\/artifacts\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\/content$/.test(
          endpoint,
        ) && upstream.ok;
      const imageDownload =
        images && endpoint.endsWith("/content") && upstream.ok;
      const download =
        imageDownload ||
        voiceDownload ||
        (/^sara\/attachments\/[0-9a-f-]{36}\/content$/.test(endpoint) &&
          upstream.ok);
      const type = upstream.headers
        .get("content-type")
        ?.split(";")[0]
        .toLowerCase();
      const media = [
        "text/plain",
        "text/markdown",
        "text/csv",
        "application/pdf",
        "audio/webm",
        "audio/ogg",
        "audio/mpeg",
        "audio/mp3",
        "audio/wav",
        "audio/x-wav",
        "audio/mp4",
      ];
      if (
        (download &&
          !(imageDownload
            ? ["image/png", "image/webp"].includes(type ?? "")
            : voiceDownload
              ? type === "audio/mpeg"
              : media.includes(type ?? ""))) ||
        (!download && type !== "application/json")
      )
        return fail(502, "invalid_upstream_response");
      const raw = await boundedResult(
        upstream,
        imageDownload
          ? 8 * 1024 * 1024
          : download && !voiceDownload
            ? 512 * 1024
            : 2 * 1024 * 1024,
      );
      if (!raw) return fail(502, "upstream_response_too_large");
      resultHeaders.set("X-Content-Type-Options", "nosniff");
      if (download) {
        resultHeaders.set("Content-Type", type!);
        const disposition =
          upstream.headers.get("content-disposition") ?? "attachment";
        if (
          disposition.length > 512 ||
          !/^attachment(?:;|$)/i.test(disposition) ||
          /[\r\n]/.test(disposition)
        )
          return fail(502, "invalid_upstream_response");
        resultHeaders.set("Content-Disposition", disposition);
        resultHeaders.set("Content-Security-Policy", "sandbox");
      }
      return new Response(raw as BodyInit, {
        status: upstream.status,
        headers: resultHeaders,
      });
    }
    return new Response(await upstream.text(), {
      status: upstream.status,
      headers: resultHeaders,
    });
  } catch {
    return fail(503, "service_unavailable");
  }
}
export { proxy as GET, proxy as POST, proxy as PATCH, proxy as DELETE };
