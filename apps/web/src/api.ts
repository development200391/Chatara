import {
  type Device,
  deviceListSchema,
  type ErrorCode,
  errorSchema,
  loginResultSchema,
  otpSentSchema,
  tokensSchema,
  type UpdateProfile,
  type User,
  userSchema,
} from "@chatara/shared";
import { deviceName } from "./deviceName.ts";

/** Kegagalan yang pesannya boleh langsung ditampilkan ke pengguna. */
class ApiFailure extends Error {
  readonly code: ErrorCode | "offline";

  constructor(code: ErrorCode | "offline", message: string) {
    super(message);
    this.code = code;
  }
}

export const messageOf = (error: unknown) =>
  error instanceof ApiFailure ? error.message : "Terjadi kesalahan. Coba lagi.";

const isUnauthorized = (error: unknown) =>
  error instanceof ApiFailure && error.code === "unauthorized";

const offline = () =>
  new ApiFailure("offline", "Tidak bisa terhubung ke server. Cek internetmu, lalu coba lagi.");

// Hanya di memori. Yang bertahan setelah halaman dimuat ulang adalah cookie token refresh.
let accessToken: string | undefined;
let refreshing: Promise<void> | undefined;
let sessionEnded = () => {};

/** Dipanggil saat sesi berakhir di tengah jalan, contohnya dikeluarkan dari perangkat lain. */
export function onSessionEnd(callback: () => void) {
  sessionEnded = callback;
}

async function send(method: string, path: string, body?: unknown): Promise<unknown> {
  const headers = new Headers();
  if (accessToken) headers.set("authorization", `Bearer ${accessToken}`);
  if (body !== undefined) headers.set("content-type", "application/json");

  let response: Response;
  try {
    response = await fetch(`/v1${path}`, { method, headers, body: JSON.stringify(body) });
  } catch {
    throw offline();
  }
  if (response.status === 204) return undefined;

  const data: unknown = await response.json().catch(() => undefined);
  if (response.ok) return data;

  const failure = errorSchema.safeParse(data);
  // Jawabannya bukan dari server Chatara, contohnya dari proxy karena servernya mati.
  if (!failure.success) throw offline();
  throw new ApiFailure(failure.data.error, failure.data.message);
}

function refresh() {
  refreshing ??= send("POST", "/auth/refresh")
    .then((data) => {
      accessToken = tokensSchema.parse(data).accessToken;
    })
    .finally(() => {
      refreshing = undefined;
    });
  return refreshing;
}

/** Untuk alamat yang butuh login. Token akses yang habis diperbarui otomatis. */
async function sendAsUser(method: string, path: string, body?: unknown): Promise<unknown> {
  if (accessToken) {
    try {
      return await send(method, path, body);
    } catch (error) {
      if (!isUnauthorized(error)) throw error;
    }
  }

  try {
    await refresh();
  } catch (error) {
    if (isUnauthorized(error)) {
      accessToken = undefined;
      sessionEnded();
    }
    throw error;
  }
  return send(method, path, body);
}

/** Masuk lagi dengan cookie dari kunjungan sebelumnya. `null` kalau belum login. */
export async function restoreSession(): Promise<User | null> {
  try {
    return userSchema.parse(await sendAsUser("GET", "/me"));
  } catch (error) {
    if (isUnauthorized(error)) return null;
    throw error;
  }
}

export async function requestOtp(phone: string) {
  return otpSentSchema.parse(await send("POST", "/auth/otp", { phone }));
}

export async function verifyOtp(phone: string, code: string): Promise<User> {
  const device = { platform: "web", name: deviceName(navigator.userAgent) };
  const result = loginResultSchema.parse(
    await send("POST", "/auth/verify", { phone, code, device }),
  );
  accessToken = result.accessToken;
  return result.user;
}

export async function updateProfile(profile: UpdateProfile): Promise<User> {
  return userSchema.parse(await sendAsUser("PATCH", "/me", profile));
}

export async function listDevices(): Promise<Device[]> {
  return deviceListSchema.parse(await sendAsUser("GET", "/devices"));
}

export async function removeDevice(id: string) {
  await sendAsUser("DELETE", `/devices/${id}`);
}

export async function logout() {
  await send("POST", "/auth/logout");
  accessToken = undefined;
}
