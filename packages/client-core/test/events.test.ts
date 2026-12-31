import { describe, expect, test, vi } from "vitest";
import { listen } from "../src/events.ts";
import { uid } from "./uid.ts";

const user = {
  id: uid("budi"),
  phone: "+6281200000001",
  name: "Budi",
  about: null,
  avatarKey: uid("foto"),
};

function setup() {
  const listeners = new Map<string, (...all: unknown[]) => void>();
  const socket = {
    on: (name: string, listener: (...all: unknown[]) => void) => listeners.set(name, listener),
  };
  const handler = vi.fn();
  listen(socket as never, "user:updated", handler);
  const receive = (...all: unknown[]) => listeners.get("user:updated")?.(...all);
  return { handler, receive };
}

describe("listen", () => {
  const { about: _, ...incomplete } = user;

  test.each<[string, unknown]>([
    ["avatarKey berupa alamat", { ...user, avatarKey: "../../x" }],
    ["tanpa satu kolom", incomplete],
    ["id bukan UUID", { ...user, id: "budi" }],
    ["bukan objek", "halo"],
  ])("%s: diabaikan", (_name, data) => {
    const me = setup();
    me.receive(data);
    expect(me.handler).not.toHaveBeenCalled();
  });

  test("yang benar diteruskan bersama fungsi balasannya", () => {
    const me = setup();
    const reply = () => {};
    me.receive(user, reply);
    expect(me.handler.mock.calls).toEqual([[user, reply]]);
  });
});
