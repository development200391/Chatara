import type { Info, ReportReason } from "@chatara/shared";
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { type Activity, describePresence, describeTyping } from "./activity.ts";
import { type Api, messageOf } from "./api.ts";
import { type Call, type Calls, describeCall } from "./calls.ts";
import type { ChatClient } from "./client.ts";
import type { Friend } from "./contacts.ts";
import { formatDuration } from "./file.ts";
import { nameOf } from "./group.ts";
import type { Keyring } from "./keyring.ts";
import { partnerOf } from "./labels.ts";
import { parseOtherPhone } from "./people.ts";
import type { LocalConversation } from "./store.ts";
import { type TransferFile, type Transfers, transferName } from "./transfers.ts";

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

  const chosen = people.map(({ user }) => user).filter(({ id }) => selected.has(id));
  return { people, chosen, selected, toggle, phone, setPhone, addPhone, busy, error };
}

export type People = ReturnType<typeof usePeople>;

const noKeyring: Pick<Keyring, "subscribe" | "state"> = {
  subscribe: () => () => {},
  state: () => "checking",
};

/** Apakah kunci akunnya sudah ada di perangkat ini. */
export const useKeyState = ({ subscribe, state }: typeof noKeyring = noKeyring) =>
  useSyncExternalStore(subscribe, state);

/** Kemajuan unggah atau unduh dalam persen, atau `undefined` kalau tidak sedang berjalan. */
export function useProgress({ subscribe, progressOf }: Transfers, name: string) {
  return useSyncExternalStore(subscribe, () => progressOf(name));
}

/** Kode untuk dicocokkan dengan lawan bicara. `undefined` selama dihitung, atau belum ada. */
export function useSecurityCode(
  client: ChatClient | undefined,
  conversationId: string,
  partnerId: string | undefined,
) {
  const [code, setCode] = useState<string>();
  useEffect(() => {
    if (!client || !partnerId) return;
    let isCurrent = true;
    client.securityCode(conversationId, partnerId).then(
      (found) => {
        if (isCurrent) setCode(found);
      },
      () => {},
    );
    return () => {
      isCurrent = false;
    };
  }, [client, conversationId, partnerId]);
  return code;
}

/** Mengunduh satu file ke perangkat ini, dengan persentase dan kabar gagalnya. */
export function useDownload(transfers: Transfers, { id, size, secret }: TransferFile) {
  const { key, digest } = secret ?? {};
  const name = transferName({ id, ...(secret && { secret }) });
  const progress = useProgress(transfers, name);
  const [failed, setFailed] = useState(false);
  const isCancelled = useRef(false);

  /** Hasilnya `true` kalau filenya sudah tersimpan. */
  const download = useCallback(async () => {
    setFailed(false);
    isCancelled.current = false;
    try {
      const isSealed = key !== undefined && digest !== undefined;
      await transfers.download({ id, size, ...(isSealed && { secret: { key, digest } }) });
      return true;
    } catch {
      setFailed(!isCancelled.current);
      return false;
    }
  }, [transfers, id, size, key, digest]);

  const cancel = useCallback(() => {
    isCancelled.current = true;
    transfers.cancel(name);
  }, [transfers, name]);

  return { progress, failed, download, cancel };
}

interface ActivityOptions {
  activity: Activity | undefined;
  conversation: LocalConversation | undefined;
  ownId: string;
  /** Layarnya sedang yang paling depan. */
  isShown: boolean;
}

