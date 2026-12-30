import { paths } from "./route.ts";

export function MissingChat() {
  return (
    <div className="empty is-late">
      <p>Chat ini belum ada di perangkat ini.</p>
      <a className="link" href={paths.list}>
        Kembali ke daftar chat
      </a>
    </div>
  );
}
