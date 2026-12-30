import { useSyncExternalStore } from "react";

export type Route =
  | { page: "list" }
  | { page: "chat"; id: string }
  | { page: "group"; id: string }
  | { page: "new" }
  | { page: "newGroup" }
  | { page: "account" };

/** Halaman disimpan di alamat, supaya tombol kembali di browser dan HP berfungsi. */
export const paths = {
  list: "#/",
  chat: (id: string) => `#/chat/${id}`,
  group: (id: string) => `#/grup/${id}`,
  new: "#/baru",
  newGroup: "#/grup-baru",
  account: "#/akun",
};

/** Halaman yang ditinggalkan tidak bisa dibuka lagi lewat tombol kembali. */
export const replaceWith = (path: string) => window.location.replace(path);

function parse(hash: string): Route {
  const [, page, id] = hash.match(/^#\/(chat|grup)\/([\w-]+)$/) ?? [];
  if (id) return { page: page === "grup" ? "group" : "chat", id };
  if (hash === paths.new) return { page: "new" };
  if (hash === paths.newGroup) return { page: "newGroup" };
  if (hash === paths.account) return { page: "account" };
  return { page: "list" };
}

function subscribe(callback: () => void) {
  window.addEventListener("hashchange", callback);
  return () => window.removeEventListener("hashchange", callback);
}

export const useRoute = (): Route =>
  parse(useSyncExternalStore(subscribe, () => window.location.hash));
