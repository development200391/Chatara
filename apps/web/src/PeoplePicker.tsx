import type { LocalStore } from "@chatara/client-core";
import { peopleFrom } from "@chatara/client-core";
import { type People, usePeople } from "@chatara/client-core/react";
import { formatPhone, type User } from "@chatara/shared";
import { useLiveQuery } from "dexie-react-hooks";
import { Avatar } from "./Avatar.tsx";
import { api } from "./api.ts";
import { Field } from "./Field.tsx";

/** Yang bisa dipilih di web: lawan chat 1-on-1, atau dicari lewat nomor. */
export function useChatPeople(store: LocalStore, user: User, memberIds?: string[]) {
  const chats = useLiveQuery(() => store.listChats(), [store]) ?? [];
  return usePeople(peopleFrom(chats, [], user.id), {
    api,
    ownPhone: user.phone,
    ...(memberIds && { memberIds }),
  });
}

/** Jumlah yang dipilih, untuk tulisan di tombol. */
export const withCount = (count: number) => (count > 0 ? ` (${count} orang)` : "");

export function PeoplePicker({ people, selected, toggle, ...search }: People) {
  return (
    <>
      <fieldset className="people">
        <legend className="bubble bubble-ask">Siapa yang mau diajak?</legend>
        {people.map(({ user, contactName }) => (
          <label key={user.id}>
            <input
              type="checkbox"
              checked={selected.has(user.id)}
              onChange={() => toggle(user.id)}
            />
            <Avatar name={contactName} photo={user.avatarKey} />
            <span className="summary">
              <strong>{contactName}</strong>
              <small>{formatPhone(user.phone)}</small>
            </span>
          </label>
        ))}
      </fieldset>
      <Field
        question="Belum ada di daftar? Cari nomornya."
        error={search.error}
        type="tel"
        autoComplete="off"
        placeholder="0812 3456 7890"
        value={search.phone}
        onChange={(event) => search.setPhone(event.target.value)}
        onKeyDown={(event) => {
          if (event.key !== "Enter") return;
          // Tanpa ini, Enter langsung membuat grupnya.
          event.preventDefault();
          search.addPhone();
        }}
        readOnly={search.busy}
      />
      <button
        type="button"
        className="button button-quiet"
        onClick={search.addPhone}
        disabled={search.busy || !search.phone.trim()}
      >
        {search.busy ? "Mencari" : "Tambahkan nomor ini"}
      </button>
    </>
  );
}
