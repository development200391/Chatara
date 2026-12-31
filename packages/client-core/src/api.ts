import {
  CONTACTS_MAX,
  claimedLinkSchema,
  claimedPrekeysSchema,
  conversationListSchema,
  conversationSchema,
  type Device,
  deviceListSchema,
  downloadSchema,
  type ErrorCode,
  errorSchema,
  type Info,
  inboxSchema,
  infoSchema,
  keyBackupsSchema,
  keyStatusSchema,
  type Link,
  type LinkDevice,
  linkDeviceSchema,
  linkSchema,
  loginResultSchema,
  matchedUsersSchema,
  messagePageSchema,
  type NewReport,
  type OtpSent,
  otpSentSchema,
  type Platform,
  type Privacy,
  type PushConfig,
  type PushTarget,
  privacySchema,
  pushConfigSchema,
  type Role,
  rosterSchema,
  type SharedAccount,
  tokensSchema,
  type UpdateGroup,
  type UpdateProfile,
  type User,
  uploadSchema,
  userSchema,
} from "@chatara/shared";
import type { CipherApi } from "./cipher.ts";
import type { ChatApi } from "./client.ts";
import type { KeyApi } from "./keyring.ts";

const TIMEOUT_MS = 15_000;

/** Kegagalan yang pesannya boleh langsung ditampilkan ke pengguna. */
export class ShownError extends Error {}

/** Ditolak server, atau servernya tidak terjangkau. */
export class ApiFailure extends ShownError {
  readonly code: ErrorCode | "offline";

  constructor(code: ErrorCode | "offline", message: string) {
    super(message);
    this.code = code;
  }
}

export const messageOf = (error: unknown) =>
  error instanceof ShownError ? error.message : "Terjadi kesalahan. Coba lagi.";

export const isOffline = (error: unknown) =>
  error instanceof ApiFailure && error.code === "offline";

const isUnauthorized = (error: unknown) =>
  error instanceof ApiFailure && error.code === "unauthorized";

const unauthorized = () =>
  new ApiFailure("unauthorized", "Sesi sudah berakhir. Silakan masuk lagi.");

const offline = () =>
  new ApiFailure("offline", "Tidak bisa terhubung ke server. Cek internetmu, lalu coba lagi.");

/** Tempat menyimpan token refresh di perangkat. */
export interface TokenStorage {
  read(): Promise<string | null>;
  /** `null` berarti dihapus. */
  write(token: string | null): Promise<void>;
}

interface ApiOptions {
  /** Alamat server. Tanpa ini, dipakai alamat halaman web ini sendiri. */
  url?: string;
  device: { platform: Platform; name: string };
  /** Tidak dipakai di web, karena tokennya ada di cookie httpOnly. */
  refreshTokens?: TokenStorage;
}

