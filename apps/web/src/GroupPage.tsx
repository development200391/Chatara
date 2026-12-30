import {
  type ChatClient,
  currentMembers,
  type LocalConversation,
  type LocalStore,
  nameOf,
  openDirect,
  roleOf,
  titleOf,
} from "@chatara/client-core";
import { useSubmit } from "@chatara/client-core/react";
import { type Conversation, formatPhone, type Member, TITLE_MAX, type User } from "@chatara/shared";
import { useLiveQuery } from "dexie-react-hooks";
import { type SubmitEvent, useState } from "react";
import { Avatar } from "./Avatar.tsx";
import { api } from "./api.ts";
import { Field, focusOnMount } from "./Field.tsx";
import { MissingChat } from "./MissingChat.tsx";
import { PeoplePicker, useChatPeople, withCount } from "./PeoplePicker.tsx";
import { PhotoSetting } from "./PhotoSetting.tsx";
import { paths, replaceWith } from "./route.ts";

interface GroupPageProps {
  id: string;
  client: ChatClient;
  store: LocalStore;
  user: User;
}

interface GroupProps extends GroupPageProps {
  group: LocalConversation;
}

/** Info grup, dan pengaturannya untuk admin. */
export function GroupPage(props: GroupPageProps) {
  const { id, store } = props;
  const [page, setPage] = useState<"info" | "title" | "people">("info");
  const group = useLiveQuery(() => store.getConversation(id), [store, id]);
  if (group?.type !== "group") return <MissingChat />;

  const back = () => setPage("info");
  if (page === "title") return <TitleForm {...props} group={group} onClose={back} />;
  if (page === "people") return <PeopleForm {...props} group={group} onClose={back} />;
  return (
    <Info
      {...props}
      group={group}
      onEditTitle={() => setPage("title")}
      onAddPeople={() => setPage("people")}
    />
  );
}

interface InfoProps extends GroupProps {
  onEditTitle: () => void;
  onAddPeople: () => void;
}

function Info({ id, client, store, user, group, onEditTitle, onAddPeople }: InfoProps) {
  const { busy, error, submit } = useSubmit();
  const members = currentMembers(group);
  const role = roleOf(group, user.id);
  const isAdmin = role === "admin";
  const title = titleOf(group, user.id);

  const change = (request: () => Promise<Conversation>) =>
    submit(async () => client.addConversation(await request()));

  const openChat = ({ id: userId, phone }: Member) =>
    submit(async () => {
      replaceWith(
        paths.chat(await openDirect({ api, client, store, ownId: user.id, phone, userId })),
      );
    });

  function remove(member: Member) {
    if (!confirm(`Keluarkan ${nameOf(member)} dari grup?`)) return;
    change(() => api.removeMember(id, member.id));
  }

  function leave() {
    if (!confirm("Keluar dari grup ini? Pesan lamanya tetap bisa dibaca.")) return;
    change(() => api.removeMember(id, user.id));
  }

  return (
    <>
      <a className="link back" href={paths.chat(id)}>
        Kembali ke chat
      </a>
      {isAdmin ? (
        <PhotoSetting
          name={title}
          photo={group.avatarKey}
          client={client}
          onChange={async (avatarKey) =>
            client.addConversation(await api.updateGroup(id, { avatarKey }))
          }
        />
      ) : (
        <Avatar name={title} photo={group.avatarKey} isLarge />
      )}
      <h1>{title}</h1>
      {error && (
        <p className="hint is-error" role="alert">
          {error}
        </p>
      )}
      {role === "left" ? (
        <p>Kamu sudah bukan anggota grup ini.</p>
      ) : (
        <>
          {isAdmin && (
            <>
              <button type="button" className="button" onClick={onAddPeople} disabled={busy}>
                Tambah anggota
              </button>
              <button
                type="button"
                className="button button-quiet"
                onClick={onEditTitle}
                disabled={busy}
              >
                Ubah judul
              </button>
            </>
          )}
          <h2>{members.length} anggota</h2>
          <ul className="members">
            {members.map((member) => (
              <li key={member.id}>
                {member.id === user.id ? (
                  <MemberName member={member} name="Kamu" />
                ) : (
                  <details name="anggota">
                    <summary>
                      <MemberName member={member} name={nameOf(member)} />
                    </summary>
                    <div className="actions">
                      <button
                        type="button"
                        className="link"
                        onClick={() => openChat(member)}
                        disabled={busy}
                      >
                        Chat
                      </button>
                      {isAdmin && (
                        <>
                          <button
                            type="button"
                            className="link"
                            onClick={() =>
                              change(() =>
                                api.setRole(
                                  id,
                                  member.id,
                                  member.role === "admin" ? "member" : "admin",
                                ),
                              )
                            }
                            disabled={busy}
                          >
                            {member.role === "admin" ? "Cabut peran admin" : "Jadikan admin"}
                          </button>
                          <button
                            type="button"
                            className="link"
                            onClick={() => remove(member)}
                            disabled={busy}
                          >
                            Keluarkan
                          </button>
                        </>
                      )}
                    </div>
                  </details>
                )}
              </li>
            ))}
          </ul>
          <button type="button" className="button button-quiet" onClick={leave} disabled={busy}>
            Keluar dari grup
          </button>
        </>
      )}
    </>
  );
}

