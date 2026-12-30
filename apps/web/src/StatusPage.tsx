import type { Health, ServiceStatus } from "@chatara/shared";
import { useEffect } from "react";
import { useHealth } from "./useHealth.ts";

type Status = ServiceStatus | "unknown";

const answers: Record<Status, string> = {
  ok: "Terhubung",
  down: "Tidak terhubung",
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

const isReady = (health: Health | null | undefined) => health?.status === "ok";

/** Hanya saat pengembangan: menyebut bagian mana yang belum menyala, dan cara menyalakannya. */
export function StatusPage({ onReady }: { onReady: () => void }) {
  const health = useHealth();
  const ready = isReady(health);

  useEffect(() => {
    if (ready) onReady();
  }, [ready, onReady]);

  if (health === undefined || ready) return null;

  return (
    <>
      <h1>Ada yang belum terhubung</h1>
      <dl aria-live="polite">
        <Row
          question="Server?"
          status={health ? "ok" : "down"}
          help="Jalankan pnpm dev, lalu lihat pesan di terminal."
        />
        <Row
          question="PostgreSQL?"
          status={health?.services.database ?? "unknown"}
          help="Nyalakan Docker Desktop, lalu jalankan pnpm db:up."
        />
        <Row
          question="Redis?"
          status={health?.services.redis ?? "unknown"}
          help="Nyalakan Docker Desktop, lalu jalankan pnpm db:up."
        />
      </dl>
    </>
  );
}