/** Semua permintaan ke server, termasuk memperpanjang login. */
export function createApi({ url = "", device, refreshTokens }: ApiOptions) {
  // Hanya di memori. Yang bertahan setelah aplikasi ditutup adalah token refresh.
  let accessToken: string | undefined;
  let refreshing: Promise<void> | undefined;
  let sessionEnded = () => {};

  async function send(method: string, path: string, body?: unknown): Promise<unknown> {
    const headers = new Headers();
    if (accessToken) headers.set("authorization", `Bearer ${accessToken}`);
    if (body !== undefined) headers.set("content-type", "application/json");

    // React Native tidak punya batas waktu sendiri, jadi sinyal jelek bisa menggantung selamanya.
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
    let ok: boolean;
    let data: unknown;
    try {
      const { signal } = controller;
      const init = { method, headers, body: JSON.stringify(body), signal };
      const response = await fetch(`${url}/v1${path}`, init);
      if (response.status === 204) return undefined;
      ok = response.ok;
      data = await response.json();
    } catch {
      // Termasuk jawaban yang bukan JSON, contohnya dari proxy karena servernya mati.
      throw offline();
    } finally {
      clearTimeout(timer);
    }
    if (ok) return data;

    const failure = errorSchema.safeParse(data);
    if (!failure.success) throw offline();
    throw new ApiFailure(failure.data.error, failure.data.message);
  }

  /** Isi permintaan yang membawa token refresh. Di web kosong, karena cookie terkirim sendiri. */
  async function refreshBody() {
    const refreshToken = await refreshTokens?.read();
    return refreshToken ? { refreshToken } : undefined;
  }

  async function refresh() {
    const body = await refreshBody();
    if (refreshTokens && !body) throw unauthorized();
    const tokens = tokensSchema.parse(await send("POST", "/auth/refresh", body));
    if (tokens.refreshToken) await refreshTokens?.write(tokens.refreshToken);
    accessToken = tokens.accessToken;
  }

  /** Menyimpan token dari login yang baru berhasil. */
  async function startSession(data: unknown): Promise<User> {
    const result = loginResultSchema.parse(data);
    if (result.refreshToken) await refreshTokens?.write(result.refreshToken);
    accessToken = result.accessToken;
    return result.user;
  }

  async function forgetTokens() {
    accessToken = undefined;
    await refreshTokens?.write(null);
  }

  async function renewSession() {
    // Permintaan yang bersamaan menunggu perpanjangan yang sama.
    refreshing ??= refresh().finally(() => {
      refreshing = undefined;
    });
    try {
      await refreshing;
    } catch (error) {
      if (isUnauthorized(error)) {
        await forgetTokens();
        sessionEnded();
      }
      throw error;
    }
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
    await renewSession();
    return send(method, path, body);
  }

  /** Alamat file di server Chatara sendiri datang tanpa nama servernya. */
  const fullUrl = (path: string) => (path.startsWith("/") ? `${url}${path}` : path);

  const changeConversation = async (method: string, path: string, body?: unknown) =>
    conversationSchema.parse(await sendAsUser(method, path, body));

  /** Permintaan yang dipakai `createChatClient` untuk mengirim dan menyinkronkan pesan. */
  const chat: ChatApi = {
    async accessToken(renew) {
      if (renew || !accessToken) await renewSession();
      if (!accessToken) throw offline();
      return accessToken;
    },
    async listConversations() {
      return conversationListSchema.parse(await sendAsUser("GET", "/conversations"));
    },
    async listMessages(conversationId, query) {
      const params = new URLSearchParams();
      for (const [name, value] of Object.entries(query)) params.set(name, String(value));
      const path = `/conversations/${conversationId}/messages?${params}`;
      return messagePageSchema.parse(await sendAsUser("GET", path));
    },
    async requestUpload(id, size) {
      const upload = uploadSchema.parse(await sendAsUser("POST", "/uploads", { id, size }));
      return upload.url === null ? null : fullUrl(upload.url);
    },
    async requestDownload(id) {
      return fullUrl(downloadSchema.parse(await sendAsUser("GET", `/files/${id}`)).url);
    },
  };

  const keys: KeyApi = {
    async getStatus() {
      return keyStatusSchema.parse(await sendAsUser("GET", "/keys"));
    },
    async register(keys) {
      await sendAsUser("PUT", "/keys", keys);
    },
    async addPrekeys(prekeys) {
      await sendAsUser("POST", "/keys/prekeys", prekeys);
    },
  };

  const cipher: CipherApi = {
    async getRoster(conversationId) {
      return rosterSchema.parse(
        await sendAsUser("GET", `/conversations/${conversationId}/devices`),
      );
    },
    async claimPrekeys(conversationId, deviceIds) {
      const path = `/conversations/${conversationId}/prekeys`;
      return claimedPrekeysSchema.parse(await sendAsUser("POST", path, { deviceIds }));
    },
    async sendEnvelopes(conversationId, envelopes) {
      await sendAsUser("POST", `/conversations/${conversationId}/envelopes`, { envelopes });
    },
    async getInbox() {
      return inboxSchema.parse(await sendAsUser("GET", "/keys/inbox"));
    },
    async clearInbox(ids) {
      await sendAsUser("POST", "/keys/inbox/clear", { ids });
    },
    async saveBackups(backups) {
      await sendAsUser("POST", "/keys/backups", { backups });
    },
    async findBackups(groups) {
      return keyBackupsSchema.parse(await sendAsUser("POST", "/keys/backups/find", { groups }));
    },
  };

  return {
    chat,
    keys,
    cipher,

    /** Dipanggil saat sesi berakhir di tengah jalan, contohnya dikeluarkan dari perangkat lain. */
    onSessionEnd(callback: () => void) {
      sessionEnded = callback;
    },

    /** Masuk lagi dengan token dari kunjungan sebelumnya. `null` kalau belum login. */
    async restoreSession(): Promise<User | null> {
      try {
        return userSchema.parse(await sendAsUser("GET", "/me"));
      } catch (error) {
        if (isUnauthorized(error)) return null;
        throw error;
      }
    },

    async requestOtp(phone: string): Promise<OtpSent> {
      return otpSentSchema.parse(await send("POST", "/auth/otp", { phone }));
    },

    async verifyOtp(phone: string, code: string): Promise<User> {
      return startSession(await send("POST", "/auth/verify", { phone, code, device }));
    },

    /** Kode QR untuk masuk di perangkat ini lewat HP yang sudah masuk. */
    async createLink(): Promise<Link> {
      return linkSchema.parse(await send("POST", "/auth/link", { device }));
    },

    /** `null` selama belum disetujui di HP. Kunci akunnya masih terkunci untuk perangkat ini. */
    async claimLink({
      code,
      secret,
    }: Link): Promise<{ user: User; account: SharedAccount } | null> {
      const result = await send("POST", "/auth/link/claim", { code, secret });
      if (result === undefined) return null;
      const { account } = claimedLinkSchema.parse(result);
      return { user: await startSession(result), account };
    },

    /** Perangkat yang menampilkan kode QR ini. */
    async findLink(code: string): Promise<LinkDevice> {
      return linkDeviceSchema.parse(await sendAsUser("GET", `/link/${code}`));
    },

    /** Mengizinkan perangkat itu masuk ke akun ini, dan mengirim kunci akunnya. */
    async approveLink(code: string, account: SharedAccount) {
      await sendAsUser("POST", `/link/${code}`, account);
    },

    async logout() {
      // Ditunggu dulu, supaya token hasil perpanjangan tidak tersimpan lagi setelah keluar.
      await refreshing?.catch(() => {});
      await send("POST", "/auth/logout", await refreshBody());
      await forgetTokens();
    },

    /** Pengumuman dan versi yang terakhir dirilis. Tidak butuh login. */
    async getInfo(): Promise<Info> {
      return infoSchema.parse(await send("GET", "/info"));
    },

    /** Menghapus akun ini di server. Semua perangkatnya ikut keluar. */
    async deleteAccount() {
      await sendAsUser("DELETE", "/me");
      await forgetTokens();
    },

    async updateProfile(profile: UpdateProfile): Promise<User> {
      return userSchema.parse(await sendAsUser("PATCH", "/me", profile));
    },

    async getPrivacy(): Promise<Privacy> {
      return privacySchema.parse(await sendAsUser("GET", "/me/privacy"));
    },

    async updatePrivacy(privacy: Privacy): Promise<Privacy> {
      return privacySchema.parse(await sendAsUser("PATCH", "/me/privacy", privacy));
    },

    async listDevices(): Promise<Device[]> {
      return deviceListSchema.parse(await sendAsUser("GET", "/devices"));
    },

    async removeDevice(id: string) {
      await sendAsUser("DELETE", `/devices/${id}`);
    },

    async getPushConfig(): Promise<PushConfig> {
      return pushConfigSchema.parse(await sendAsUser("GET", "/push"));
    },

    /** Mengaktifkan notifikasi untuk perangkat ini. */
    async savePushTarget(target: PushTarget) {
      await sendAsUser("PUT", "/push", target);
    },

    async removePushTarget() {
      await sendAsUser("DELETE", "/push");
    },

    async findUser(phone: string): Promise<User> {
      return userSchema.parse(await sendAsUser("POST", "/users/lookup", { phone }));
    },

    /** Siapa saja dari nomor-nomor ini yang memakai Chatara. */
    async matchContacts(phones: string[]): Promise<User[]> {
      const users: User[] = [];
      for (let start = 0; start < phones.length; start += CONTACTS_MAX) {
        const body = { phones: phones.slice(start, start + CONTACTS_MAX) };
        users.push(...matchedUsersSchema.parse(await sendAsUser("POST", "/contacts/match", body)));
      }
      return users;
    },

    /** Membuka chat 1-on-1, atau membuatnya kalau belum ada. */
    openChat: (userId: string) =>
      changeConversation("POST", "/conversations", { type: "direct", userId }),

    /** Memblokir atau membukanya lagi. Hasilnya chat 1-on-1 dengan orang itu. */
    setBlocked: (userId: string, isBlocked: boolean) =>
      changeConversation(isBlocked ? "PUT" : "DELETE", `/blocks/${userId}`),

    async report(report: NewReport) {
      await sendAsUser("POST", "/reports", report);
    },

    /** Permintaan yang diulang dengan `id` yang sama tidak membuat grup kedua. */
    createGroup: (group: { id: string; title: string; memberIds: string[] }) =>
      changeConversation("POST", "/conversations", { type: "group", ...group }),

    updateGroup: (id: string, change: UpdateGroup) =>
      changeConversation("PATCH", `/conversations/${id}`, change),

    addMembers: (id: string, userIds: string[]) =>
      changeConversation("POST", `/conversations/${id}/members`, { userIds }),

    setRole: (id: string, userId: string, role: Role) =>
      changeConversation("PATCH", `/conversations/${id}/members/${userId}`, { role }),

    /** Dengan ID sendiri berarti keluar dari grup. */
    removeMember: (id: string, userId: string) =>
      changeConversation("DELETE", `/conversations/${id}/members/${userId}`),
  };
}

export type Api = ReturnType<typeof createApi>;
