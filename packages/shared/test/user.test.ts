import { describe, expect, test } from "vitest";
import { updateProfileSchema } from "../src/user.ts";

const id = "01890a5d-ac96-774b-bcce-b302099a8057";

describe("updateProfileSchema", () => {
  test("avatarKey berupa ID file, atau null untuk menghapus", () => {
    for (const avatarKey of [id, null]) {
      expect(updateProfileSchema.parse({ avatarKey })).toEqual({ avatarKey });
    }
  });

  test.each(["", "x", 1])("menolak %o", (avatarKey) => {
    expect(updateProfileSchema.safeParse({ avatarKey }).success).toBe(false);
  });
});
