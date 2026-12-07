// Dictation: the page's microphone, turned into words by saywhat (https://github.com/jorgeper/saywhat), a
// speech-to-text service on the tailnet. The page never talks to saywhat itself: it opens a socket to pasta at
// `/api/dictate`, and pasta opens saywhat's stream with its own access token and passes everything along
// unchanged, audio one way and saywhat's events the other. So the token stays on this machine, and the page's
// policy (`default-src 'self'`) needs nothing more.
import type { Socket, SocketHandlers } from "spacemonkey";

/** Where saywhat's stream is, and the access token pasta opens it with. */
export interface Saywhat {
  url: string;
  token: string;
}

/**
 * Dictation's settings, from the environment: `PASTA_SAYWHAT_URL` and `PASTA_SAYWHAT_TOKEN`. Without the address
 * there is no dictation; an address without a token, or one that is not a WebSocket's, is a mistake said at once.
 */
export function saywhatFrom(env: Record<string, string | undefined>): Saywhat | null {
  const url = env.PASTA_SAYWHAT_URL?.trim();
  if (!url) return null;
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    throw new Error(`PASTA_SAYWHAT_URL is not an address: ${url}`);
  }
  if (parsed.protocol !== "ws:" && parsed.protocol !== "wss:") throw new Error(`PASTA_SAYWHAT_URL must start with ws:// or wss://, like ws://127.0.0.1:8093/v1/realtime`);
  const token = env.PASTA_SAYWHAT_TOKEN?.trim();
  if (!token) throw new Error("PASTA_SAYWHAT_URL is set but PASTA_SAYWHAT_TOKEN is not: make one with `saywhat token create pasta`");
  return { url, token };
}

/** The most audio kept while saywhat's stream is opening: about half a minute of it. More closes the socket. */
const WAITING_MAX = 1024 * 1024;

/** Close codes a server may send as they are; any other (1005, 1006: none was given) is sent as 1011. */
const sendable = (code: number): boolean => (code >= 1000 && code <= 1003) || (code >= 1007 && code <= 1011) || (code >= 3000 && code <= 4999);

/** An error event, as saywhat sends its own, so the page shows it the same way. */
const problem = (code: string, message: string): string => JSON.stringify({ type: "error", error: { code, message } });

/**
 * One dictation's socket: what `ctx.socket` is given for a request to `/api/dictate`. When the page's socket
 * opens, saywhat's is opened; whatever the page sends before it is ready is kept and sent when it is. When either
 * closes, the other is closed.
 */
export function relay(saywhat: Saywhat): SocketHandlers {
  let up: WebSocket | null = null;
  let ready = false;
  let over = false;
  const waiting: (string | ArrayBuffer)[] = [];
  let waitingBytes = 0;

  return {
    open(page: Socket) {
      // Bun's WebSocket takes headers, which a browser's cannot.
      up = new WebSocket(saywhat.url, { headers: { authorization: `Bearer ${saywhat.token}` } } as unknown as string[]);
      up.binaryType = "arraybuffer";
      up.onopen = () => {
        if (over) {
          up!.close(1000);
          return;
        }
        ready = true;
        for (const m of waiting.splice(0)) up!.send(m);
        waitingBytes = 0;
      };
      up.onmessage = (m) => {
        page.send(m.data as string | ArrayBuffer);
      };
      up.onclose = (e) => {
        if (over) return;
        over = true;
        // The browser is told why in words, as it is not told why a socket closed.
        if (!ready) page.send(problem("unreachable", "saywhat could not be reached, or did not let pasta in."));
        else if (!sendable(e.code)) page.send(problem("unreachable", "saywhat stopped answering."));
        page.close(sendable(e.code) ? e.code : 1011, e.reason.slice(0, 120));
      };
    },
    message(page: Socket, data: string | ArrayBuffer) {
      if (over || !up) return;
      if (ready) {
        up.send(data);
        return;
      }
      waitingBytes += typeof data === "string" ? data.length : data.byteLength;
      if (waitingBytes > WAITING_MAX) {
        page.send(problem("unreachable", "saywhat took too long to answer."));
        page.close(1011, "saywhat took too long");
        return;
      }
      waiting.push(data);
    },
    close() {
      over = true;
      waiting.length = 0;
      // Still opening, it is closed when it opens.
      if (up && up.readyState === WebSocket.OPEN) up.close(1000);
    },
  };
}
