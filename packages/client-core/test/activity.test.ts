import type { Member, Message, Presence } from "@chatara/shared";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { createActivity, describePresence, describeTyping } from "../src/activity.ts";
import type { LocalConversation } from "../src/store.ts";
import { conversation, message } from "./storeContract.ts";

// Dibuat dari waktu lokal, jadi hasilnya sama di zona waktu mana pun.
const local = (year: number, month: number, day: number, hour = 12, minute = 0) =>
  new Date(year, month - 1, day, hour, minute);
const now = local(2026, 3, 10, 15, 30);

const presence = (userId: string, isOnline = true, lastSeenAt: string | null = null) => ({
  userId,
  isOnline,
  lastSeenAt,
});

describe("describePresence", () => {
  test("online, walau ada lastSeenAt", () => {
    expect(describePresence(presence("budi", true, now.toISOString()), now)).toBe("online");
  });

  test.each([
    [local(2026, 3, 10, 9, 5), "terakhir dilihat 09.05"],
    [local(2026, 3, 9, 23, 59), "terakhir dilihat kemarin, 23.59"],
    [local(2026, 3, 8, 8, 0), "terakhir dilihat 8 Maret 2026, 08.00"],
  ])("%s", (seen, text) => {
    expect(describePresence(presence("budi", false, seen.toISOString()), now)).toBe(text);
  });

  test("tidak diketahui", () => {
    expect(describePresence(presence("budi", false), now)).toBeUndefined();
    expect(describePresence(undefined, now)).toBeUndefined();
  });
});

describe("describeTyping", () => {
  const member = (id: string): Member => ({
    id,
    phone: "+6281234567890",
    name: id,
    about: null,
    avatarKey: null,
    role: "member",
    deliveredSeq: 0,
    readSeq: 0,
  });
  const direct: LocalConversation = {
    ...conversation(),
    hasOlder: false,
    members: ["Budi", "Citra", "Dodi"].map(member),
  };
  const group = { ...direct, type: "group" as const };

  test("1-on-1 tanpa nama", () => {
    expect(describeTyping(direct, ["Budi"])).toBe("sedang mengetik");
  });

  test.each([
    [["Budi"], "Budi sedang mengetik"],
    [["Budi", "Citra"], "Budi dan Citra sedang mengetik"],
    [["Budi", "Citra", "Dodi"], "3 orang sedang mengetik"],
  ])("grup %j", (ids, text) => {
    expect(describeTyping(group, ids)).toBe(text);
  });

  test("tidak ada yang mengetik", () => {
    expect(describeTyping(direct, [])).toBeUndefined();
    expect(describeTyping(group, [])).toBeUndefined();
  });
});

