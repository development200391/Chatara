import { desktop } from "./desktop.ts";

/** Di aplikasi desktop, halamannya dibuka di browser. */
const urlOf = (path: string) => `${desktop?.serverUrl ?? ""}${path}`;

export function LegalLinks() {
  return (
    <>
      <a href={urlOf("/syarat")} target="_blank" rel="noreferrer">
        syarat layanan
      </a>{" "}
      dan{" "}
      <a href={urlOf("/privasi")} target="_blank" rel="noreferrer">
        kebijakan privasi
      </a>
    </>
  );
}
