import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { net, protocol, session } from "electron";
import { serverUrl } from "./config.ts";
import { answerPolicy, contentPolicy, fileFor, isForServer, ORIGIN, SCHEME } from "./routes.ts";

const FOLDER = join(__dirname, "web");
const PERMISSIONS = ["media", "notifications", "clipboard-sanitized-write"];

/** Harus dipanggil sebelum aplikasinya siap. */
export const registerScheme = () =>
  protocol.registerSchemesAsPrivileged([
    {
      scheme: SCHEME,
      privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true },
    },
  ]);

/** Menyajikan hasil build `apps/web`, dan meneruskan permintaan API ke server. */
export function servePage() {
  protocol.handle(SCHEME, async (request) => {
    const { pathname, search } = new URL(request.url);
    if (isForServer(pathname)) {
      const { method, headers, body, signal } = request;
      // Diteruskan dari sini, jadi server tidak perlu mengizinkan alamat asal lain.
      const init = { method, headers, body, signal, duplex: "half" };
      const answer = await net.fetch(serverUrl + pathname + search, init as RequestInit);
      const { status, statusText } = answer;
      const answerHeaders = new Headers(answer.headers);
      answerHeaders.set("content-security-policy", answerPolicy);
      answerHeaders.set("x-content-type-options", "nosniff");
      return new Response(answer.body, { status, statusText, headers: answerHeaders });
    }
    const file = fileFor(FOLDER, pathname);
    if (!file) return new Response(null, { status: 404 });
    const response = await net.fetch(pathToFileURL(file).toString());
    const headers = new Headers(response.headers);
    headers.set("content-security-policy", contentPolicy(serverUrl));
    return new Response(response.body, { headers });
  });

  const { defaultSession } = session;
  defaultSession.setPermissionRequestHandler((_contents, permission, reply, { requestingUrl }) =>
    reply(requestingUrl.startsWith(ORIGIN) && PERMISSIONS.includes(permission)),
  );
  defaultSession.setPermissionCheckHandler(
    (_contents, permission, origin) =>
      origin.startsWith(ORIGIN) && PERMISSIONS.includes(permission),
  );
}
