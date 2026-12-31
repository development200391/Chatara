import { afterEach, describe, expect, test, vi } from "vitest";
import { createApi, isOffline, messageOf, type TokenStorage } from "../src/api.ts";

const OFFLINE = "Tidak bisa terhubung ke server. Cek internetmu, lalu coba lagi.";
const USER = {
  id: crypto.randomUUID(),
  phone: "+6281234567890",
  name: "Budi",
  about: null,
  avatarKey: null,
};

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

interface Request {
  method: string | undefined;
  path: string;
  body: unknown;
  token: string | null;
}

const json = (data: unknown, status = 200) => Response.json(data, { status });
const rejected = () => json({ error: "unauthorized", message: "Sesi sudah berakhir." }, 401);

/** Server palsu. `token` adalah token akses yang sedang diterima. */
function fakeServer(mobile: boolean) {
  const state = {
    token: "",
    issued: 0,
    offline: false,
    requests: [] as Request[],
    /** Mengganti jawaban bawaan untuk satu permintaan. */
    override: (_request: Request): Response | Promise<Response> | undefined => undefined,
  };
  const issue = () => {
    state.issued++;
    state.token = `akses-${state.issued}`;
    const refreshToken = mobile ? `refresh-${state.issued}` : undefined;
    return { accessToken: state.token, refreshToken };
  };
  vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
    if (state.offline) throw new TypeError("fetch failed");
    const request: Request = {
      method: init.method,
      path: url.replace("/v1", ""),
      body: init.body === undefined ? undefined : JSON.parse(init.body as string),
      token: new Headers(init.headers).get("authorization")?.replace("Bearer ", "") ?? null,
    };
    state.requests.push(request);
    const custom = state.override(request);
    if (custom) return custom;
    if (request.path === "/auth/verify") {
      return json({ ...issue(), user: USER, deviceId: crypto.randomUUID() });
    }
    if (request.path === "/auth/refresh") return json(issue());
    if (request.path === "/auth/logout") return new Response(null, { status: 204 });
    if (request.token !== state.token) return rejected();
    return json(request.path === "/devices" ? [] : USER);
  });
  const paths = () => state.requests.map((request) => request.path);
  const count = (path: string) => paths().filter((item) => item === path).length;
  const last = (path: string) => state.requests.findLast((request) => request.path === path);
  return { state, paths, count, last };
}

function memoryTokens(initial: string | null = null) {
  const saved = { token: initial };
  const storage: TokenStorage = {
    read: async () => saved.token,
    write: async (token) => {
      saved.token = token;
    },
  };
  return { saved, storage };
}

/** Aplikasi mobile kalau `tokens` diisi, web kalau tidak. */
function setup(tokens?: ReturnType<typeof memoryTokens>) {
  const server = fakeServer(tokens !== undefined);
  const api = createApi({
    device: { platform: tokens ? "android" : "web", name: "Uji" },
    ...(tokens && { refreshTokens: tokens.storage }),
  });
  const onEnd = vi.fn();
  api.onSessionEnd(onEnd);
  return { api, server, onEnd };
}

const login = (api: ReturnType<typeof createApi>) => api.verifyOtp(USER.phone, "123456");

/** Jawaban yang ditahan sampai dilepas. */
function held() {
  let release = (_response: Response) => {};
  const response = new Promise<Response>((resolve) => {
    release = resolve;
  });
  return { response, release };
}

const failure = (promise: Promise<unknown>) =>
  promise.then(
    () => expect.unreachable("seharusnya gagal"),
    (error: unknown) => messageOf(error),
  );

