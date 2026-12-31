import { sql } from "drizzle-orm";
import type { Database } from "./client.ts";
import { conversationMembers, conversations, devices, messages, prekeys } from "./schema.ts";

/** Jauh lebih banyak daripada pesan yang mungkin terkirim di menit terakhir yang hilang. */
const SPARE_SEQS = 100;
const ACTIVE_DAYS = 30;

/**
 * Dijalankan sekali setelah database dipulihkan dari cadangan, sebelum server menyala. Perangkat
 * pengguna bisa sudah menerima sesuatu yang tidak sempat dicadangkan.
 */
export const repairAfterRestore = (db: Database) =>
  db.transaction(async (tx) => {
    // Kunci yang sudah pernah diberikan tidak boleh diberikan lagi. Perangkatnya mengisi yang baru
    // sendiri begitu tersambung.
    await tx.delete(prekeys);

    // Nomor urut yang mungkin sudah terpakai diisi perintah hapus tanpa isi, yang diabaikan
    // aplikasi. Tanpa ini, pesan baru memakai nomor lama dan dikira sudah pernah diterima.
    // Pengirimnya harus yang masih menjadi anggota, karena aplikasi curiga pada orang yang menulis
    // setelah keluar dari grup.
    await tx.execute(sql`
      insert into ${messages}
        (id, conversation_id, seq, sender_id, sender_device_id, kind, target_id, enc, payload)
      select uuidv7(), last.conversation_id, last.seq + spare, sender.user_id, sender.device_id,
        'delete', last.id, 1, ''
      from ${conversations} conversation
      join ${messages} last
        on last.conversation_id = conversation.id and last.seq = conversation.last_seq
      cross join lateral (
        select member.user_id, device.id as device_id
        from ${conversationMembers} member
        join ${devices} device on device.user_id = member.user_id
        where member.conversation_id = conversation.id and member.left_seq is null
        order by member.joined_seq, device.id
        limit 1
      ) sender
      cross join generate_series(1, ${SPARE_SEQS}::int) spare
      where last.created_at > now() - make_interval(days => ${ACTIVE_DAYS}::int)
    `);
    await tx.execute(sql`
      update ${conversations} set last_seq = newest.seq
      from (select conversation_id, max(seq) as seq from ${messages} group by conversation_id) newest
      where newest.conversation_id = ${conversations.id} and newest.seq > ${conversations.lastSeq}
    `);
  });