function MemberName({ member, name }: { member: Member; name: string }) {
  return (
    <span className="member">
      <Avatar name={name} photo={member.avatarKey} />
      <span className="summary">
        <strong>{name}</strong>
        <small>{formatPhone(member.phone)}</small>
      </span>
      {member.role === "admin" && <small>Admin</small>}
    </span>
  );
}

function TitleForm({ id, client, group, onClose }: GroupProps & { onClose: () => void }) {
  const [title, setTitle] = useState(group.title ?? "");
  const { busy, error, setError, submit } = useSubmit();

  function handleSubmit(event: SubmitEvent) {
    event.preventDefault();
    if (!title.trim()) {
      setError("Judul grupnya belum diisi.");
      return;
    }
    submit(async () => {
      await client.addConversation(await api.updateGroup(id, { title }));
      onClose();
    });
  }

  return (
    <form onSubmit={handleSubmit} noValidate>
      <h1>Ubah judul</h1>
      <Field
        ref={focusOnMount}
        question="Apa judul grupnya?"
        error={error}
        autoComplete="off"
        maxLength={TITLE_MAX}
        value={title}
        onChange={(event) => setTitle(event.target.value)}
        readOnly={busy}
      />
      <button type="submit" className="button" disabled={busy}>
        {busy ? "Menyimpan" : "Simpan"}
      </button>
      <button type="button" className="button button-quiet" onClick={onClose}>
        Batal
      </button>
    </form>
  );
}

function PeopleForm({
  id,
  client,
  store,
  user,
  group,
  onClose,
}: GroupProps & { onClose: () => void }) {
  const memberIds = currentMembers(group).map((member) => member.id);
  const people = useChatPeople(store, user, memberIds);
  const { busy, error, submit } = useSubmit();

  function handleSubmit(event: SubmitEvent) {
    event.preventDefault();
    submit(async () => {
      await client.addConversation(await api.addMembers(id, [...people.selected]));
      onClose();
    });
  }

  return (
    <form onSubmit={handleSubmit} noValidate>
      <h1>Tambah anggota</h1>
      <PeoplePicker {...people} />
      {error && (
        <p className="hint is-error" role="alert">
          {error}
        </p>
      )}
      <button type="submit" className="button" disabled={busy || people.selected.size === 0}>
        {busy ? "Menambahkan" : `Tambahkan${withCount(people.selected.size)}`}
      </button>
      <button type="button" className="button button-quiet" onClick={onClose}>
        Batal
      </button>
    </form>
  );
}