describe("token refresh", () => {
  test("mobile menyimpan token, mengirimnya, lalu menyimpan penggantinya", async () => {
    const tokens = memoryTokens();
    const { api, server } = setup(tokens);
    await login(api);
    expect(tokens.saved.token).toBe("refresh-1");

    server.state.token = "kedaluwarsa";
    await api.listDevices();
    expect(server.last("/auth/refresh")?.body).toEqual({ refreshToken: "refresh-1" });
    expect(tokens.saved.token).toBe("refresh-2");
  });

  test("mobile tanpa token tersimpan tidak menghubungi server", async () => {
    const { api, server } = setup(memoryTokens());
    await expect(api.restoreSession()).resolves.toBeNull();
    expect(server.paths()).toEqual([]);
  });

  test("web tidak mengirim body saat memperpanjang dan keluar", async () => {
    const { api, server } = setup();
    await expect(api.restoreSession()).resolves.toEqual(USER);
    await api.logout();
    expect(server.last("/auth/refresh")?.body).toBeUndefined();
    expect(server.last("/auth/logout")?.body).toBeUndefined();
  });
});

describe("perpanjangan login", () => {
  test("token akses yang ditolak diperpanjang, lalu permintaannya diulang sekali", async () => {
    const { api, server } = setup();
    await login(api);
    server.state.token = "kedaluwarsa";

    await expect(api.listDevices()).resolves.toEqual([]);
    expect(server.paths().slice(1)).toEqual(["/devices", "/auth/refresh", "/devices"]);
  });

  test("tidak diulang terus kalau token baru juga ditolak", async () => {
    const { api, server } = setup();
    await login(api);
    server.state.override = ({ path }) => (path === "/devices" ? rejected() : undefined);

    await failure(api.listDevices());
    expect(server.count("/devices")).toBe(2);
    expect(server.count("/auth/refresh")).toBe(1);
  });

  test("permintaan bersamaan hanya memperpanjang sekali", async () => {
    const { api, server } = setup(memoryTokens("refresh-0"));
    await Promise.all([api.listDevices(), api.listDevices(), api.chat.accessToken(true)]);
    expect(server.count("/auth/refresh")).toBe(1);
  });

  test("ditolak server: token dihapus dan sesi diakhiri", async () => {
    const tokens = memoryTokens("refresh-0");
    const { api, server, onEnd } = setup(tokens);
    server.state.override = rejected;

    await expect(api.restoreSession()).resolves.toBeNull();
    expect(tokens.saved.token).toBeNull();
    expect(onEnd).toHaveBeenCalledOnce();
  });

  test("offline: token tetap ada dan sesi tidak diakhiri", async () => {
    const tokens = memoryTokens("refresh-0");
    const { api, server, onEnd } = setup(tokens);
    server.state.offline = true;

    await expect(failure(api.restoreSession())).resolves.toBe(OFFLINE);
    expect(tokens.saved.token).toBe("refresh-0");
    expect(onEnd).not.toHaveBeenCalled();
  });
});

describe("keluar", () => {
  test("token refresh dikirim, lalu dihapus", async () => {
    const tokens = memoryTokens();
    const { api, server } = setup(tokens);
    await login(api);
    await api.logout();
    expect(server.last("/auth/logout")?.body).toEqual({ refreshToken: "refresh-1" });
    expect(tokens.saved.token).toBeNull();
  });

  test("saat offline gagal dan token tetap ada", async () => {
    const tokens = memoryTokens();
    const { api, server } = setup(tokens);
    await login(api);
    server.state.offline = true;

    await expect(failure(api.logout())).resolves.toBe(OFFLINE);
    expect(tokens.saved.token).toBe("refresh-1");
  });

  test("saat sedang memperpanjang tidak meninggalkan token", async () => {
    const tokens = memoryTokens("refresh-0");
    const { api, server } = setup(tokens);
    const refresh = held();
    server.state.override = ({ path }) => (path === "/auth/refresh" ? refresh.response : undefined);
    const restoring = api.restoreSession();
    await vi.waitFor(() => expect(server.count("/auth/refresh")).toBe(1));

    const leaving = api.logout();
    refresh.release(json({ accessToken: "akses-x", refreshToken: "refresh-x" }));
    await Promise.allSettled([restoring, leaving]);
    await leaving;
    expect(server.last("/auth/logout")?.body).toEqual({ refreshToken: "refresh-x" });
    expect(tokens.saved.token).toBeNull();
  });
});

