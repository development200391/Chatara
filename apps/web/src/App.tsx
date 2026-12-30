import type { Health, ServiceStatus } from "@chatara/shared";
import logoDark from "../../../assets/logo/chatara-logo-dark.svg";
import logoLight from "../../../assets/logo/chatara-logo-light.svg";
import { useHealth } from "./useHealth.ts";

type Status = ServiceStatus | "checking" | "unknown";

const answers: Record<Status, string> = {
  ok: "Terhubung",
  down: "Tidak terhubung",
  checking: "Sebentar, dicek dulu",
  unknown: "Belum tahu, servernya belum menjawab",
};

function Row({ question, status, help }: { question: string; status: Status; help: string }) {
  return (
    <div className="row">
      <dt className="bubble bubble-ask">{question}</dt>
      <dd className={`bubble bubble-answer is-${status}`}>
        {answers[status]}
        {status === "down" && <span className="help">{help}</span>}
      </dd>
    </div>
  );
}

function title(health: Health | null | undefined) {
  if (health === undefined) return "Mengecek sambungan";
  return health?.status === "ok" ? "Semua sudah terhubung" : "Ada yang belum terhubung";
}

export function App() {
  const health = useHealth();
  const waiting = health === undefined ? "checking" : "unknown";
  const server = health ? "ok" : health === null ? "down" : "checking";

  return (
    <main>
      <picture>
        <source media="(prefers-color-scheme: dark)" srcSet={logoDark} />
        <img className="logo" src={logoLight} alt="Chatara" width="1519" height="348" />
      </picture>

      <h1>{title(health)}</h1>

      <dl aria-live="polite">
        <Row
          question="Server?"
          status={server}
          help="Jalankan pnpm dev, lalu lihat pesan di terminal."
        />
        <Row
          question="PostgreSQL?"
          status={health?.services.database ?? waiting}
          help="Nyalakan Docker Desktop, lalu jalankan pnpm db:up."
        />
        <Row
          question="Redis?"
          status={health?.services.redis ?? waiting}
          help="Nyalakan Docker Desktop, lalu jalankan pnpm db:up."
        />
      </dl>

      <p className="note">Halaman sementara. Layar login menggantikannya di Tahap 1.</p>
    </main>
  );
}
