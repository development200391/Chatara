import { randomUUID } from "node:crypto";
import { deviceListSchema } from "@chatara/shared";
import { describe, expect, test } from "vitest";
import {
  ageDevice,
  app,
  deviceOf,
  expectError,
  hasServices,
  login,
  me,
  newIp,
  newPhone,
  refresh,
  useLogin,
} from "./login.ts";

describe.skipIf(!hasServices)("daftar perangkat", () => {
  useLogin();

  const call = (method: "GET" | "DELETE", url: string, accessToken?: string) =>
    app.inject({
      method,
      url,
      remoteAddress: newIp(),
      headers: accessToken ? { authorization: `Bearer ${accessToken}` } : {},
    });
  const list = (accessToken: string) => call("GET", "/v1/devices", accessToken);
  const remove = (id: string, accessToken?: string) =>
    call("DELETE", `/v1/devices/${id}`, accessToken);
  const idsOf = async (accessToken: string) => {
    const response = await list(accessToken);
    expect(response.statusCode).toBe(200);
    return deviceListSchema.parse(response.json()).map((d) => d.id);
  };
  const expectRemoved = async (response: Awaited<ReturnType<typeof remove>>) => {
    expect(response.statusCode).toBe(204);
    expect(response.body).toBe("");
  };
  const pair = async () => {
    const phone = newPhone();
    return [await login("android", phone), await login("desktop", phone)] as const;
  };

  test("daftar hanya milik sendiri, terbaru dulu, satu yang current, tanpa kolom lain", async () => {
    const [one, two] = await pair();
    const three = await login("web", one.phone);
    await login();
    await ageDevice(one.deviceId, 2);
    await ageDevice(three.deviceId, 1);

    const response = await list(one.accessToken);
    expect(response.statusCode).toBe(200);
    const devices = deviceListSchema.parse(response.json());
    expect(devices.map((d) => d.id)).toEqual([two.deviceId, three.deviceId, one.deviceId]);
    expect(devices.map((d) => d.current)).toEqual([false, false, true]);
    expect(devices.map((d) => d.platform)).toEqual(["desktop", "web", "android"]);
    for (const device of response.json()) {
      expect(Object.keys(device).sort()).toEqual([
        "current",
        "id",
        "lastSeenAt",
        "name",
        "platform",
      ]);
    }
  });

  test("yang dicabut atau tidak dipakai lebih dari 30 hari tidak muncul", async () => {
    const [one, old] = await pair();
    const gone = await login("web", one.phone);
    const recent = await login("web", one.phone);
    await ageDevice(old.deviceId, 31);
    await ageDevice(recent.deviceId, 29);
    await expectRemoved(await remove(gone.deviceId, one.accessToken));
    expect(await idsOf(one.accessToken)).toEqual([one.deviceId, recent.deviceId]);
  });

  test("keluarkan perangkat lain: aksesnya langsung hilang, yang lain tetap", async () => {
    const [one, two] = await pair();
    const three = await login("web", one.phone);
    await expectRemoved(await remove(two.deviceId, one.accessToken));
    expect((await idsOf(one.accessToken)).sort()).toEqual([one.deviceId, three.deviceId].sort());
    expectError(await me(`Bearer ${two.accessToken}`), 401, "unauthorized");
    expectError(await refresh(two.token), 401, "unauthorized");
    expectError(await list(two.accessToken), 401, "unauthorized");
    for (const session of [one, three]) {
      expect((await me(`Bearer ${session.accessToken}`)).statusCode).toBe(200);
      expect((await refresh(session.token)).statusCode).toBe(200);
    }
  });

  test("keluarkan dua kali: 204 keduanya, revoked_at tidak berubah", async () => {
    const [one, two] = await pair();
    await expectRemoved(await remove(two.deviceId, one.accessToken));
    const first = (await deviceOf(two.deviceId)).revokedAt;
    expect(first).not.toBeNull();
    await expectRemoved(await remove(two.deviceId, one.accessToken));
    expect((await deviceOf(two.deviceId)).revokedAt).toEqual(first);
  });

  test("perangkat orang lain atau uuid tak dikenal: 404, punya orang lain tetap jalan", async () => {
    const one = await login();
    const other = await login();
    expectError(await remove(other.deviceId, one.accessToken), 404, "not_found");
    expectError(await remove(randomUUID(), one.accessToken), 404, "not_found");
    expect((await deviceOf(other.deviceId)).revokedAt).toBeNull();
    expect((await me(`Bearer ${other.accessToken}`)).statusCode).toBe(200);
    expect((await refresh(other.token)).statusCode).toBe(200);
  });

  test("id yang bukan uuid: 400", async () => {
    const { accessToken } = await login();
    for (const id of ["abc", "123", `${randomUUID()}x`]) {
      expectError(await remove(id, accessToken), 400, "invalid_request");
    }
  });

  test("keluarkan perangkat sendiri: 204 lalu tidak login lagi", async () => {
    const session = await login();
    await expectRemoved(await remove(session.deviceId, session.accessToken));
    expectError(await me(`Bearer ${session.accessToken}`), 401, "unauthorized");
    expectError(await list(session.accessToken), 401, "unauthorized");
    expectError(await refresh(session.token), 401, "unauthorized");
  });

  test("tanpa login: 401 dan tidak ada yang dicabut", async () => {
    const session = await login();
    expectError(await call("GET", "/v1/devices"), 401, "unauthorized");
    expectError(await remove(session.deviceId), 401, "unauthorized");
    expectError(await list("sampah"), 401, "unauthorized");
    expect((await deviceOf(session.deviceId)).revokedAt).toBeNull();
  });
});
