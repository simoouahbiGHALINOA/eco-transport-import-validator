import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { pathToFileURL } from "node:url";
import { resolve } from "node:path";
import { DEFAULT_IMPORT_LIMITS, validateCsvImport, type ImportKind } from "./import-validator.js";

const port = Number(process.env.PORT ?? 4173);
const importPaths: Readonly<Record<string, ImportKind>> = Object.freeze({
  "/imports/vehicles": "vehicle",
  "/imports/routes": "route",
  "/imports/shipments": "shipment",
  "/imports/stops": "stop",
});

class RequestError extends Error {
  constructor(message: string, readonly status: number) {
    super(message);
  }
}

function send(response: ServerResponse, status: number, body: unknown): void {
  response.writeHead(status, { "content-type": "application/json; charset=utf-8" });
  response.end(JSON.stringify(body));
}

async function readCsv(request: IncomingMessage): Promise<string> {
  const maximum = DEFAULT_IMPORT_LIMITS.maxBytes;
  const contentType = request.headers["content-type"]?.split(";", 1)[0].trim().toLowerCase();
  if (contentType !== "text/csv") throw new RequestError("Content-Type must be text/csv", 415);
  const declaredLength = Number(request.headers["content-length"] ?? 0);
  if (declaredLength > maximum) {
    request.resume();
    throw new RequestError(`request exceeds the ${maximum}-byte limit`, 413);
  }

  const chunks: Buffer[] = [];
  let length = 0;
  for await (const chunk of request) {
    const bytes = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    length += bytes.length;
    if (length > maximum) {
      request.resume();
      throw new RequestError(`request exceeds the ${maximum}-byte limit`, 413);
    }
    chunks.push(bytes);
  }
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(Buffer.concat(chunks));
  } catch {
    throw new RequestError("request body must be valid UTF-8", 400);
  }
}

export function createApp(): Server {
  return createServer(async (request, response) => {
    try {
      const pathname = new URL(request.url ?? "/", "http://localhost").pathname;
      if (request.method === "GET" && pathname === "/health") {
        return send(response, 200, { status: "ok", service: "eco-transport-import-validator" });
      }
      if (request.method === "POST" && pathname in importPaths) {
        const csv = await readCsv(request);
        const report = validateCsvImport(importPaths[pathname], csv);
        return send(response, report.valid ? 200 : 422, report);
      }
      return send(response, 404, { error: "not found" });
    } catch (error) {
      if (error instanceof RequestError) return send(response, error.status, { error: error.message });
      return send(response, 500, { error: "internal server error" });
    }
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  createApp().listen(port, "127.0.0.1", () => {
    console.log(`eco-transport-import-validator listening on http://127.0.0.1:${port}`);
  });
}