describe("hapus akun", () => {
  test("DELETE /me dengan token, lalu tokennya dilupakan", async () => {
    const tokens = memoryTokens();
    const { api, server } = setup(tokens);
    await login(api);
    await api.deleteAccount();
    expect(server.last("/me")).toMatchObject({ method: "DELETE", token: server.state.token });
    expect(tokens.saved.token).toBeNull();
  });

  test.each<[string, (server: ReturnType<typeof fakeServer>) => void]>([
    ["offline", (server) => (server.state.offline = true)],
    [
      "server gagal",
      (server) => {
        server.state.override = ({ path }) =>
          path === "/me" ? json({ error: "internal", message: "Gagal" }, 500) : undefined;
      },
    ],
  ])("%s: galatnya diteruskan, token tetap ada", async (_name, breakIt) => {
    const tokens = memoryTokens();
    const { api, server } = setup(tokens);
    await login(api);
    breakIt(server as never);
    await expect(api.deleteAccount()).rejects.toThrow();
    expect(tokens.saved.token).toBe("refresh-1");
  });
});

describe("getInfo", () => {
  const info = {
    release: { version: "1.2.3", downloads: { android: "https://contoh.id/chatara.apk" } },
    announcement: "Server dirawat besok.",
  };

  test.each([
    ["web", undefined],
    ["mobile", memoryTokens()],
  ])("%s yang belum masuk: tanpa token dan tanpa memperpanjang login", async (_name, tokens) => {
    const { api, server } = setup(tokens);
    server.state.override = () => json(info);
    await expect(api.getInfo()).resolves.toEqual(info);
    expect(server.paths()).toEqual(["/info"]);
    expect(server.last("/info")).toMatchObject({ method: "GET", token: null });
  });

  test.each<[string, object]>([
    ["versi tidak wajar", { ...info, release: { ...info.release, version: "baru" } }],
    [
      "unduhan bukan https",
      { ...info, release: { version: "1.0.0", downloads: { linux: "http://contoh.id/a" } } },
    ],
    ["pengumuman kepanjangan", { ...info, announcement: "a".repeat(301) }],
    ["kosong", {}],
  ])("jawaban %s ditolak", async (_name, answer) => {
    const { api, server } = setup();
    server.state.override = () => json(answer);
    await expect(api.getInfo()).rejects.toThrow();
  });
});

describe("kegagalan", () => {
  test("server yang tidak menjawab dianggap offline setelah 15 detik", async () => {
    vi.useFakeTimers();
    vi.stubGlobal(
      "fetch",
      (_url: string, { signal }: RequestInit) =>
        new Promise((_resolve, reject) => {
          signal?.addEventListener("abort", () => reject(signal.reason));
        }),
    );
    const api = createApi({ device: { platform: "web", name: "Uji" } });
    const done = vi.fn();
    const message = failure(api.requestOtp(USER.phone)).finally(done);

    await vi.advanceTimersByTimeAsync(14_999);
    expect(done).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    await expect(message).resolves.toBe(OFFLINE);
  });

  test.each([200, 502])("jawaban bukan JSON (%i) dianggap offline", async (status) => {
    const { api, server } = setup();
    server.state.override = () => new Response("<html>Bad Gateway</html>", { status });
    await expect(failure(api.requestOtp(USER.phone))).resolves.toBe(OFFLINE);
  });

  test("pesan dari server diteruskan apa adanya", async () => {
    const { api, server } = setup();
    server.state.override = () => json({ error: "otp_wrong", message: "Kode salah." }, 401);
    await expect(failure(login(api))).resolves.toBe("Kode salah.");
  });

  test("error biasa memakai pesan umum", () => {
    expect(messageOf(new Error("boom"))).toBe("Terjadi kesalahan. Coba lagi.");
  });
});

