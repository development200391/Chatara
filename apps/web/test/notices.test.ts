import { afterAll, beforeEach, describe, expect, test, vi } from "vitest";
import { closeNotices, showNotice } from "../src/notices.ts";

const show = vi.hoisted(() => {
  const show = vi.fn();
  // Dibaca sekali saat `desktop.ts` dimuat.
  vi.stubGlobal("desktop", { show });
  return show;
});

class FakeNotification {
  static all: FakeNotification[] = [];
  isClosed = false;
  onclick: (() => void) | null = null;
  readonly title: string;
  readonly options: { body: string };
  constructor(title: string, options: { body: string }) {
    this.title = title;
    this.options = options;
    FakeNotification.all.push(this);
  }
  close() {
    this.isClosed = true;
  }
}

const location = { hash: "" };
vi.stubGlobal("Notification", FakeNotification);
vi.stubGlobal("window", { location });
afterAll(() => vi.unstubAllGlobals());

const notice = (conversationId: string) => ({ conversationId, title: `Chat ${conversationId}` });
const open = () => FakeNotification.all.filter((each) => !each.isClosed);
const bodies = () => open().map((each) => each.options.body);

beforeEach(() => {
  closeNotices();
  FakeNotification.all = [];
});

describe("notices", () => {
  test("satu notifikasi per chat, dengan jumlah pesannya", () => {
    showNotice(notice("a"));
    showNotice(notice("b"));
    showNotice(notice("a"));
    expect(bodies()).toEqual(["Pesan baru", "2 pesan baru"]);
  });

  test("ditutup per chat atau semuanya, lalu dihitung dari awal", () => {
    showNotice(notice("a"));
    showNotice(notice("b"));
    closeNotices("a");
    expect(open().map((each) => each.title)).toEqual(["Chat b"]);
    closeNotices();
    expect(open()).toEqual([]);
    showNotice(notice("a"));
    expect(bodies()).toEqual(["Pesan baru"]);
  });

  test("diklik: membuka chatnya dan memunculkan jendela", () => {
    showNotice(notice("a"));
    open()[0]?.onclick?.();
    expect(location.hash).toBe("#/chat/a");
    expect(show).toHaveBeenCalledOnce();
  });
});
