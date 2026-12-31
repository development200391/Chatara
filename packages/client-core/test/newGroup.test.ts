import type { Conversation, User } from "@chatara/shared";
import { describe, expect, test, vi } from "vitest";
import { createGroup } from "../src/newGroup.ts";
import { memoryStore } from "./memoryStore.ts";
import { uid } from "./uid.ts";

const [ID, ME, OTHER] = [uid("grup"), uid("saya"), uid("lain")];
const person = (id: string): User => ({
  id,
  phone: "+6281200000001",
  name: id,
  about: null,
  avatarKey: null,
});

function setup(answer: (draft: Conversation) => Conversation = (draft) => draft) {
  const store = memoryStore(ME);
  const seen: unknown[] = [];
  const createOnServer = vi.fn(async () => {
    const draft = await store.getConversation(ID);
    seen.push(draft);
    if (!draft) throw new Error("Drafnya belum ada");
    return answer(draft);
  });
  const addConversation = vi.fn(async () => {});
  const create = () =>
    createGroup({
      api: { createGroup: createOnServer },
      client: { addConversation },
      store,
      id: ID,
      title: "Arisan",
      user: person(ME),
      others: [person(OTHER)],
    });
  return { create, createOnServer, addConversation, seen };
}

describe("createGroup", () => {
  test("draf tersimpan sebelum server diminta", async () => {
    const { create, createOnServer, addConversation, seen } = setup();
    await create();
    expect(seen).toMatchObject([
      {
        id: ID,
        type: "group",
        title: "Arisan",
        lastSeq: 0,
        announcedIds: [ME, OTHER],
        members: [
          { id: ME, role: "admin" },
          { id: OTHER, role: "member" },
        ],
      },
    ]);
    expect(createOnServer).toHaveBeenCalledWith({ id: ID, title: "Arisan", memberIds: [OTHER] });
    expect(addConversation).toHaveBeenCalledOnce();
  });

  test("ID jawaban yang lain ditolak", async () => {
    const { create, addConversation } = setup((draft) => ({ ...draft, id: uid("grup-lain") }));
    await expect(create()).rejects.toThrow("grup lain");
    expect(addConversation).not.toHaveBeenCalled();
  });
});
