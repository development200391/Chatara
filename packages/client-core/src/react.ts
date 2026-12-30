import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { type Api, messageOf } from "./api.ts";
import type { Friend } from "./contacts.ts";
import { nameOf } from "./group.ts";
import { parseOtherPhone } from "./people.ts";
import type { Transfers } from "./transfers.ts";

/** Menjalankan satu aksi ke server, lengkap dengan status sibuk dan pesan gagalnya. */
export function useSubmit() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();

  async function submit(action: () => Promise<void>) {
    if (busy) return;
    setBusy(true);
    setError(undefined);
    try {
      await action();
    } catch (reason) {
      setError(messageOf(reason));
    } finally {
      setBusy(false);
    }
  }

  return { busy, error, setError, submit };
}

interface PeopleOptions {
  api: Pick<Api, "findUser">;
  ownPhone: string;
  /** Yang sudah di dalam grup, jadi tidak perlu dipilih. */
  memberIds?: string[];
}

/** Memilih orang untuk grup, dari `known` atau dicari lewat nomor HP. */
export function usePeople(known: Friend[], { api, ownPhone, memberIds = [] }: PeopleOptions) {
  const [found, setFound] = useState<Friend[]>([]);
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set());
  const [phone, setPhone] = useState("");
  const { busy, error, setError, submit } = useSubmit();

  const knownIds = new Set(known.map(({ user }) => user.id));
  const people = [...found.filter(({ user }) => !knownIds.has(user.id)), ...known].filter(
    ({ user }) => !memberIds.includes(user.id),
  );

  const addPhone = () =>
    submit(async () => {
      const wanted = parseOtherPhone(phone, ownPhone);
      const listed = people.find(({ user }) => user.phone === wanted)?.user;
      const user = listed ?? (await api.findUser(wanted));
      if (memberIds.includes(user.id)) {
        setError("Orang ini sudah ada di grup.");
        return;
      }
      if (!listed) setFound([{ user, contactName: nameOf(user) }, ...found]);
      setSelected((ids) => new Set(ids).add(user.id));
      setPhone("");
    });

  function toggle(id: string) {
    setSelected((ids) => {
      const next = new Set(ids);
      if (!next.delete(id)) next.add(id);
      return next;
    });
  }

  return { people, selected, toggle, phone, setPhone, addPhone, busy, error };
}

export type People = ReturnType<typeof usePeople>;

/** Kemajuan unggah atau unduh dalam persen, atau `undefined` kalau tidak sedang berjalan. */
export function useProgress({ subscribe, progressOf }: Transfers, fileId: string) {
  return useSyncExternalStore(subscribe, () => progressOf(fileId));
}

/** Mengunduh satu file ke perangkat ini, dengan persentase dan kabar gagalnya. */
export function useDownload(transfers: Transfers, { id, size }: { id: string; size: number }) {
  const progress = useProgress(transfers, id);
  const [failed, setFailed] = useState(false);
  const isCancelled = useRef(false);

  /** Hasilnya `true` kalau filenya sudah tersimpan. */
  const download = useCallback(async () => {
    setFailed(false);
    isCancelled.current = false;
    try {
      await transfers.download(id, size);
      return true;
    } catch {
      setFailed(!isCancelled.current);
      return false;
    }
  }, [transfers, id, size]);

  const cancel = useCallback(() => {
    isCancelled.current = true;
    transfers.cancel(id);
  }, [transfers, id]);

  return { progress, failed, download, cancel };
}

/** Hitung mundur sampai `time` (dalam milidetik), untuk tombol yang belum boleh ditekan. */
export function useSecondsUntil(time: number) {
  const [now, setNow] = useState(Date.now);

  useEffect(() => {
    setNow(Date.now());
    const timer = setInterval(() => {
      setNow(Date.now());
      if (Date.now() >= time) clearInterval(timer);
    }, 1000);
    return () => clearInterval(timer);
  }, [time]);

  return Math.max(0, Math.ceil((time - now) / 1000));
}
