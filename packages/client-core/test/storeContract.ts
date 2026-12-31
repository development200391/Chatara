import type { Conversation, Member, Message } from "@chatara/shared";
import { beforeEach, describe, expect, test } from "vitest";
import { packFile } from "../src/file.ts";
import type { KeyStore } from "../src/keyring.ts";
import { unannouncedIn } from "../src/rules.ts";
import type { LocalMessage, LocalStore } from "../src/store.ts";
import { uid } from "./uid.ts";

export const USER = "ani";
export const A = "percakapan-a";
export const B = "percakapan-b";

export const conversation = (id = A, lastSeq = 0): Conversation => ({
  id,
  type: "direct",
  title: null,
  avatarKey: null,
  lastSeq,
  joinedSeq: 0,
  members: [],
  isBlocked: false,
});

export const at = (minute: number) => new Date(Date.UTC(2026, 0, 1, 0, minute)).toISOString();

export const message = (seq: number, conversationId = A): Message => ({
  id: `${conversationId}-${String(seq).padStart(4, "0")}`,
  conversationId,
  seq,
  senderId: "budi",
  kind: "text",
  targetId: null,
  enc: 0,
  payload: `pesan ${seq}`,
  createdAt: at(seq),
});

export const pending = (id: string, minute = 100, conversationId = A): LocalMessage => ({
  id,
  conversationId,
  senderId: USER,
  kind: "text",
  targetId: null,
  enc: 0,
  payload: id,
  createdAt: at(minute),
  status: "pending",
});

export const page = (seqs: number[], hasMore = false, conversationId = A) => ({
  messages: seqs.map((seq) => message(seq, conversationId)),
  hasMore,
});

/** Perintah hapus yang dipakai `erase`. */
export const remove = (targetId: string, senderId = "budi"): Message => ({
  ...message(99),
  id: `hapus-${targetId}`,
  senderId,
  kind: "delete",
  targetId,
  payload: "",
});

export const boundsOf = async (store: LocalStore) => {
  const known = await store.getConversation(A);
  return [known?.firstSeq, known?.syncedSeq, known?.lastSeq, known?.hasOlder];
};

