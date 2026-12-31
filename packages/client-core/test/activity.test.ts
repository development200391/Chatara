import type { Member, Message, Presence } from "@chatara/shared";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { createActivity, describePresence, describeTyping } from "../src/activity.ts";
import type { LocalConversation } from "../src/store.ts";
import { conversation, message } from "./storeContract.ts";
import { uid } from "./uid.ts";

const [BUDI, CITRA] = [uid("budi"), uid("citra")];
const [CHAT_A, CHAT_B] = [uid("a"), uid("b")];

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
    const typing = (userId = BUDI, conversationId = CHAT_A) =>
      receive("typing", { conversationId, userId });
    /** Yang dikirim sejak panggilan sebelumnya. */
    const take = () => sent.splice(0);
    const setVisible = (value: boolean) => {
      visible = value;
    };
    return { activity, receive, connect, disconnect, typing, take, setVisible };
  }
  const from = (senderId: string): Message => ({ ...message(1, CHAT_A), senderId });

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
    const stop = me.activity.watch(BUDI);
    expect(me.take()).toEqual([["presence:watch", BUDI]]);

    me.disconnect();
    me.connect();
    expect(me.take()).toEqual([
      ["presence:active", true],
      ["presence:watch", BUDI],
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
    const stop = me.activity.watch(BUDI);
    me.activity.watch(CITRA);
    me.take();
    stop();
    expect(me.take()).toEqual([]);
    me.receive("presence", presence(CITRA));
    expect(me.activity.presenceOf(CITRA)).toEqual(presence(CITRA));
  });

  test("presence orang lain diabaikan; terputus mengosongkan semuanya", () => {
    const me = setup();
    const listener = vi.fn();
    const unsubscribe = me.activity.subscribe(listener);
    me.connect();
    me.activity.watch(BUDI);
    me.receive("presence", presence(CITRA));
    expect(me.activity.presenceOf(CITRA)).toBeUndefined();
    expect(listener).not.toHaveBeenCalled();

    const value: Presence = presence(BUDI);
    me.receive("presence", value);
    me.typing();
    expect(me.activity.presenceOf(BUDI)).toEqual(value);
    expect(listener).toHaveBeenCalledTimes(2);

    me.disconnect();
    expect(me.activity.presenceOf(BUDI)).toBeUndefined();
    expect(me.activity.typistsIn(CHAT_A)).toEqual([]);
    expect(listener).toHaveBeenCalledTimes(3);
    expect(vi.getTimerCount()).toBe(0);
    unsubscribe();
    me.typing();
    expect(listener).toHaveBeenCalledTimes(3);
  });

  test("reportTyping paling sering setiap 3 detik, dan 1 detik setelah mengirim", () => {
    const me = setup();
    me.activity.reportTyping(CHAT_A);
    expect(me.take()).toEqual([]);
    me.connect();
    me.take();

    me.activity.reportTyping(CHAT_A);
    vi.advanceTimersByTime(2999);
    me.activity.reportTyping(CHAT_A);
    expect(me.take()).toEqual([["typing", CHAT_A]]);
    vi.advanceTimersByTime(1);
    me.activity.reportTyping(CHAT_A);
    me.activity.reportTyping(CHAT_B);
    expect(me.take()).toEqual([
      ["typing", CHAT_A],
      ["typing", CHAT_B],
    ]);

    me.activity.resetTyping();
    vi.advanceTimersByTime(999);
    me.activity.reportTyping(CHAT_B);
    expect(me.take()).toEqual([]);
    vi.advanceTimersByTime(1);
    me.activity.reportTyping(CHAT_B);
    expect(me.take()).toEqual([["typing", CHAT_B]]);
  });

  test("yang mengetik hilang setelah 7 detik, diperpanjang kabar berikutnya", () => {
    const me = setup();
    me.typing();
    vi.advanceTimersByTime(5000);
    me.typing();
    vi.advanceTimersByTime(6999);
    expect(me.activity.typistsIn(CHAT_A)).toEqual([BUDI]);
    vi.advanceTimersByTime(1);
    expect(me.activity.typistsIn(CHAT_A)).toEqual([]);
  });

  test("typistsIn: array yang sama selama tidak berubah", () => {
    const me = setup();
    const empty = me.activity.typistsIn(CHAT_A);
    expect(me.activity.typistsIn(CHAT_A)).toBe(empty);
    me.typing();
    const one = me.activity.typistsIn(CHAT_A);
    me.typing();
    me.typing(CITRA, CHAT_B);
    expect(me.activity.typistsIn(CHAT_A)).toBe(one);
    me.typing(CITRA);
    expect(me.activity.typistsIn(CHAT_A)).toEqual([BUDI, CITRA]);
    expect(me.activity.typistsIn(CHAT_A)).not.toBe(one);
  });

  test("pesannya datang: yang mengetik langsung hilang, yang lain tetap", () => {
    const me = setup();
    me.typing();
    me.typing(CITRA);
    me.activity.noteMessage(from(BUDI));
    expect(me.activity.typistsIn(CHAT_A)).toEqual([CITRA]);
  });

  test("noteMessage mengulang watch kalau statusnya belum diketahui", () => {
    const me = setup();
    me.connect();
    me.activity.watch(BUDI);
    me.take();
    me.activity.noteMessage(from(CITRA));
    expect(me.take()).toEqual([]);
    me.activity.noteMessage(from(BUDI));
    expect(me.take()).toEqual([["presence:watch", BUDI]]);
    me.receive("presence", presence(BUDI));
    me.activity.noteMessage(from(BUDI));
    expect(me.take()).toEqual([]);
  });

  test("noteMessage mengulang watch setelah statusnya sempat disembunyikan", () => {
    const me = setup();
    me.connect();
    me.activity.watch(BUDI);
    me.receive("presence", { userId: BUDI, isOnline: false, lastSeenAt: null });
    me.take();
    me.activity.noteMessage(from(BUDI));
    expect(me.take()).toEqual([["presence:watch", BUDI]]);
  });
});