describe("cari teman", () => {
  const phones = Array.from({ length: 1200 }, (_, i) => `+62812${String(i).padStart(7, "0")}`);
  const sent = (request: Request) => (request.body as { phones: string[] }).phones;

  test("tanpa nomor tidak mengirim permintaan", async () => {
    const { api, server } = setup();
    await expect(api.matchContacts([])).resolves.toEqual([]);
    expect(server.paths()).toEqual([]);
  });

  test("1.200 nomor dikirim per 500, hasilnya digabung", async () => {
    const { api, server } = setup();
    await login(api);
    server.state.override = (request) =>
      request.path === "/contacts/match" ? json([{ ...USER, phone: sent(request)[0] }]) : undefined;

    const users = await api.matchContacts(phones);
    const requests = server.state.requests.slice(1);
    expect(requests.map((request) => sent(request).length)).toEqual([500, 500, 200]);
    expect(requests.flatMap(sent)).toEqual(phones);
    expect(users.map((user) => user.phone)).toEqual([phones[0], phones[500], phones[1000]]);
  });

  test("gagal di tengah: seluruhnya gagal", async () => {
    const { api, server } = setup();
    await login(api);
    server.state.override = () =>
      server.count("/contacts/match") === 2
        ? json({ error: "rate_limited", message: "Terlalu sering." }, 429)
        : json([USER]);

    await expect(failure(api.matchContacts(phones))).resolves.toBe("Terlalu sering.");
    expect(server.count("/contacts/match")).toBe(2);
  });

  test("findUser dan openChat mengirim alamat dan isi yang benar", async () => {
    const { api, server } = setup();
    await login(api);
    const shown = {
      title: null,
      avatarKey: null,
      lastSeq: 0,
      joinedSeq: 0,
      members: [{ ...USER, role: "member", deliveredSeq: 0, readSeq: 0 }],
      isBlocked: false,
    };
    const chat = { id: crypto.randomUUID(), type: "direct", ...shown };
    server.state.override = ({ path }) => (path === "/conversations" ? json(chat) : undefined);

    await expect(api.findUser(USER.phone)).resolves.toEqual(USER);
    await expect(api.openChat(USER.id)).resolves.toMatchObject({ id: chat.id });
    expect(server.state.requests.slice(1).map(({ path, body }) => [path, body])).toEqual([
      ["/users/lookup", { phone: USER.phone }],
      ["/conversations", { type: "direct", userId: USER.id }],
    ]);
  });
});

describe("grup", () => {
  test("kelima permintaan memakai metode, alamat, dan isi yang benar", async () => {
    const { api, server } = setup();
    await login(api);
    const shown = {
      title: "Arisan",
      avatarKey: null,
      lastSeq: 0,
      joinedSeq: 0,
      members: [],
      isBlocked: false,
    };
    const group = { id: "g1", type: "group" as const, ...shown };
    server.state.override = () => json({ ...group, id: crypto.randomUUID() });

    await api.createGroup({ id: "g1", title: "Arisan", memberIds: ["u1"] });
    await api.updateGroup("g1", { title: "Baru" });
    await api.addMembers("g1", ["u2"]);
    await api.setRole("g1", "u2", "admin");
    await api.removeMember("g1", "u2");

    const sent = server.state.requests.slice(1);
    expect(sent.map(({ method, path, body }) => [method, path, body])).toEqual([
      ["POST", "/conversations", { type: "group", id: "g1", title: "Arisan", memberIds: ["u1"] }],
      ["PATCH", "/conversations/g1", { title: "Baru" }],
      ["POST", "/conversations/g1/members", { userIds: ["u2"] }],
      ["PATCH", "/conversations/g1/members/u2", { role: "admin" }],
      ["DELETE", "/conversations/g1/members/u2", undefined],
    ]);
    expect(sent.every((request) => request.token === server.state.token)).toBe(true);
  });
});