/** Perilaku yang harus sama di semua `LocalStore`. `open` memberi penyimpanan yang masih kosong. */
export function testStore(open: () => LocalStore | Promise<LocalStore>) {
  let store: LocalStore;
  beforeEach(async () => {
    store = await open();
  });

  const seqs = async (conversationId = A, limit = 100) =>
    (await store.listMessages(conversationId, limit)).map((each) => each.seq);

  const bounds = () => boundsOf(store);

  describe("saveConversations", () => {
    test("percakapan baru tanpa pesan langsung sinkron", async () => {
      await store.saveConversations([conversation()]);
      expect(await bounds()).toEqual([undefined, 0, 0, false]);
    });

    test("percakapan baru berisi pesan belum sinkron", async () => {
      await store.saveConversations([conversation(A, 5)]);
      expect(await bounds()).toEqual([undefined, undefined, 5, false]);
    });

    test("simpan ulang tidak mengubah batas, lastSeq tidak turun", async () => {
      await store.saveConversations([conversation(A, 6)]);
      await store.saveNewer(A, page([4, 5, 6], true));
      await store.saveConversations([{ ...conversation(A, 9), title: "Baru" }]);
      expect(await bounds()).toEqual([4, 6, 9, true]);
      expect((await store.getConversation(A))?.title).toBe("Baru");
      await store.saveConversations([conversation(A, 0)]);
      expect(await bounds()).toEqual([4, 6, 9, true]);
    });

    test("data lama ber-lastSeq 0 tidak menandai percakapan yang belum sinkron", async () => {
      await store.saveConversations([conversation(A, 5)]);
      await store.saveConversations([conversation(A, 0)]);
      expect(await bounds()).toEqual([undefined, undefined, 5, false]);
    });
  });

  describe("grup", () => {
    const member = (id: string, role: Member["role"] = "member"): Member => ({
      id,
      phone: "+6281200000001",
      name: id,
      about: null,
      avatarKey: null,
      role,
      deliveredSeq: 0,
      readSeq: 0,
    });
    const rolesOf = async () =>
      (await store.getConversation(A))?.members.map((each) => [each.id, each.role]);

    test("masuk lagi: pesan selama di luar tidak ditunggu, yang lama tetap ada", async () => {
      await store.saveConversations([conversation()]);
      await store.receive(message(1));
      await store.receive(message(2));
      await store.saveConversations([{ ...conversation(A, 10), joinedSeq: 9 }]);
      expect(await bounds()).toEqual([1, 9, 10, false]);
      expect(await store.receive(message(10))).toBe(true);
      expect(await seqs()).toEqual([1, 2, 10]);
    });

    const group = (lastSeq: number, ...members: Member[]) => ({
      ...conversation(A, lastSeq),
      type: "group" as const,
      members,
    });
    const leftSeqsOfA = async () => (await store.getConversation(A))?.leftSeqs;

    test("anggota yang hilang dari server tetap ada sebagai left", async () => {
      const members = [member(USER, "admin"), member("budi")];
      await store.saveConversations([group(0, ...members)]);
      await store.saveConversations([group(4, member(USER, "admin"))]);
      expect(await rolesOf()).toEqual([
        [USER, "admin"],
        ["budi", "left"],
      ]);
      // Sampai catatannya datang, dianggap keluar pada nomor terakhir saat itu.
      expect(await leftSeqsOfA()).toEqual({ budi: 4 });
      // Masuk lagi: peran mengikuti server.
      await store.saveConversations([group(4, ...members)]);
      expect(await rolesOf()).toEqual([
        [USER, "admin"],
        ["budi", "member"],
      ]);
    });

    test("chat berdua: anggota yang hilang atau baru tidak mengubah apa pun", async () => {
      const members = [member(USER), member("budi")];
      await store.saveConversations([{ ...conversation(), members }]);
      for (const next of [[member(USER)], [member(USER), member("eve")]]) {
        await store.saveConversations([{ ...conversation(), members: next }]);
        expect(await rolesOf()).toEqual([
          [USER, "member"],
          ["budi", "member"],
        ]);
      }
    });

    const [ani, budi, cici] = [uid("ani"), uid("budi"), uid("cici")];
    const added = (seq: number, userId: string): Message => ({
      ...message(seq),
      kind: "system",
      payload: JSON.stringify({ type: "added", userIds: [userId] }),
    });
    const unannounced = async () => {
      const known = await store.getConversation(A);
      return known ? unannouncedIn(known) : [];
    };
    const start = () => store.saveConversations([group(0, member(ani), member(budi))]);
    const withCici = (lastSeq: number) => group(lastSeq, member(ani), member(budi), member(cici));

    test("anggota baru tanpa catatan diberitahukan, sampai diterima", async () => {
      await start();
      expect(await unannounced()).toEqual([]);
      await store.saveConversations([withCici(0)]);
      expect(await unannounced()).toEqual([cici]);
      await store.acceptMembers(A, [cici]);
      expect(await unannounced()).toEqual([]);
      // Yang sebelumnya sudah diketahui tidak hilang.
      expect((await store.getConversation(A))?.announcedIds?.toSorted()).toEqual(
        [ani, budi, cici].toSorted(),
      );
    });

    test("dua tanpa catatan, disetujui satu: yang lain tetap diberitahukan", async () => {
      const dodi = uid("dodi");
      await start();
      await store.saveConversations([
        group(0, member(ani), member(budi), member(cici), member(dodi)),
      ]);
      await store.acceptMembers(A, [cici]);
      expect(await unannounced()).toEqual([dodi]);
    });

    test.each<[string, () => Promise<unknown>]>([
      ["bersamaan", () => store.saveConversations([withCici(1)], [added(1, cici)])],
      [
        "lewat receive",
        async () => {
          await store.saveConversations([withCici(1)]);
          await store.receive(added(1, cici));
        },
      ],
      [
        "lewat saveNewer",
        async () => {
          await store.saveConversations([withCici(1)]);
          await store.saveNewer(A, { messages: [added(1, cici)], hasMore: false });
        },
      ],
    ])("catatan added %s: tidak diberitahukan", async (_name, arrive) => {
      await start();
      await arrive();
      expect(await unannounced()).toEqual([]);
    });

    const note = (seq: number, event: object, senderId = ani): Message => ({
      ...message(seq),
      senderId,
      kind: "system",
      payload: JSON.stringify(event),
    });
    const gone = (id: string): Member => member(id, "left");
    const leftSeqOf = async (id: string) => (await leftSeqsOfA())?.[id];
    const syncedSeq = async () => (await store.getConversation(A))?.syncedSeq;

    test.each([
      ["removed", (seq: number) => note(seq, { type: "removed", userId: cici })],
      ["left", (seq: number) => note(seq, { type: "left" }, cici)],
    ])("keluar dengan catatan %s, muncul lagi tanpa catatan: diberitahukan", async (_n, exit) => {
      await start();
      await store.saveConversations([withCici(1)], [added(1, cici)]);
      await store.receive(exit(2));
      expect(await leftSeqOf(cici)).toBe(2);
      await store.saveConversations([withCici(2)]);
      expect(await unannounced()).toEqual([cici]);
    });

    test("hilang dari daftar tanpa catatan, muncul lagi: diberitahukan", async () => {
      await start();
      await store.saveConversations([withCici(1)], [added(1, cici)]);
      await store.saveConversations([group(1, member(ani), member(budi))]);
      await store.saveConversations([withCici(1)]);
      expect(await unannounced()).toEqual([cici]);
    });

    test("pertama terlihat sudah keluar: kembalinya diberitahukan", async () => {
      await store.saveConversations([group(0, member(ani), gone(cici))]);
      await store.saveConversations([group(0, member(ani), member(cici))]);
      expect(await unannounced()).toEqual([cici]);
    });

    test("catatan yang datang bersamaan tersimpan di chat", async () => {
      await start();
      await store.saveConversations([withCici(2)], [added(1, cici), added(2, cici)]);
      expect(await seqs()).toEqual([1, 2]);
      expect(await syncedSeq()).toBe(2);
    });

    test.each<[string, () => Message]>([
      ["bukan system", () => ({ ...added(1, cici), kind: "text" })],
      ["terkunci", () => ({ ...added(1, cici), enc: 1 })],
      ["nomornya melompat", () => added(2, cici)],
      ["percakapan lain", () => ({ ...added(1, cici), conversationId: B })],
    ])("catatan bersamaan yang %s: tidak disimpan dan tidak dihitung", async (_name, make) => {
      await start();
      await store.saveConversations([withCici(2)], [make()]);
      expect(await seqs()).toEqual([]);
      expect(await unannounced()).toEqual([cici]);
    });

    test("catatan yang nomornya sudah lewat atau ID-nya sudah ada tidak dihitung", async () => {
      await start();
      await store.receive(message(1));
      await store.saveConversations([withCici(2)]);
      expect(await store.receive(added(1, cici))).toBe(true);
      expect(await store.receive({ ...added(2, cici), id: message(1).id })).toBe(true);
      expect(await unannounced()).toEqual([cici]);
      expect(await seqs()).toEqual([1]);
    });

    test("leftSeqs: pertama terlihat sudah keluar diisi lastSeq", async () => {
      await store.saveConversations([group(5, member(ani), gone(cici))]);
      expect(await leftSeqsOfA()).toEqual({ [cici]: 5 });
    });

    test("leftSeqs: mantan anggota yang baru muncul belakangan tidak diisi", async () => {
      await start();
      await store.saveConversations([group(5, member(ani), member(budi), gone(cici))]);
      expect(await leftSeqsOfA()).toEqual({});
    });

    test("leftSeqs: catatan keluar untuk yang tidak diakui diabaikan", async () => {
      await start();
      await store.receive(note(1, { type: "removed", userId: cici }));
      expect(await leftSeqsOfA()).toEqual({});
    });

    const announced = async () => (await store.getConversation(A))?.announcedIds?.toSorted();
    const listed = async () => (await store.listChats()).map((each) => each.conversation.id);

    test("startGroup: yang diselipkan server jadi asing", async () => {
      await store.startGroup(group(0, member(ani), member(budi)));
      await store.saveConversations([withCici(0)]);
      expect(await announced()).toEqual([ani, budi].toSorted());
      expect(await unannounced()).toEqual([cici]);
    });

    test("startGroup diulang saat draf: pilihannya diganti", async () => {
      await store.startGroup(group(0, member(ani), member(budi)));
      await store.startGroup(group(0, member(ani), member(cici)));
      expect(await announced()).toEqual([ani, cici].toSorted());
      expect(await unannounced()).toEqual([]);
      expect(await leftSeqsOfA()).toEqual({});
    });

    test("startGroup untuk grup yang sudah ada di server tidak mengubah apa pun", async () => {
      await start();
      await store.saveConversations([group(1, member(ani), member(budi))]);
      const before = await store.getConversation(A);
      await store.startGroup(group(0, member(ani), member(cici)));
      expect(await store.getConversation(A)).toEqual(before);
    });

    test("draf tidak tampil di daftar chat sampai lastSeq minimal 1", async () => {
      await store.startGroup(group(0, member(ani)));
      expect(await listed()).toEqual([]);
      expect(await store.getConversation(A)).toBeDefined();
      await store.saveConversations([group(1, member(ani))]);
      expect(await listed()).toEqual([A]);
    });

    test("leftSeqs: dibatasi syncedSeq setelah halaman lengkap", async () => {
      await store.saveConversations([group(9, member(ani), gone(budi))]);
      await store.saveNewer(A, page([1, 2, 3], true));
      expect(await leftSeqOf(budi)).toBe(3);
      await store.saveNewer(A, page([4]));
      expect(await leftSeqOf(budi)).toBe(3);
    });

    test("delete dan edit tidak mengubah catatan system", async () => {
      await start();
      const system = added(1, cici);
      await store.receive(system);
      const change = (seq: number, kind: "edit" | "delete"): Message => ({
        ...message(seq),
        senderId: system.senderId,
        kind,
        targetId: system.id,
        payload: kind === "edit" ? "palsu" : "",
      });
      await store.receive(change(2, "edit"));
      await store.receive(change(3, "delete"));
      expect(await store.erase([remove(system.id, system.senderId)])).toEqual([]);
      expect(await store.listMessages(A, 10)).toEqual([{ ...system, status: "sent" }]);
    });

    test("catatan di halaman lama tidak mengubah anggota", async () => {
      await store.saveConversations([group(5, member(ani), member(budi))]);
      await store.saveNewer(A, page([5], true));
      await store.saveConversations([withCici(5)]);
      await store.saveOlder(A, { messages: [added(4, cici)], hasMore: true });
      expect(await seqs()).toEqual([4, 5]);
      expect(await unannounced()).toEqual([cici]);
    });
    test("acceptMembers untuk percakapan tidak dikenal tidak menambah apa pun", async () => {
      await store.acceptMembers(A, [cici]);
      expect(await store.getConversation(A)).toBeUndefined();
    });
  });

  describe("nomor dari server", () => {
    const inserted = (seq: number) => ({ ...message(seq), id: "sisipan" });

    test("receive: nomor yang sudah lewat berhasil tanpa menyimpan", async () => {
      await store.saveConversations([conversation()]);
      await store.receive(message(1));
      await store.receive(message(2));
      expect(await store.receive(inserted(1))).toBe(true);
      expect(await seqs()).toEqual([1, 2]);
      expect(await bounds()).toEqual([1, 2, 2, false]);
    });

    test("saveNewer dan saveOlder membuang yang di luar rentangnya", async () => {
      await store.saveConversations([conversation(A, 6)]);
      await store.saveNewer(A, page([5, 6], true));
      await store.saveNewer(A, { messages: [inserted(6), message(7)], hasMore: false });
      expect(await seqs()).toEqual([5, 6, 7]);
      const older = { ...message(5), id: "sisipan-lama" };
      await store.saveOlder(A, { messages: [message(4), older], hasMore: true });
      expect(await seqs()).toEqual([4, 5, 6, 7]);
    });

    test.each([
      ["terbalik", [6, 5]],
      ["kembar", [5, 5]],
    ])("halaman %s ditolak utuh", async (_name, order) => {
      await store.saveConversations([conversation(A, 8)]);
      await expect(store.saveNewer(A, page(order))).rejects.toThrow("Urutan");
      expect(await seqs()).toEqual([]);
      await store.saveNewer(A, page([7, 8], true));
      await expect(store.saveOlder(A, page(order))).rejects.toThrow("Urutan");
      expect(await seqs()).toEqual([7, 8]);
    });
  });

  describe("foto", () => {
    const person = (id: string, avatarKey: string | null): Member => ({
      id,
      phone: "+6281200000001",
      name: id,
      about: null,
      avatarKey,
      role: "member",
      deliveredSeq: 0,
      readSeq: 0,
    });
    const withPhotos = (id: string, avatarKey: string | null, ...members: Member[]) => ({
      ...conversation(id),
      avatarKey,
      members,
    });
    const membersOf = async (id: string) => (await store.getConversation(id))?.members;

    test("saveConversations: hasilnya foto grup dan foto profil yang diganti", async () => {
      const first = withPhotos(A, "grup-1", person(USER, "ani-1"), person("budi", null));
      expect(await store.saveConversations([first])).toEqual([]);
      expect(await store.saveConversations([first])).toEqual([]);
      const next = withPhotos(A, "grup-2", person(USER, "ani-1"), person("budi", "budi-1"));
      expect(await store.saveConversations([next])).toEqual(["grup-1"]);
      const removed = withPhotos(A, null, person(USER, null), person("budi", "budi-1"));
      expect((await store.saveConversations([removed])).toSorted()).toEqual(["ani-1", "grup-2"]);
    });

    test("saveConversations: foto anggota yang hilang dari server tidak dihapus", async () => {
      await store.saveConversations([withPhotos(A, null, person("budi", "budi-1"))]);
      expect(await store.saveConversations([withPhotos(A, null)])).toEqual([]);
    });

    test("saveUser: profil berubah di semua percakapannya, peran tetap", async () => {
      await store.saveConversations([
        withPhotos(A, null, person("budi", "budi-1"), person("citra", "citra-1")),
        withPhotos(B, "grup", { ...person("budi", "budi-1"), role: "admin" }),
        withPhotos("lain", null, person("citra", "citra-1")),
      ]);
      await store.receive(message(1));
      const { role: _, ...budi } = { ...person("budi", "budi-2"), name: "Budi Baru" };

      expect([...new Set(await store.saveUser(budi))]).toEqual(["budi-1"]);
      expect(await membersOf(A)).toEqual([{ ...budi, role: "member" }, person("citra", "citra-1")]);
      expect(await membersOf(B)).toEqual([{ ...budi, role: "admin" }]);
      expect(await membersOf("lain")).toEqual([person("citra", "citra-1")]);
      expect((await store.getConversation(B))?.avatarKey).toBe("grup");
      expect(await bounds()).toEqual([1, 1, 1, false]);
      expect(await store.saveUser(budi)).toEqual([]);
    });

    test("saveUser: akun yang dihapus tersimpan tanpa nomor, fotonya diganti", async () => {
      await store.saveConversations([withPhotos(A, null, person("budi", "budi-1"))]);
      const { role: _, ...budi } = { ...person("budi", null), phone: null, name: null };
      expect(await store.saveUser(budi)).toEqual(["budi-1"]);
      expect(await membersOf(A)).toEqual([{ ...budi, role: "member" }]);
      expect((await store.listChats())[0]?.conversation.members[0]?.phone).toBeNull();
    });

    test("saveConversations: anggota tanpa nomor tersimpan", async () => {
      const gone = { ...person("budi", null), phone: null };
      await store.saveConversations([withPhotos(A, null, gone)]);
      expect(await membersOf(A)).toEqual([gone]);
    });

    test("saveUser: orang yang tidak dikenal tidak menambah apa pun", async () => {
      await store.saveConversations([withPhotos(A, null, person("budi", null))]);
      const { role: _, ...other } = person("dodi", "dodi-1");
      expect(await store.saveUser(other)).toEqual([]);
      expect(await membersOf(A)).toEqual([person("budi", null)]);
    });
  });

  test("isBlocked tersimpan dan mengikuti data server terbaru", async () => {
    for (const isBlocked of [true, false]) {
      await store.saveConversations([{ ...conversation(), isBlocked }]);
      expect((await store.getConversation(A))?.isBlocked).toBe(isBlocked);
      expect((await store.listChats())[0]?.conversation.isBlocked).toBe(isBlocked);
    }
  });

  describe("centang dan belum dibaca", () => {
    const member = (id: string, deliveredSeq = 0, readSeq = 0): Member => ({
      id,
      phone: "+6281200000001",
      name: id,
      about: null,
      avatarKey: null,
      role: "member",
      deliveredSeq,
      readSeq,
    });
    const both = (lastSeq = 0) => ({
      ...conversation(A, lastSeq),
      members: [member(USER), member("budi")],
    });
    const receipt = (userId: string, type: "delivered" | "read", seq: number) => ({
      conversationId: A,
      userId,
      type,
      seq,
    });
    const seqsOf = async () =>
      (await store.getConversation(A))?.members.map((each) => [
        each.id,
        each.deliveredSeq,
        each.readSeq,
      ]);
    const unread = async () => (await store.listChats())[0]?.unread;

    test("saveReceipts: nomor anggota itu saja yang naik, tidak pernah turun", async () => {
      await store.saveConversations([both()]);
      await store.saveReceipts([receipt("budi", "delivered", 5)]);
      await store.saveReceipts([receipt("budi", "read", 3)]);
      await store.saveReceipts([receipt("budi", "delivered", 1)]);
      await store.saveReceipts([receipt("budi", "read", 2)]);
      expect(await seqsOf()).toEqual([
        [USER, 0, 0],
        ["budi", 5, 3],
      ]);
      await store.saveReceipts([receipt("budi", "read", 7)]);
      expect((await seqsOf())?.[1]).toEqual(["budi", 7, 7]);
    });

    test("saveReceipts: percakapan atau orang yang tidak dikenal diabaikan", async () => {
      await store.saveReceipts([receipt("budi", "read", 1)]);
      expect(await store.getConversation(A)).toBeUndefined();
      await store.saveConversations([both()]);
      await store.saveReceipts([receipt("dodi", "read", 1)]);
      expect(await store.getConversation(A)).toMatchObject({ members: both().members });
    });

    test("saveReceipts: beberapa sekaligus, untuk beberapa percakapan", async () => {
      await store.saveConversations([both(), { ...both(), id: B }]);
      await store.saveReceipts([
        receipt("budi", "delivered", 4),
        receipt("dodi", "read", 9),
        receipt("budi", "read", 2),
        { ...receipt(USER, "read", 3), conversationId: B },
        receipt("budi", "delivered", 1),
      ]);
      expect((await seqsOf())?.[1]).toEqual(["budi", 4, 2]);
      expect((await store.getConversation(B))?.members[0]).toMatchObject({ readSeq: 3 });
      await store.saveReceipts([]);
    });

    test("data server yang lebih lama tidak menurunkan nomor", async () => {
      await store.saveConversations([both()]);
      await store.saveReceipts([receipt("budi", "read", 4)]);
      await store.saveConversations([both()]);
      expect((await seqsOf())?.[1]).toEqual(["budi", 4, 4]);
    });

    test("unread: pesan orang lain setelah yang dibaca; sendiri dan system tidak", async () => {
      await store.saveConversations([both()]);
      expect(await unread()).toBe(0);
      await store.receive(message(1));
      await store.receive({ ...message(2), senderId: USER });
      await store.receive({ ...message(3), kind: "system" });
      await store.receive(message(4));
      await store.addPending(pending("p1"));
      expect(await unread()).toBe(2);

      // Bacaan orang lain tidak mengubah hitungan sendiri.
      await store.saveReceipts([receipt("budi", "read", 4)]);
      await store.saveReceipts([receipt(USER, "delivered", 4)]);
      expect(await unread()).toBe(2);
      await store.saveReceipts([receipt(USER, "read", 1)]);
      expect(await unread()).toBe(1);
      await store.saveReceipts([receipt(USER, "read", 4)]);
      expect(await unread()).toBe(0);
    });

    test("unread: dari panggilan hanya yang tak terjawab dan bukan milik sendiri", async () => {
      await store.saveConversations([both()]);
      const call = (seq: number, outcome: string, senderId = "budi"): Message => ({
        ...message(seq),
        senderId,
        kind: "call",
        payload: JSON.stringify({
          id: "0190a000-0000-7000-8000-000000000001",
          kind: "voice",
          outcome,
          seconds: 0,
        }),
      });
      await store.receive(call(1, "answered"));
      await store.receive(call(2, "declined"));
      expect(await unread()).toBe(0);
      await store.receive(call(3, "missed"));
      await store.receive(call(4, "busy"));
      await store.receive(call(5, "missed", USER));
      await store.receive(call(6, "busy", USER));
      expect(await unread()).toBe(2);
    });

    test("unread dihitung per percakapan, mulai dari nomor dari server", async () => {
      const read = { ...both(), members: [member(USER, 1, 1), member("budi")] };
      await store.saveConversations([read, { ...both(), id: B }]);
      await store.receive(message(1));
      await store.receive(message(2));
      await store.receive(message(1, B));
      const chats = await store.listChats();
      expect(Object.fromEntries(chats.map((each) => [each.conversation.id, each.unread]))).toEqual({
        [A]: 1,
        [B]: 1,
      });
    });
  });

  describe("balas, edit, dan hapus", () => {
    const change = (seq: number, kind: "edit" | "delete", of: number): Message => ({
      ...message(seq),
      kind,
      targetId: message(of).id,
      payload: kind === "edit" ? `edit ${seq}` : "",
    });
    const reply = (seq: number, of: number) => ({ ...message(seq), targetId: message(of).id });
    const fill = async (...all: Message[]) => {
      await store.saveConversations([conversation()]);
      for (const each of all) expect(await store.receive(each)).toBe(true);
    };
    const shown = async (limit = 100) =>
      (await store.listMessages(A, limit)).map((each) => [each.seq ?? each.id, each.payload]);

    test("listMessages: tanpa edit dan delete, isinya sudah diterapkan", async () => {
      await fill(message(1), message(2), change(3, "edit", 1), change(4, "delete", 2));
      expect(await shown()).toEqual([
        [1, "edit 3"],
        [2, ""],
      ]);
      expect((await store.listMessages(A, 1)).map((each) => each.seq)).toEqual([2]);
    });

    test("limit hanya menghitung pesan yang tampil", async () => {
      await fill(message(1), message(2), change(3, "edit", 1), change(4, "edit", 1));
      expect(await shown(2)).toEqual([
        [1, "edit 4"],
        [2, "pesan 2"],
      ]);
    });

    test("perubahan yang belum terkirim langsung terlihat dan tidak tampil sendiri", async () => {
      await fill({ ...message(1), senderId: USER });
      const edit = { ...pending("p1"), kind: "edit", targetId: message(1).id, payload: "baru" };
      await store.addPending(edit);
      const list = await store.listMessages(A, 10);
      expect(list).toHaveLength(1);
      expect(list[0]).toMatchObject({ payload: "baru", isEdited: true, isChanging: true });
      expect((await store.listOutbox()).map((each) => [each.id, each.targetId])).toEqual([
        ["p1", message(1).id],
      ]);
      expect(await store.countUnsent()).toBe(1);
      expect((await store.listChats())[0]?.last).toMatchObject({
        id: message(1).id,
        payload: "baru",
      });
    });

    test("listChats: last memakai hasil edit, unread tanpa edit dan delete", async () => {
      const member: Member = {
        id: USER,
        phone: "+6281200000001",
        name: null,
        about: null,
        avatarKey: null,
        role: "member",
        deliveredSeq: 0,
        readSeq: 0,
      };
      await store.saveConversations([{ ...conversation(), members: [member] }]);
      for (const each of [message(1), message(2), change(3, "edit", 2), change(4, "delete", 1)]) {
        await store.receive(each);
      }
      const [chat] = await store.listChats();
      expect(chat?.last).toMatchObject({ seq: 2, payload: "edit 3", isEdited: true });
      expect(chat?.unread).toBe(2);
    });

    test("listChats: chat tanpa pesan yang tampil tidak gagal", async () => {
      await store.saveConversations([conversation(A, 2), conversation(B)]);
      await store.saveNewer(A, { messages: [change(2, "delete", 1)], hasMore: true });
      const chats = await store.listChats();
      expect(chats.map((each) => each.last)).toEqual([undefined, undefined]);
      expect(await store.listMessages(A, 10)).toEqual([]);
    });

    test("findMessages: yang ada saja, dengan hasil editnya", async () => {
      await fill(message(1), message(2), change(3, "edit", 1));
      const found = await store.findMessages([message(1).id, "tidak-ada"]);
      expect(found.map((each) => [each.seq, each.payload])).toEqual([[1, "edit 3"]]);
      expect(await store.findMessages([])).toEqual([]);
    });

    test("erase: pesan dan editannya kosong, balasannya utuh, ID file dikembalikan", async () => {
      const file = {
        id: "01890a5d-ac96-774b-bcce-b302099a8057",
        size: 1,
        kind: "file" as const,
        name: "a.pdf",
        secret: { key: "A".repeat(43), digest: "" },
      };
      // ID file sama dengan ID pesannya.
      const document = { ...message(1), id: file.id, kind: "file", payload: packFile(file) };
      const toDocument = { ...message(5), targetId: document.id };
      await fill(document, message(2), change(3, "edit", 2), reply(4, 2), toDocument);

      const deletes = [remove(document.id), remove(message(2).id), remove("tidak-ada")];
      expect(await store.erase(deletes)).toEqual([file.id]);
      expect(await shown()).toEqual([
        [1, ""],
        [2, ""],
        [4, "pesan 4"],
        [5, "pesan 5"],
      ]);
      // Diulang tidak mengembalikan file yang sama.
      expect(await store.erase([remove(document.id)])).toEqual([]);
      expect(await store.erase([])).toEqual([]);
    });

    test("erase: perintah hapus orang lain tidak berlaku", async () => {
      await fill(message(1), change(2, "edit", 1));
      expect(await store.erase([remove(message(1).id, USER)])).toEqual([]);
      expect(await shown()).toEqual([[1, "edit 2"]]);
    });

    test("edit orang lain tidak diterapkan", async () => {
      await fill(message(1), { ...change(2, "edit", 1), senderId: USER });
      expect(await shown()).toEqual([[1, "pesan 1"]]);
    });
  });

  describe("pesan terkunci", () => {
    const sealed = (seq: number, extra: Partial<Message> = {}): Message => ({
      ...message(seq),
      enc: 1,
      payload: `kunci ${seq}`,
      ...extra,
    });
    const fill = async (...all: Message[]) => {
      await store.saveConversations([conversation()]);
      for (const each of all) await store.receive(each);
    };
    const locked = async () => (await store.listLocked()).map((each) => each.seq).toSorted();
    const contents = async () =>
      (await store.listMessages(A, 10)).map((each) => [each.enc, each.payload]);
    const opened = (seq: number, extra: Partial<LocalMessage> = {}): LocalMessage => ({
      ...message(seq),
      status: "sent",
      ...extra,
    });

    test("listLocked: hanya yang terkunci dan masih berisi, termasuk edit dan delete", async () => {
      const target = message(1).id;
      await fill(
        message(1),
        sealed(2),
        sealed(3, { payload: "" }),
        sealed(4, { kind: "edit", targetId: target }),
        sealed(5, { kind: "delete", targetId: target }),
      );
      expect(await locked()).toEqual([2, 4, 5]);
      // Edit dan delete yang terkunci belum diterapkan.
      expect((await contents())[0]).toEqual([0, "pesan 1"]);
    });

    test("unlock: isinya tersimpan, dan edit yang terbuka langsung diterapkan", async () => {
      const edit = { kind: "edit", targetId: message(1).id };
      await fill(message(1), sealed(2), sealed(3, edit));
      await store.unlock([opened(2), opened(3, { ...edit, payload: "baru" })]);
      expect(await locked()).toEqual([]);
      expect(await contents()).toEqual([
        [0, "baru"],
        [0, "pesan 2"],
      ]);
    });

    test("unlock tidak menimpa yang sudah dihapus atau terbuka, dan tidak menambah", async () => {
      await fill(sealed(1), message(2));
      await store.erase([remove(message(1).id)]);
      await store.unlock([opened(1), opened(2, { payload: "lain" }), opened(9)]);
      await store.unlock([]);
      expect((await contents()).map(([, payload]) => payload)).toEqual(["", "pesan 2"]);
      expect(await seqs()).toEqual([1, 2]);
    });
  });

  describe("receive", () => {
    test("pesan berurutan tersimpan", async () => {
      await store.saveConversations([conversation()]);
      expect(await store.receive(message(1))).toBe(true);
      expect(await store.receive(message(2))).toBe(true);
      expect(await seqs()).toEqual([1, 2]);
      expect(await bounds()).toEqual([1, 2, 2, false]);
    });

    test("nomor melompat ditolak", async () => {
      await store.saveConversations([conversation()]);
      expect(await store.receive(message(2))).toBe(false);
      expect(await seqs()).toEqual([]);
      expect(await bounds()).toEqual([undefined, 0, 0, false]);
    });

    test("percakapan tidak dikenal atau belum sinkron ditolak", async () => {
      expect(await store.receive(message(1))).toBe(false);
      expect(await store.getConversation(A)).toBeUndefined();
      expect(await seqs()).toEqual([]);
      await store.saveConversations([conversation(A, 3)]);
      expect(await store.receive(message(4))).toBe(false);
      expect(await seqs()).toEqual([]);
    });

    test("pesan yang sama dua kali tetap satu", async () => {
      await store.saveConversations([conversation()]);
      await store.receive(message(1));
      expect(await store.receive(message(1))).toBe(true);
      expect(await seqs()).toEqual([1]);
      expect(await bounds()).toEqual([1, 1, 1, false]);
    });

    test("pesan sendiri yang pending menjadi sent tanpa dobel", async () => {
      await store.saveConversations([conversation()]);
      const sent = { ...message(1), senderId: USER, payload: "dari server" };
      const waiting = pending(sent.id);
      await store.addPending(waiting);
      await store.receive(sent);
      // Nomor dan waktunya dari server, isinya tetap yang ditulis di sini.
      expect(await store.listMessages(A, 100)).toEqual([
        { ...waiting, seq: 1, createdAt: sent.createdAt, status: "sent" },
      ]);
      expect(await store.listOutbox()).toEqual([]);
    });

    test("pending dengan ID sama dari pengirim atau percakapan lain tidak berubah", async () => {
      await store.saveConversations([conversation(), conversation(B)]);
      await store.addPending(pending("p1"));
      await store.receive({ ...message(1), id: "p1", payload: "palsu" });
      await store.receive({ ...message(1, B), id: "p1", senderId: USER, payload: "palsu" });
      expect(await store.listOutbox()).toEqual([pending("p1")]);
      expect(await store.listMessages(B, 10)).toEqual([]);
    });
  });

  describe("pesan yang sudah ada tidak diganti", () => {
    const kept = { ...message(2), status: "sent" as const };
    const changes: [string, Partial<Message>][] = [
      ["dikosongkan", { payload: "" }],
      ["diganti isinya", { payload: "palsu", senderId: "eve" }],
    ];
    const arrivals: [string, (changed: Message) => Promise<unknown>][] = [
      ["receive", (changed) => store.receive(changed)],
      ["saveNewer", (changed) => store.saveNewer(A, { messages: [changed], hasMore: false })],
    ];
    const fill = async () => {
      await store.saveConversations([conversation(A, 2), conversation(B)]);
      await store.saveNewer(A, page([2], true));
    };

    describe.each(arrivals)("%s", (_name, arrive) => {
      test.each(changes)("tidak bisa %s", async (_change, extra) => {
        await fill();
        await arrive({ ...message(2), ...extra });
        expect(await store.listMessages(A, 10)).toEqual([kept]);
      });

      test("tidak bisa dipindah nomornya", async () => {
        await fill();
        await arrive({ ...message(3), id: kept.id });
        expect(await store.listMessages(A, 10)).toEqual([kept]);
      });
    });

    test("tidak bisa dipindah percakapannya", async () => {
      await fill();
      await store.receive({ ...message(1, B), id: kept.id });
      await store.saveNewer(B, { messages: [{ ...message(2, B), id: kept.id }], hasMore: false });
      expect(await store.listMessages(A, 10)).toEqual([kept]);
      expect(await store.listMessages(B, 10)).toEqual([]);
    });

    test("saveOlder tidak bisa memindah atau mengganti", async () => {
      await fill();
      const moved = { ...message(1), id: kept.id, payload: "palsu" };
      await store.saveOlder(A, { messages: [moved], hasMore: false });
      expect(await store.listMessages(A, 10)).toEqual([kept]);
    });
  });

  describe("saveNewer", () => {
    test.each([true, false])("halaman pertama: hasOlder mengikuti hasMore=%s", async (hasMore) => {
      await store.saveConversations([conversation(A, 6)]);
      await store.saveNewer(A, page([4, 5, 6], hasMore));
      expect(await bounds()).toEqual([4, 6, 6, hasMore]);
      expect(await seqs()).toEqual([4, 5, 6]);
    });

    test("halaman lanjutan menyambung dan tidak mengubah hasOlder", async () => {
      await store.saveConversations([conversation(A, 6)]);
      await store.saveNewer(A, page([4, 5], true));
      await store.saveNewer(A, page([5, 6, 7], false));
      expect(await bounds()).toEqual([4, 7, 7, true]);
      expect(await seqs()).toEqual([4, 5, 6, 7]);
    });

    test("halaman yang tidak menyambung ditolak utuh", async () => {
      await store.saveConversations([conversation(A, 5)]);
      await store.saveNewer(A, page([4, 5]));
      await expect(store.saveNewer(A, page([7, 8]))).rejects.toThrow("terlewat");
      expect(await seqs()).toEqual([4, 5]);
      expect(await bounds()).toEqual([4, 5, 5, false]);
      // Halaman yang ditolak juga tidak boleh muncul di daftar chat.
      expect((await store.listChats())[0]?.last?.seq).toBe(5);
    });

    test("percakapan tidak dikenal ditolak", async () => {
      await expect(store.saveNewer(A, page([1]))).rejects.toThrow();
      expect(await seqs()).toEqual([]);
    });

    test("halaman kosong", async () => {
      await store.saveConversations([conversation(A, 5)]);
      await store.saveNewer(A, page([]));
      expect(await bounds()).toEqual([undefined, 0, 5, false]);
      await store.saveNewer(A, page([]));
      expect(await bounds()).toEqual([undefined, 0, 5, false]);
    });
  });

  describe("saveOlder", () => {
    beforeEach(async () => {
      await store.saveConversations([conversation(A, 6)]);
      await store.saveNewer(A, page([5, 6], true));
    });

    test("firstSeq mundur sampai hasOlder false", async () => {
      await store.saveOlder(A, page([3, 4], true));
      expect(await bounds()).toEqual([3, 6, 6, true]);
      await store.saveOlder(A, page([1, 2], false));
      expect(await bounds()).toEqual([1, 6, 6, false]);
      expect(await seqs()).toEqual([1, 2, 3, 4, 5, 6]);
    });

    test("halaman yang sudah ada diabaikan", async () => {
      await store.saveOlder(A, page([3, 4], true));
      await store.saveOlder(A, page([3, 4], false));
      await store.saveOlder(A, page([5], false));
      expect(await bounds()).toEqual([3, 6, 6, true]);
      expect(await seqs()).toEqual([3, 4, 5, 6]);
    });

    test("halaman kosong mengakhiri hasOlder", async () => {
      await store.saveOlder(A, page([]));
      expect(await bounds()).toEqual([5, 6, 6, false]);
    });
  });

  describe("daftar pesan dan antrean", () => {
    test("addPending dengan ID yang sama gagal dan tidak mengubah apa pun", async () => {
      await store.saveConversations([conversation()]);
      await store.receive(message(1));
      await store.addPending(pending("p1"));
      const before = await store.listMessages(A, 10);
      await expect(store.addPending({ ...pending("p1"), payload: "lain" })).rejects.toThrow();
      await expect(store.addPending(pending(message(1).id))).rejects.toThrow();
      expect(await store.listMessages(A, 10)).toEqual(before);
    });

    test("urut, dibatasi limit, yang belum terkirim di bawah, per percakapan", async () => {
      await store.saveConversations([conversation(A, 12), conversation(B, 1)]);
      await store.saveNewer(A, page([9, 10, 11, 12]));
      await store.saveNewer(B, page([1], false, B));
      // Ditulis sebelum pesan terkirim, tetapi tetap tampil di bawah.
      await store.addPending(pending("p2", 2));
      await store.addPending({ ...pending("p1", 1), status: "failed" });
      await store.addPending(pending("lain", 3, B));
      const list = await store.listMessages(A, 2);
      expect(list.map((each) => each.seq ?? each.id)).toEqual([11, 12, "p1", "p2"]);
      expect((await seqs()).slice(0, 4)).toEqual([9, 10, 11, 12]);
    });

    test("listOutbox urut dari yang paling dulu ditulis, tanpa yang gagal", async () => {
      await store.addPending(pending("0003", 3));
      await store.addPending(pending("0001", 1, B));
      await store.addPending(pending("0002", 2));
      await store.addPending({ ...pending("0000", 0), status: "failed" });
      expect((await store.listOutbox()).map((each) => each.id)).toEqual(["0001", "0002", "0003"]);
    });

    test("setStatus mengubah yang belum terkirim saja", async () => {
      await store.saveConversations([conversation()]);
      await store.receive(message(1));
      await store.setStatus(message(1).id, "failed");
      await store.setStatus("tidak-ada", "failed");
      expect((await store.listMessages(A, 10)).map((each) => each.status)).toEqual(["sent"]);

      await store.addPending(pending("p1"));
      await store.setStatus("p1", "failed");
      expect(await store.listOutbox()).toEqual([]);
      await store.setStatus("p1", "pending");
      expect((await store.listOutbox()).map((each) => each.id)).toEqual(["p1"]);
    });
  });

  describe("unggahan", () => {
    const uploading = (id: string, minute = 100): LocalMessage => ({
      ...pending(id, minute),
      kind: "image",
      status: "uploading",
    });
    const outbox = async () => (await store.listOutbox()).map((each) => [each.id, each.status]);

    test("uploading tersimpan, ikut antrean sesuai urutan, dan belum terkirim", async () => {
      await store.saveConversations([conversation()]);
      await store.addPending(pending("0002", 2));
      await store.addPending(uploading("0001", 1));
      await store.addPending({ ...uploading("0000", 0), status: "failed" });
      expect(await outbox()).toEqual([
        ["0001", "uploading"],
        ["0002", "pending"],
      ]);
      const list = await store.listMessages(A, 10);
      expect(list.map((each) => each.id)).toEqual(["0000", "0001", "0002"]);
      expect(await store.countUnsent()).toBe(3);
      expect((await store.listChats())[0]?.last?.id).toBe("0002");
    });

    test("setStatus: uploading menjadi pending atau failed, dan sebaliknya", async () => {
      await store.addPending(uploading("p1"));
      await store.setStatus("p1", "pending");
      expect(await outbox()).toEqual([["p1", "pending"]]);
      await store.setStatus("p1", "failed");
      expect(await outbox()).toEqual([]);
      await store.setStatus("p1", "uploading");
      expect(await outbox()).toEqual([["p1", "uploading"]]);
    });

    test("setStatus: payload diganti kalau diberikan, kalau tidak tetap", async () => {
      await store.addPending(uploading("p1"));
      await store.setStatus("p1", "failed");
      expect((await store.listMessages(A, 10))[0]?.payload).toBe("p1");
      await store.setStatus("p1", "pending", "baru");
      expect((await store.listOutbox())[0]).toEqual({
        ...uploading("p1"),
        status: "pending",
        payload: "baru",
      });
      await store.setStatus("p1", "uploading");
      expect((await store.listOutbox())[0]?.payload).toBe("baru");
    });

    test("setStatus dengan payload tidak mengubah pesan terkirim", async () => {
      await store.saveConversations([conversation()]);
      await store.receive(message(1));
      await store.setStatus(message(1).id, "pending", "lain");
      expect(await store.listMessages(A, 10)).toEqual([{ ...message(1), status: "sent" }]);
    });

    test("removeUnsent menghapus yang sedang diunggah atau gagal", async () => {
      await store.addPending(uploading("p1"));
      await store.addPending({ ...pending("p2"), status: "failed" });
      expect(await store.removeUnsent("p1")).toBe(true);
      expect(await store.removeUnsent("p2")).toBe(true);
      expect(await store.removeUnsent("p1")).toBe(false);
      expect(await store.countUnsent()).toBe(0);
      expect(await outbox()).toEqual([]);
    });

    test("removeUnsent menolak yang siap dikirim, terkirim, atau tidak ada", async () => {
      await store.saveConversations([conversation()]);
      await store.receive(message(1));
      await store.addPending(pending("p1"));
      for (const id of [message(1).id, "p1", "tidak-ada"]) {
        expect(await store.removeUnsent(id)).toBe(false);
      }
      expect((await store.listMessages(A, 10)).map((each) => each.status)).toEqual([
        "sent",
        "pending",
      ]);
    });
  });

  test("listChats: terbaru di atas, yang belum terkirim jadi last", async () => {
    await store.saveConversations([conversation("kosong"), conversation(A), conversation(B)]);
    await store.receive(message(1));
    await store.receive(message(2));
    await store.receive(message(1, B));
    await store.receive(message(2, B));
    await store.receive(message(3, B));
    const summary = async () =>
      (await store.listChats()).map((chat) => [chat.conversation.id, chat.last?.id]);

    expect(await summary()).toEqual([
      [B, message(3, B).id],
      [A, message(2).id],
      ["kosong", undefined],
    ]);
    await store.addPending(pending("p1"));
    expect(await summary()).toEqual([
      [A, "p1"],
      [B, message(3, B).id],
      ["kosong", undefined],
    ]);
  });

  test("listChats: pesan gagal yang lama tidak menahan chat di bawah", async () => {
    await store.saveConversations([conversation(A), conversation(B)]);
    await store.addPending({ ...pending("gagal", 0), status: "failed" });
    await store.receive(message(1, B));
    await store.receive(message(1));
    await store.receive(message(2));

    const chats = await store.listChats();
    expect(chats.map((chat) => [chat.conversation.id, chat.last?.id])).toEqual([
      [A, message(2).id],
      [B, message(1, B).id],
    ]);
  });

  test("listChats: waktu sama, yang belum terkirim dipakai", async () => {
    await store.saveConversations([conversation()]);
    await store.receive(message(1));
    await store.addPending(pending("p1", 1));
    expect((await store.listChats())[0]?.last?.id).toBe("p1");
  });

  test("countUnsent menghitung pending dan failed", async () => {
    expect(await store.countUnsent()).toBe(0);
    await store.saveConversations([conversation()]);
    await store.receive(message(1));
    await store.addPending(pending("p1"));
    await store.addPending(pending("p2", 1, B));
    await store.addPending({ ...pending("p3"), status: "failed" });
    // Yang gagal ikut dihitung, karena sama-sama hilang saat penyimpanan dihapus.
    expect(await store.countUnsent()).toBe(3);
  });

  describe("isi tersimpan utuh", () => {
    const text = "Kutip \"ganda\" dan 'tunggal'\nbaris baru 👋🏽 \\ selesai";

    test("nama anggota beremoji dan bertanda kutip", async () => {
      const members = [
        {
          id: USER,
          phone: "+6281200000001",
          name: 'Ani "🌸" O\'Neil',
          about: null,
          avatarKey: null,
          role: "admin" as const,
          deliveredSeq: 0,
          readSeq: 0,
        },
        {
          id: "budi",
          phone: "+6281200000002",
          name: null,
          about: "baris\nbaru",
          avatarKey: null,
          role: "left" as const,
          deliveredSeq: 0,
          readSeq: 0,
        },
      ];
      const saved: Conversation = { ...conversation(), title: text, members };
      await store.saveConversations([saved]);
      expect(await store.getConversation(A)).toEqual({
        ...saved,
        leftSeqs: { budi: 0 },
        // Yang sudah keluar tidak dianggap diumumkan.
        announcedIds: [USER],
        syncedSeq: 0,
        hasOlder: false,
      });
      expect((await store.listChats())[0]?.conversation.members).toEqual(members);
    });

    test("payload berisi tanda kutip, baris baru, dan emoji", async () => {
      await store.saveConversations([conversation()]);
      await store.receive({ ...message(1), payload: text });
      await store.addPending({ ...pending("p1"), payload: text });
      const list = await store.listMessages(A, 10);
      expect(list.map((each) => each.payload)).toEqual([text, text]);
      expect((await store.listOutbox())[0]?.payload).toBe(text);
    });

    test("pesan tanpa seq tidak punya properti seq", async () => {
      await store.saveConversations([conversation()]);
      await store.addPending(pending("p1"));
      const found = [
        ...(await store.listMessages(A, 10)),
        ...(await store.listOutbox()),
        (await store.listChats())[0]?.last,
      ];
      expect(found).toHaveLength(3);
      for (const each of found) expect(each).not.toHaveProperty("seq");
    });
  });
}

