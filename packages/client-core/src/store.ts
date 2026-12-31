import type { Conversation, MemberReceipt, Message, MessagePage, Person } from "@chatara/shared";
import type { KeyStore } from "./keyring.ts";

/** Pesan di perangkat ini, termasuk yang belum terkirim. Isinya sudah dibuka kalau `enc` 0. */
export interface LocalMessage extends Omit<Message, "seq"> {
  /** Kosong selama server belum menerimanya. */
  seq?: number;
  /** `uploading` berarti filenya belum sampai, jadi pesannya belum bisa dikirim. */
  status: "uploading" | "pending" | "sent" | "failed";
  /** Isinya hasil edit. Diisi saat pesannya dibaca, dan tidak ikut disimpan. */
  isEdited?: boolean;
  /** Edit yang sedang tampil. Juga tidak ikut disimpan. */
  editId?: string;
  /** Edit atau hapusnya belum sampai ke server. Juga tidak ikut disimpan. */
  isChanging?: boolean;
  /** Isinya kosong, padahal pengirimnya tidak menghapusnya. Juga tidak ikut disimpan. */
  isMissing?: boolean;
}

export type UnsentStatus = Exclude<LocalMessage["status"], "sent">;

export interface LocalConversation extends Conversation {
  /**
   * Yang masuknya diketahui pengguna: sudah ada sejak percakapan ini pertama terlihat, atau
   * tercatat di chat. Hilang dari sini kalau keluarnya juga tercatat.
   */
  announcedIds?: string[];
  /**
   * Yang tidak ada lagi di grup. Pesannya masih dibuka sampai nomor ini. Kalau juga ada di
   * `announcedIds`, server belum menyampaikan catatan keluarnya.
   */
  leftSeqs?: Record<string, number>;
  /**
   * Semua pesan dari `firstSeq` sampai `syncedSeq` ada di perangkat, tanpa ada yang terlewat.
   * Kosong kalau belum pernah sinkron.
   */
  firstSeq?: number;
  syncedSeq?: number;
  /** Masih ada pesan lama di server yang belum diambil. */
  hasOlder: boolean;
}

/**
 * Penyimpanan di perangkat: IndexedDB di web dan desktop, SQLite di mobile.
 * Setiap fungsi harus tersimpan utuh atau tidak sama sekali, karena beberapa tab bisa memakainya
 * bersamaan.
 */
export interface ChatStore {
  /**
   * Menambah atau memperbarui percakapan. Batas pesan yang sudah ada tidak berubah.
   * Percakapan baru dengan `lastSeq` 0 langsung dianggap sinkron, jadi `syncedSeq`-nya 0.
   * `notes` adalah catatan perubahan grupnya. Ikut disimpan selama menyambung dengan `syncedSeq`.
   * Hasilnya ID foto profil dan foto grup yang sudah diganti, untuk dihapus dari perangkat.
   */
  saveConversations(conversations: Conversation[], notes?: Message[]): Promise<string[]>;
  /** Pengguna sudah tahu bahwa `ids` ada, atau pernah ada, di grup ini. */
  acceptMembers(conversationId: string, ids: string[]): Promise<void>;
  /**
   * Mencatat grup yang akan diminta ke server. Yang diakui hanya anggota di sini. Tidak mengubah
   * apa pun kalau grupnya sudah ada di server.
   */
  startGroup(group: Conversation): Promise<void>;
  /** Memperbarui profil orang ini di semua percakapannya. Hasilnya sama dengan di atas. */
  saveUser(user: Person): Promise<string[]>;
  /** Mencatat sampai mana para anggota sudah menerima atau membaca. */
  saveReceipts(receipts: MemberReceipt[]): Promise<void>;
  getConversation(id: string): Promise<LocalConversation | undefined>;

  /**
   * Menyimpan satu pesan dari server. Pesan yang sudah ada tidak pernah diganti. Hasilnya `false`
   * dan tidak ada yang disimpan kalau nomornya melompat dari `syncedSeq`, artinya ada pesan
   * sebelumnya yang belum diterima.
   */
  receive(message: Message): Promise<boolean>;

  /**
   * Menyimpan pesan yang lebih baru dari `syncedSeq`, atau halaman terbaru kalau belum ada.
   * Gagal kalau halamannya tidak menyambung dengan pesan yang sudah ada.
   */
  saveNewer(conversationId: string, page: MessagePage): Promise<void>;

  /** Menyimpan pesan yang lebih lama dari yang sudah ada. */
  saveOlder(conversationId: string, page: MessagePage): Promise<void>;

  /**
   * Mengosongkan isi pesan yang dituju `deletes`, juga semua editannya, kalau memang milik orang
   * yang sama. Hasilnya ID filenya, untuk dihapus dari perangkat.
   */
  erase(deletes: Omit<Message, "seq">[]): Promise<string[]>;

  /** Yang kuncinya belum didapat. */
  listLocked(): Promise<LocalMessage[]>;
  /** Menyimpan isi yang sudah terbuka. Yang sementara itu sudah dihapus dibiarkan. */
  unlock(messages: LocalMessage[]): Promise<void>;

  addPending(message: LocalMessage): Promise<void>;
  /** Yang masih menunggu diunggah atau dikirim, urut dari yang paling dulu ditulis. */
  listOutbox(): Promise<LocalMessage[]>;
  /** Tidak mengubah pesan yang sudah terkirim. `payload` diisi kalau isinya ikut berubah. */
  setStatus(id: string, status: UnsentStatus, payload?: string): Promise<void>;
  /** Hanya untuk yang sedang diunggah atau gagal. Hasilnya `false` kalau sudah terlanjur dikirim. */
  removeUnsent(id: string): Promise<boolean>;
}

export interface Chat {
  conversation: LocalConversation;
  /** Pesan terbaru di perangkat ini, termasuk yang belum terkirim. */
  last: LocalMessage | undefined;
  /** Pesan orang lain di perangkat ini yang belum dibaca. */
  unread: number;
}

/**
 * Yang dibaca tampilan dari penyimpanan di perangkat. Pesan `edit` dan `delete` tidak pernah ikut,
 * karena sudah diterapkan ke pesan yang ditujunya.
 */
export interface LocalStore extends ChatStore {
  keys: KeyStore;
  /** Semua percakapan yang sudah ada di server, yang terbaru di atas. */
  listChats(): Promise<Chat[]>;
  /** Pesan terbaru sebanyak `limit`, lalu yang belum terkirim. Urut dari yang paling lama. */
  listMessages(conversationId: string, limit: number): Promise<LocalMessage[]>;
  /** Yang tidak ada di perangkat ini dilewati. */
  findMessages(ids: string[]): Promise<LocalMessage[]>;
  /** Pesan yang akan hilang kalau penyimpanannya dihapus, termasuk yang gagal terkirim. */
  countUnsent(): Promise<number>;
  close(): void;
}
