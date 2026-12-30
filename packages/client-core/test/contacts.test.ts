import { describe, expect, test } from "vitest";
import { friendsOf, namesByPhone } from "../src/contacts.ts";

const OWN = "+6281100000000";

describe("namesByPhone", () => {
  test("penulisan berbeda jadi satu nomor, nama pertama yang terisi menang", () => {
    const contacts = [
      { name: "", phones: ["0812-3456-7890"] },
      { name: "Budi", phones: ["+62 812 3456 7890"] },
      { name: "Budi Kantor", phones: ["6281234567890"] },
    ];
    expect([...namesByPhone(contacts, OWN)]).toEqual([["+6281234567890", "Budi"]]);
  });

  test("nomor sendiri dan yang bukan nomor HP dilewati", () => {
    const phones = ["0811-0000-0000", "(021) 555-1234", "112", ""];
    expect(namesByPhone([{ name: "Saya", phones }], OWN).size).toBe(0);
  });

  test("satu kontak dengan dua nomor: dua entri", () => {
    const names = namesByPhone([{ name: "Sari", phones: ["081234567890", "085712345678"] }], OWN);
    expect([...names]).toEqual([
      ["+6281234567890", "Sari"],
      ["+6285712345678", "Sari"],
    ]);
  });
});

describe("friendsOf", () => {
  const user = (phone: string) => ({
    id: crypto.randomUUID(),
    phone,
    name: "Nama profil",
    about: null,
    avatarKey: null,
  });

  test("urut tanpa membedakan huruf besar kecil, tanpa nama memakai nomor", () => {
    const users = ["+6281200000001", "+6281200000002", "+6281200000003", "+6281234567890"].map(
      user,
    );
    const names = new Map([
      ["+6281200000001", "Citra"],
      ["+6281200000002", "andi"],
      ["+6281200000003", "Budi"],
      ["+6281234567890", ""],
    ]);
    const friends = friendsOf(users, names);
    expect(friends.map((friend) => friend.contactName)).toEqual([
      "+62 812-3456-7890",
      "andi",
      "Budi",
      "Citra",
    ]);
    expect(friends[1]?.user).toEqual(users[1]);
  });
});