/** Aturan `KeyStore` yang sama untuk IndexedDB dan SQLite. */
export function testKeys(create: () => KeyStore) {
  describe("kunci", () => {
    test("belum ada dibaca undefined, beberapa ditulis sekaligus, lalu ditimpa", async () => {
      const keys = create();
      expect(await keys.read("account")).toBeUndefined();
      await keys.write({ account: "a", device: "d" });
      expect([await keys.read("account"), await keys.read("device")]).toEqual(["a", "d"]);
      await keys.write({ account: "baru" });
      expect([await keys.read("account"), await keys.read("device")]).toEqual(["baru", "d"]);
    });

    test("exclusive menjalankan tugas satu per satu, juga setelah yang gagal", async () => {
      const keys = create();
      const order: string[] = [];
      const task = (name: string) => async () => {
        order.push(`mulai ${name}`);
        await new Promise((resolve) => setImmediate(resolve));
        order.push(`selesai ${name}`);
        return name;
      };
      const failed = keys.exclusive(async () => {
        await task("a")();
        throw new Error("gagal");
      });
      const next = keys.exclusive(task("b"));
      await expect(failed).rejects.toThrow("gagal");
      await expect(next).resolves.toBe("b");
      expect(order).toEqual(["mulai a", "selesai a", "mulai b", "selesai b"]);
    });
  });
}
