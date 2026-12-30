import type { ReactNode } from "react";
import logoDark from "../../../assets/logo/chatara-logo-dark.svg";
import logoLight from "../../../assets/logo/chatara-logo-light.svg";

export function Logo() {
  return (
    <picture>
      <source media="(prefers-color-scheme: dark)" srcSet={logoDark} />
      <img className="logo" src={logoLight} alt="Chatara" width="1519" height="348" />
    </picture>
  );
}

/** Kerangka halaman sebelum masuk ke chat. */
export function Page({ children }: { children: ReactNode }) {
  return (
    <main className="page">
      <Logo />
      {children}
    </main>
  );
}
