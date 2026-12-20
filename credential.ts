import net from "node:net";

const DEFAULT_AUTHD_SOCK = "/run/hatch/auth/authd.sock";

let cachedSurrogate: string | undefined;
let inflightSurrogate: Promise<string> | undefined;

interface AuthdCredentialEntry {
  readonly name?: unknown;
  readonly surrogate?: unknown;
}

interface AuthdSurrogatePayload {
  readonly credentials?: unknown;
}

function decodeChunkedBody(raw: Buffer): Buffer {
  const chunks: Buffer[] = [];
  let offset = 0;

  while (offset < raw.length) {
    const lineEnd = raw.indexOf("\r\n", offset, "ascii");
    if (lineEnd === -1) {
      throw new Error("Malformed chunked HTTP response from auth daemon");
    }
    const sizeLine = raw.subarray(offset, lineEnd).toString("ascii").split(";")[0]?.trim() ?? "";
    const chunkSize = Number.parseInt(sizeLine, 16);
    if (!Number.isFinite(chunkSize) || chunkSize < 0) {
      throw new Error("Invalid chunk size in HTTP response from auth daemon");
    }
    offset = lineEnd + 2;
    if (chunkSize === 0) {
      break;
    }
    if (offset + chunkSize > raw.length) {
      throw new Error("Truncated chunked HTTP response from auth daemon");
    }
    chunks.push(raw.subarray(offset, offset + chunkSize));
    offset += chunkSize;
    if (raw.subarray(offset, offset + 2).toString("ascii") !== "\r\n") {
      throw new Error("Malformed chunk terminator in HTTP response from auth daemon");
    }
    offset += 2;
  }

  return Buffer.concat(chunks);
}

function parseAuthdResponse(rawResponse: Buffer): string {
  const separatorIndex = rawResponse.indexOf("\r\n\r\n", 0, "ascii");
  if (separatorIndex === -1) {
    throw new Error("Invalid HTTP response from auth daemon: missing header terminator");
  }

  const headerText = rawResponse.subarray(0, separatorIndex).toString("utf8");
  const rawBody = rawResponse.subarray(separatorIndex + 4);
  const headerLines = headerText.split("\r\n");
  const statusLine = headerLines[0] ?? "";
  const statusMatch = /^HTTP\/\d+\.\d+\s+(\d{3})\b/.exec(statusLine);
  if (!statusMatch) {
    throw new Error("Invalid HTTP status line from auth daemon");
  }

  const statusCode = Number.parseInt(statusMatch[1], 10);
  if (statusCode !== 200) {
    throw new Error(`Auth daemon returned HTTP ${statusCode}`);
  }

  const isChunked = headerLines.slice(1).some((line) => {
    const colon = line.indexOf(":");
    if (colon === -1) {
      return false;
    }
    const headerName = line.slice(0, colon).trim().toLowerCase();
    const headerValue = line.slice(colon + 1).trim().toLowerCase();
    return headerName === "transfer-encoding" && headerValue.includes("chunked");
  });

  const bodyBuffer = isChunked ? decodeChunkedBody(rawBody) : rawBody;
  const payload = JSON.parse(bodyBuffer.toString("utf8")) as AuthdSurrogatePayload;

  const credentials = Array.isArray(payload?.credentials) ? payload.credentials : [];
  const entry = credentials.find(
    (item): item is AuthdCredentialEntry =>
      item !== null &&
      typeof item === "object" &&
      (item as AuthdCredentialEntry).name === "access_token",
  );

  if (!entry || typeof entry.surrogate !== "string") {
    throw new Error('Missing "access_token" credential entry in auth daemon response');
  }

  if (!entry.surrogate.startsWith("hsurr:")) {
    throw new Error('Invalid surrogate format for "access_token" credential');
  }

  return entry.surrogate;
}

function fetchSurrogateOverUnixSocket(socketPath: string): Promise<string> {
  const requestBody = JSON.stringify({ name: "custom.gemini-api" });
  const contentLength = Buffer.byteLength(requestBody, "utf8");
  const rawRequest =
    `POST /v1/credentials/surrogate HTTP/1.1\r\n` +
    `Host: authd.local\r\n` +
    `Content-Type: application/json\r\n` +
    `Content-Length: ${contentLength}\r\n` +
    `Connection: close\r\n` +
    `\r\n` +
    requestBody;

  return new Promise<string>((resolve, reject) => {
    const chunks: Buffer[] = [];
    let settled = false;

    const socket = net.createConnection({ path: socketPath }, () => {
      socket.write(rawRequest);
    });

    socket.on("data", (chunk: Buffer) => {
      chunks.push(chunk);
    });

    socket.on("error", (err: Error) => {
      if (!settled) {
        settled = true;
        reject(err);
      }
    });

    const finalize = () => {
      if (settled) {
        return;
      }
      settled = true;
      try {
        resolve(parseAuthdResponse(Buffer.concat(chunks)));
      } catch (err) {
        reject(err instanceof Error ? err : new Error(String(err)));
      }
    };

    socket.on("end", finalize);
    socket.on("close", (hadError: boolean) => {
      if (!hadError) {
        finalize();
      }
    });
  });
}

export async function getGeminiSurrogate(): Promise<string> {
  if (cachedSurrogate !== undefined) {
    return cachedSurrogate;
  }

  if (inflightSurrogate === undefined) {
    const socketPath = process.env.JARVIS_AUTHD_SOCK ?? DEFAULT_AUTHD_SOCK;
    inflightSurrogate = fetchSurrogateOverUnixSocket(socketPath)
      .then((surrogate) => {
        cachedSurrogate = surrogate;
        return surrogate;
      })
      .finally(() => {
        inflightSurrogate = undefined;
      });
  }

  return inflightSurrogate;
}
