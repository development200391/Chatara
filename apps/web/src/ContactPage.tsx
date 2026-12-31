import {
  blockWarning,
  type ChatClient,
  formatSecurityCode,
  hasAccount,
  type LocalStore,
  nameOf,
  partnerOf,
  phoneOf,
  reportLabels,
  securityCodeHint,
} from "@chatara/client-core";
import { useBlock, useReport, useSecurityCode } from "@chatara/client-core/react";
import { reportReasonSchema, type User } from "@chatara/shared";
import { useLiveQuery } from "dexie-react-hooks";
import { Avatar } from "./Avatar.tsx";
import { api } from "./api.ts";
import { MissingChat } from "./MissingChat.tsx";
import { paths } from "./route.ts";

interface ContactPageProps {
  /** ID chat 1-on-1 dengannya. */
  id: string;
  client: ChatClient;
  store: LocalStore;
  user: User;
}

/** Info lawan bicara, tempat memblokir dan melaporkannya. */
export function ContactPage({ id, client, store, user }: ContactPageProps) {
  const conversation = useLiveQuery(() => store.getConversation(id), [store, id]);
  const { busy, error, setBlocked } = useBlock(api, client);
  const partner = conversation && partnerOf(conversation, user.id);
  const isDeleted = partner !== undefined && !hasAccount(partner);
  const code = useSecurityCode(client, id, isDeleted ? undefined : partner?.id);
  if (!partner) return <MissingChat />;

  const { isBlocked } = conversation;
  const name = nameOf(partner);

  function toggle(userId: string) {
    if (!isBlocked && !confirm(`Blokir ${name}? ${blockWarning}`)) return;
    setBlocked(userId, !isBlocked);
  }

  return (
    <>
      <a className="link back" href={paths.chat(id)}>
        Kembali ke chat
      </a>
      <Avatar name={name} photo={partner.avatarKey} isLarge />
      <h1>{name}</h1>
      <div className="row">
        <p className="bubble bubble-ask">
          {phoneOf(partner) ?? "Akun ini sudah dihapus."}
          {partner.about && <span className="help">{partner.about}</span>}
        </p>
      </div>
      {code && (
        <>
          <h2>Kode keamanan</h2>
          <p className="secret-code">{formatSecurityCode(code)}</p>
          <p className="hint">{securityCodeHint(name)}</p>
        </>
      )}
      {!isDeleted && (
        <button
          type="button"
          className="button button-quiet"
          onClick={() => toggle(partner.id)}
          disabled={busy}
        >
          {isBlocked ? "Buka blokir" : "Blokir"}
        </button>
      )}
      {error && (
        <p className="hint is-error" role="alert">
          {error}
        </p>
      )}
      <Report userId={partner.id} name={name} />
    </>
  );
}

function Report({ userId, name }: { userId: string; name: string }) {
  const { step, busy, error, open, close, send } = useReport(api, userId);

  if (step === "sent") {
    return (
      <p className="hint" role="status">
        Laporanmu sudah terkirim. Terima kasih.
      </p>
    );
  }
  if (step === "closed") {
    return (
      <button type="button" className="button button-quiet" onClick={open}>
        Laporkan
      </button>
    );
  }
  return (
    <>
      <h2>Kenapa kamu melaporkan {name}?</h2>
      {reportReasonSchema.options.map((reason) => (
        <button
          key={reason}
          type="button"
          className="button button-quiet"
          onClick={() => send(reason)}
          disabled={busy}
        >
          {reportLabels[reason]}
        </button>
      ))}
      {error && (
        <p className="hint is-error" role="alert">
          {error}
        </p>
      )}
      <button type="button" className="link" onClick={close} disabled={busy}>
        Batal
      </button>
    </>
  );
}