describe("createActivity", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  /** Socket palsu: `sent` berisi yang dikirim, `receive` meniru kabar dari server. */
  function setup() {
    const handlers = new Map<string, (value?: unknown) => void>();
    const sent: [string, unknown][] = [];
    const socket = {
      connected: false,
      on: (event: string, handler: (value?: unknown) => void) => handlers.set(event, handler),
      emit: (event: string, value: unknown) => sent.push([event, value]),
    };
    let visible = true;
    const activity = createActivity(
      socket as unknown as Parameters<typeof createActivity>[0],
      () => visible,
    );
    const receive = (event: string, value?: unknown) => handlers.get(event)?.(value);
    const connect = () => {
      socket.connected = true;
      receive("connect");
    };
    const disconnect = () => {
      socket.connected = false;
      receive("disconnect");
    };
    const typing = (userId = "budi", conversationId = "a") =>
      receive("typing", { conversationId, userId });
    /** Yang dikirim sejak panggilan sebelumnya. */
    const take = () => sent.splice(0);
    const setVisible = (value: boolean) => {
      visible = value;
    };
    return { activity, receive, connect, disconnect, typing, take, setVisible };
  }
  const from = (senderId: string): Message => ({ ...message(1, "a"), senderId });

  test("presence:active saat tersambung dan saat reportVisibility", () => {
    const me = setup();
    me.activity.reportVisibility();
    expect(me.take()).toEqual([]);
    me.connect();
    me.setVisible(false);
    me.activity.reportVisibility();
    expect(me.take()).toEqual([
      ["presence:active", true],
      ["presence:active", false],
    ]);
  });

  test("watch mengirim ID, diulang setelah tersambung lagi, lalu berhenti dengan null", () => {
    const me = setup();
    me.connect();
    me.take();
    const stop = me.activity.watch("budi");
    expect(me.take()).toEqual([["presence:watch", "budi"]]);

    me.disconnect();
    me.connect();
    expect(me.take()).toEqual([
      ["presence:active", true],
      ["presence:watch", "budi"],
    ]);

    stop();
    expect(me.take()).toEqual([["presence:watch", null]]);
    me.disconnect();
    me.connect();
    expect(me.take()).toEqual([["presence:active", true]]);
  });

  test("berhenti dari watch lama tidak mematikan watch yang baru", () => {
    const me = setup();
    me.connect();
    const stop = me.activity.watch("budi");
    me.activity.watch("citra");
    me.take();
    stop();
    expect(me.take()).toEqual([]);
    me.receive("presence", presence("citra"));
    expect(me.activity.presenceOf("citra")).toEqual(presence("citra"));
  });

  test("presence orang lain diabaikan; terputus mengosongkan semuanya", () => {
    const me = setup();
    const listener = vi.fn();
    const unsubscribe = me.activity.subscribe(listener);
    me.connect();
    me.activity.watch("budi");
    me.receive("presence", presence("citra"));
    expect(me.activity.presenceOf("citra")).toBeUndefined();
    expect(listener).not.toHaveBeenCalled();

    const value: Presence = presence("budi");
    me.receive("presence", value);
    me.typing();
    expect(me.activity.presenceOf("budi")).toEqual(value);
    expect(listener).toHaveBeenCalledTimes(2);

    me.disconnect();
    expect(me.activity.presenceOf("budi")).toBeUndefined();
    expect(me.activity.typistsIn("a")).toEqual([]);
    expect(listener).toHaveBeenCalledTimes(3);
    expect(vi.getTimerCount()).toBe(0);
    unsubscribe();
    me.typing();
    expect(listener).toHaveBeenCalledTimes(3);
  });

  test("reportTyping paling sering setiap 3 detik, dan 1 detik setelah mengirim", () => {
    const me = setup();
    me.activity.reportTyping("a");
    expect(me.take()).toEqual([]);
    me.connect();
    me.take();

    me.activity.reportTyping("a");
    vi.advanceTimersByTime(2999);
    me.activity.reportTyping("a");
    expect(me.take()).toEqual([["typing", "a"]]);
    vi.advanceTimersByTime(1);
    me.activity.reportTyping("a");
    me.activity.reportTyping("b");
    expect(me.take()).toEqual([
      ["typing", "a"],
      ["typing", "b"],
    ]);

    me.activity.resetTyping();
    vi.advanceTimersByTime(999);
    me.activity.reportTyping("b");
    expect(me.take()).toEqual([]);
    vi.advanceTimersByTime(1);
    me.activity.reportTyping("b");
    expect(me.take()).toEqual([["typing", "b"]]);
  });

  test("yang mengetik hilang setelah 7 detik, diperpanjang kabar berikutnya", () => {
    const me = setup();
    me.typing();
    vi.advanceTimersByTime(5000);
    me.typing();
    vi.advanceTimersByTime(6999);
    expect(me.activity.typistsIn("a")).toEqual(["budi"]);
    vi.advanceTimersByTime(1);
    expect(me.activity.typistsIn("a")).toEqual([]);
  });

  test("typistsIn: array yang sama selama tidak berubah", () => {
    const me = setup();
    const empty = me.activity.typistsIn("a");
    expect(me.activity.typistsIn("a")).toBe(empty);
    me.typing();
    const one = me.activity.typistsIn("a");
    me.typing();
    me.typing("citra", "b");
    expect(me.activity.typistsIn("a")).toBe(one);
    me.typing("citra");
    expect(me.activity.typistsIn("a")).toEqual(["budi", "citra"]);
    expect(me.activity.typistsIn("a")).not.toBe(one);
  });

  test("pesannya datang: yang mengetik langsung hilang, yang lain tetap", () => {
    const me = setup();
    me.typing();
    me.typing("citra");
    me.activity.noteMessage(from("budi"));
    expect(me.activity.typistsIn("a")).toEqual(["citra"]);
  });

  test("noteMessage mengulang watch kalau statusnya belum diketahui", () => {
    const me = setup();
    me.connect();
    me.activity.watch("budi");
    me.take();
    me.activity.noteMessage(from("citra"));
    expect(me.take()).toEqual([]);
    me.activity.noteMessage(from("budi"));
    expect(me.take()).toEqual([["presence:watch", "budi"]]);
    me.receive("presence", presence("budi"));
    me.activity.noteMessage(from("budi"));
    expect(me.take()).toEqual([]);
  });

  test("noteMessage mengulang watch setelah statusnya sempat disembunyikan", () => {
    const me = setup();
    me.connect();
    me.activity.watch("budi");
    me.receive("presence", { userId: "budi", isOnline: false, lastSeenAt: null });
    me.take();
    me.activity.noteMessage(from("budi"));
    expect(me.take()).toEqual([["presence:watch", "budi"]]);
  });
});
