import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { Server, type Socket } from "socket.io";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { endCall } from "../src/endCall.ts";

const ID = "0190a000-0000-7000-8000-000000000001";
const cleanups: (() => unknown)[] = [];

/** Hanya timer yang dipalsukan. Sambungannya sungguhan. */
beforeEach(() => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
});
afterEach(async () => {
  vi.useRealTimers();
  for (const cleanup of cleanups.splice(0)) await cleanup();
});

/** `accepts` menentukan token mana yang diterima. */
async function fakeServer(accepts = (_: string) => true) {
  const http = createServer();
  const io = new Server(http);
  const tokens: string[] = [];
  const ended: unknown[] = [];
  const sockets: Socket[] = [];
  let disconnected = 0;
  io.use((socket, next) => {
    const { token } = socket.handshake.auth;
    tokens.push(token);
    next(accepts(token) ? undefined : new Error("unauthorized"));
  });
  io.on("connection", (socket) => {
    sockets.push(socket);
    socket.on("call:end", (id) => ended.push(id));
    socket.on("disconnect", () => disconnected++);
  });
  await new Promise<void>((resolve) => http.listen(0, resolve));
  cleanups.push(() => io.close());
  return {
    url: `http://localhost:${(http.address() as AddressInfo).port}`,
    tokens,
    ended,
    sockets,
    disconnected: () => disconnected,
  };
}
type FakeServer = Awaited<ReturnType<typeof fakeServer>>;

const api = () => ({
  accessToken: vi.fn(async (renew?: boolean) => (renew ? "baru" : "lama")),
});

function run(url: string, tokens = api()) {
  const state = { isDone: false };
  const done = endCall({ url, api: tokens, id: ID }).then(() => {
    state.isDone = true;
  });
  return { state, done, tokens };
}

const until = (check: () => boolean) =>
  vi.waitFor(() => expect(check()).toBe(true), { interval: 5 });
const sent = (server: FakeServer) => until(() => server.ended.length === 1);

describe("endCall", () => {
  test("mengirim call:end, selesai saat call:ended untuk id itu, lalu memutus", async () => {
    const server = await fakeServer();
    const { state, done } = run(server.url);
    await sent(server);
    expect(server.ended).toEqual([ID]);

    server.sockets[0]?.emit("call:ended", { callId: "lain", outcome: "declined" });
    // Dua arah, supaya kabar di atas pasti sudah sampai.
    server.sockets[0]?.emit("call:ended", { callId: "lain-2", outcome: "declined" });
    await vi.advanceTimersByTimeAsync(100);
    expect(state.isDone).toBe(false);

    server.sockets[0]?.emit("call:ended", { callId: ID, outcome: "declined" });
    await done;
    await until(() => server.disconnected() === 1);
  });

  test("tanpa kabar: selesai 3 detik setelah tersambung", async () => {
    const server = await fakeServer();
    const { state, done } = run(server.url);
    await sent(server);
    await vi.advanceTimersByTimeAsync(2000);
    expect(state.isDone).toBe(false);
    await vi.advanceTimersByTimeAsync(1000);
    await done;
    await until(() => server.disconnected() === 1);
  });

  test("ditolak server: dicoba sekali lagi dengan token baru", async () => {
    const server = await fakeServer((token) => token === "baru");
    const { done, tokens } = run(server.url);
    await sent(server);
    expect(server.tokens).toEqual(["lama", "baru"]);
    expect(tokens.accessToken.mock.calls).toEqual([[false], [true]]);
    server.sockets[0]?.emit("call:ended", { callId: ID, outcome: "declined" });
    await done;
  });

  test("tetap ditolak: hanya dua kali, selesai setelah 15 detik", async () => {
    const server = await fakeServer(() => false);
    const { state, done } = run(server.url);
    await until(() => server.tokens.length === 2);
    await vi.advanceTimersByTimeAsync(10_000);
    expect(state.isDone).toBe(false);
    await vi.advanceTimersByTimeAsync(5000);
    await done;
    expect(server.tokens).toEqual(["lama", "baru"]);
    expect(server.ended).toEqual([]);
  });

  test("server tidak terjangkau: resolve setelah 15 detik dan berhenti mencoba", async () => {
    const { state, done, tokens } = run("http://localhost:1");
    await vi.advanceTimersByTimeAsync(14_000);
    expect(state.isDone).toBe(false);
    await vi.advanceTimersByTimeAsync(1000);
    await done;
    const attempts = tokens.accessToken.mock.calls.length;
    await vi.advanceTimersByTimeAsync(60_000);
    expect(tokens.accessToken).toHaveBeenCalledTimes(attempts);
  });

  test("token gagal diambil: tetap resolve", async () => {
    const server = await fakeServer((token) => token !== undefined);
    const failing = { accessToken: vi.fn(() => Promise.reject(new Error("offline"))) };
    const { done } = run(server.url, failing);
    await until(() => server.tokens.length === 2);
    await vi.advanceTimersByTimeAsync(15_000);
    await done;
    expect(server.ended).toEqual([]);
  });
});