describe("privasi", () => {
  test("getPrivacy dan updatePrivacy memakai metode, alamat, dan isi yang benar", async () => {
    const { api, server } = setup();
    await login(api);
    server.state.override = ({ path }) =>
      path === "/me/privacy" ? json({ showsActivity: false }) : undefined;

    await expect(api.getPrivacy()).resolves.toEqual({ showsActivity: false });
    await expect(api.updatePrivacy({ showsActivity: false })).resolves.toEqual({
      showsActivity: false,
    });
    const sent = server.state.requests.slice(1);
    expect(sent.map(({ method, path, body }) => [method, path, body])).toEqual([
      ["GET", "/me/privacy", undefined],
      ["PATCH", "/me/privacy", { showsActivity: false }],
    ]);
    expect(sent.every((request) => request.token === server.state.token)).toBe(true);
  });
});

describe("blokir dan laporkan", () => {
  test("setBlocked dan report memakai metode, alamat, dan isi yang benar", async () => {
    const { api, server } = setup();
    await login(api);
    const chat = {
      id: crypto.randomUUID(),
      type: "direct",
      title: null,
      avatarKey: null,
      lastSeq: 0,
      joinedSeq: 0,
      members: [],
      isBlocked: true,
    };
    server.state.override = ({ path }) =>
      path === "/reports" ? new Response(null, { status: 204 }) : json(chat);

    await expect(api.setBlocked("u1", true)).resolves.toEqual(chat);
    await api.setBlocked("u1", false);
    await api.report({ userId: "u1", reason: "spam" });
    const sent = server.state.requests.slice(1);
    expect(sent.map(({ method, path, body }) => [method, path, body])).toEqual([
      ["PUT", "/blocks/u1", undefined],
      ["DELETE", "/blocks/u1", undefined],
      ["POST", "/reports", { userId: "u1", reason: "spam" }],
    ]);
    expect(sent.every((request) => request.token === server.state.token)).toBe(true);
  });
});

describe("notifikasi", () => {
  test("ambil kunci, simpan, dan hapus langganan", async () => {
    const { api, server } = setup();
    await login(api);
    server.state.override = ({ method, path }) => {
      if (path !== "/push") return undefined;
      return method === "GET"
        ? json({ webKey: "kunci", android: true })
        : new Response(null, { status: 204 });
    };
    const target = {
      type: "web" as const,
      endpoint: "https://fcm.googleapis.com/fcm/send/abc",
      keys: { p256dh: "A".repeat(87), auth: "A".repeat(22) },
    };

    await expect(api.getPushConfig()).resolves.toEqual({ webKey: "kunci", android: true });
    await api.savePushTarget(target);
    await api.removePushTarget();

    const sent = server.state.requests.slice(1);
    expect(sent.map(({ method, path, body }) => [method, path, body])).toEqual([
      ["GET", "/push", undefined],
      ["PUT", "/push", target],
      ["DELETE", "/push", undefined],
    ]);
    expect(sent.every((request) => request.token === server.state.token)).toBe(true);
  });
});