/** Contoh "online" atau "Rani sedang mengetik". `undefined` kalau tidak ada. */
export function useActivity({ activity, conversation, ownId, isShown }: ActivityOptions) {
  const partnerId = conversation && partnerOf(conversation, ownId)?.id;
  const isWatching = isShown && !conversation?.isBlocked;
  useEffect(() => {
    if (activity && partnerId && isWatching) return activity.watch(partnerId);
  }, [activity, partnerId, isWatching]);

  const subscribe = useCallback(
    (listener: () => void) => activity?.subscribe(listener) ?? (() => {}),
    [activity],
  );
  const presence = useSyncExternalStore(subscribe, () =>
    partnerId ? activity?.presenceOf(partnerId) : undefined,
  );
  const typists = useSyncExternalStore(subscribe, () =>
    conversation ? activity?.typistsIn(conversation.id) : undefined,
  );
  const typing = conversation && typists && describeTyping(conversation, typists);
  return typing ?? describePresence(presence);
}

/** Pengaturan siapa yang boleh melihat status online. `undefined` selama belum dimuat. */
export function useActivitySetting(api: Pick<Api, "getPrivacy" | "updatePrivacy">) {
  const [isShown, setIsShown] = useState<boolean>();
  const { busy, error, submit } = useSubmit();

  useEffect(() => {
    // Kalau gagal dimuat, pengaturannya tidak ditampilkan.
    api.getPrivacy().then(
      ({ showsActivity }) => setIsShown(showsActivity),
      () => {},
    );
  }, [api]);

  const toggle = () =>
    submit(async () => {
      const { showsActivity } = await api.updatePrivacy({ showsActivity: !isShown });
      setIsShown(showsActivity);
    });

  return { isShown, busy, error, toggle };
}

const INFO_EVERY_MS = 6 * 60 * 60 * 1000;

/** Kabar terbaru dari pengelola server. Dicek saat dibuka, lalu paling sering setiap 6 jam. */
export function useInfo(api: Pick<Api, "getInfo">, isActive: boolean): Info | undefined {
  const checkedAt = useRef(0);
  const [info, setInfo] = useState<Info>();

  useEffect(() => {
    if (!isActive || Date.now() - checkedAt.current < INFO_EVERY_MS) return;
    api.getInfo().then(
      (found) => {
        checkedAt.current = Date.now();
        setInfo(found);
      },
      // Dicoba lagi saat aplikasinya dibuka berikutnya.
      () => {},
    );
  }, [api, isActive]);

  return info;
}

/** Memblokir lawan bicara, atau membukanya lagi. */
export function useBlock(
  api: Pick<Api, "setBlocked">,
  client: Pick<ChatClient, "addConversation"> | undefined,
) {
  const { submit, ...status } = useSubmit();
  const setBlocked = (userId: string, isBlocked: boolean) =>
    submit(async () => client?.addConversation(await api.setBlocked(userId, isBlocked)));
  return { ...status, setBlocked };
}

/** Melaporkan seseorang. Alasannya dipilih dulu, lalu langsung terkirim. */
export function useReport(api: Pick<Api, "report">, userId: string) {
  const [step, setStep] = useState<"closed" | "choosing" | "sent">("closed");
  const { busy, error, submit } = useSubmit();
  return {
    step,
    busy,
    error,
    open: () => setStep("choosing"),
    close: () => setStep("closed"),
    send: (reason: ReportReason) =>
      submit(async () => {
        await api.report({ userId, reason });
        setStep("sent");
      }),
  };
}

const noCalls: Pick<Calls, "subscribe" | "current"> = {
  subscribe: () => () => {},
  current: () => undefined,
};

/** Panggilan di perangkat ini, atau `undefined` kalau tidak ada. */
export const useCall = ({ subscribe, current }: typeof noCalls = noCalls) =>
  useSyncExternalStore(subscribe, current);

/** Keterangan di bawah nama lawan bicara. Selama berbicara, isinya lama panggilan. */
export function useCallStatus(call: Call): string {
  const { connectedAt = 0 } = call;
  const status = describeCall(call);
  const isTicking = status === undefined;
  const [now, setNow] = useState(Date.now);

  useEffect(() => {
    if (!isTicking) return;
    setNow(Date.now());
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [isTicking]);

  return status ?? formatDuration(Math.max(0, Math.floor((now - connectedAt) / 1000)));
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