describe("masuk lewat QR", () => {
  const link = { code: "c".repeat(22), secret: "s".repeat(43), expiresIn: 180 };
  /** Kunci akun dari HP. Di sini isinya tidak dibuka, hanya bentuknya yang diperiksa. */
  const account = { identityKey: "k".repeat(43), message: { type: 0 as const, body: "isi" } };
  const claimed = (refreshToken?: string) =>
    json({
      accessToken: "akses-qr",
      refreshToken,
      user: USER,
      deviceId: crypto.randomUUID(),
      account,
    });

  test("createLink mengirim perangkat ini", async () => {
    const { api, server } = setup();
    server.state.override = () => json(link);
    await expect(api.createLink()).resolves.toEqual(link);
    expect(server.last("/auth/link")).toMatchObject({
      method: "POST",
      body: { device: { platform: "web", name: "Uji" } },
    });
  });

  test("claimLink null selama belum disetujui, token tidak berubah", async () => {
    const tokens = memoryTokens();
    const { api, server } = setup(tokens);
    server.state.override = () => new Response(null, { status: 204 });
    await expect(api.claimLink(link)).resolves.toBeNull();
    expect(server.last("/auth/link/claim")).toMatchObject({
      method: "POST",
      body: { code: link.code, secret: link.secret },
    });
    expect(tokens.saved.token).toBeNull();
  });

  test.each([
    ["mobile", "refresh-qr"],
    ["web", undefined],
  ])("claimLink di %s memakai token hasilnya", async (kind, refreshToken) => {
    const tokens = kind === "mobile" ? memoryTokens() : undefined;
    const { api, server } = setup(tokens);
    server.state.token = "akses-qr";
    server.state.override = ({ path }) =>
      path === "/auth/link/claim" ? claimed(refreshToken) : undefined;

    await expect(api.claimLink(link)).resolves.toEqual({ user: USER, account });
    expect(tokens?.saved.token).toBe(refreshToken);
    await api.listDevices();
    expect(server.last("/devices")?.token).toBe("akses-qr");
    expect(server.count("/auth/refresh")).toBe(0);
  });

  test("findLink dan approveLink memanggil alamat yang benar dengan token", async () => {
    const { api, server } = setup();
    await login(api);
    const device = { platform: "web", name: "Chrome" };
    server.state.override = ({ method }) =>
      method === "GET" ? json(device) : new Response(null, { status: 204 });

    await expect(api.findLink(link.code)).resolves.toEqual(device);
    await api.approveLink(link.code, account);
    const sent = server.state.requests.slice(1);
    expect(sent.map(({ method, path, body }) => [method, path, body])).toEqual([
      ["GET", `/link/${link.code}`, undefined],
      ["POST", `/link/${link.code}`, account],
    ]);
    expect(sent.every((request) => request.token === server.state.token)).toBe(true);
  });

  test("isOffline benar untuk gagal jaringan, salah untuk 404", async () => {
    const { api, server } = setup();
    const errorOf = () => api.claimLink(link).catch((error: unknown) => error);
    server.state.offline = true;
    expect(isOffline(await errorOf())).toBe(true);
    server.state.offline = false;
    server.state.override = () => json({ error: "not_found", message: "Hangus." }, 404);
    const gone = await errorOf();
    expect(isOffline(gone)).toBe(false);
    expect(messageOf(gone)).toBe("Hangus.");
    expect(isOffline(new Error("boom"))).toBe(false);
  });
});

describe("kunci enkripsi", () => {
  const key = "k".repeat(43);
  const signature = "s".repeat(86);

  test("getStatus, register, dan addPrekeys memakai alamat dan isi yang benar", async () => {
    const { api, server } = setup();
    await login(api);
    const status = {
      deviceId: crypto.randomUUID(),
      accountKey: null,
      identityKey: null,
      prekeyCount: 0,
    };
    server.state.override = ({ method }) =>
      method === "GET" ? json(status) : new Response(null, { status: 204 });
    const registered = {
      accountKey: key,
      identityKey: key,
      signingKey: key,
      certificate: signature,
      isReset: true,
    };
    const added = { prekeys: [{ key, signature }], fallback: { key, signature } };

    await expect(api.keys.getStatus()).resolves.toEqual(status);
    await api.keys.register(registered);
    await api.keys.addPrekeys(added);
    const sent = server.state.requests.slice(1);
    expect(sent.map(({ method, path, body }) => [method, path, body])).toEqual([
      ["GET", "/keys", undefined],
      ["PUT", "/keys", registered],
      ["POST", "/keys/prekeys", added],
    ]);
    expect(sent.every((request) => request.token === server.state.token)).toBe(true);
  });
});
