import { type Info, installerSchema, type Release, releaseSchema } from "@chatara/shared";
import type { FastifyInstance } from "fastify";
import { z } from "zod";

const CHECK_EVERY_MS = 60 * 60 * 1000;
const TIMEOUT_MS = 10_000;

export interface InfoOptions {
  /** Tempat rilisnya di GitHub, contohnya `pemilik/repo`. Tanpa ini, rilisnya tidak dicari. */
  repository?: string | undefined;
  announcement?: string | undefined;
}

const githubReleaseSchema = z.object({
  tag_name: z.string(),
  assets: z.array(z.object({ name: z.string(), browser_download_url: z.string() })),
});

const FILE_NAME = new RegExp(
  `^Chatara-[\\d.]+-(${installerSchema.options.join("|")})\\.(apk|exe|dmg|AppImage)$`,
);

/** Rilis terbaru yang sudah diterbitkan di GitHub. Draf tidak ikut. */
async function fetchRelease(repository: string): Promise<Release | null> {
  const response = await fetch(`https://api.github.com/repos/${repository}/releases/latest`, {
    headers: { accept: "application/vnd.github+json", "user-agent": "chatara-server" },
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (response.status === 404) return null;
  if (!response.ok) throw new Error(`GitHub menjawab ${response.status}`);

  const { tag_name, assets } = githubReleaseSchema.parse(await response.json());
  const downloads = assets.flatMap(({ name, browser_download_url }) => {
    const [, installer] = name.match(FILE_NAME) ?? [];
    return installer ? [[installer, browser_download_url]] : [];
  });
  return releaseSchema.parse({
    version: tag_name.replace(/^v/, ""),
    downloads: Object.fromEntries(downloads),
  });
}

/** Rilisnya dicari oleh server, supaya HP pengguna tidak perlu menghubungi GitHub. */
export async function infoRoutes(app: FastifyInstance, { repository, announcement }: InfoOptions) {
  let release: Release | null = null;
  let checkedAt = 0;
  let checking: Promise<void> | undefined;

  async function check(repository: string) {
    try {
      release = await fetchRelease(repository);
    } catch (error) {
      // Yang terakhir diketahui tetap dipakai sampai pengecekan berikutnya.
      app.log.warn(error, "Gagal mengecek rilis terbaru");
    }
  }

  app.get("/", async (): Promise<Info> => {
    if (repository && Date.now() - checkedAt > CHECK_EVERY_MS) {
      checkedAt = Date.now();
      checking = check(repository);
    }
    await checking;
    return { release, announcement: announcement ?? null };
  });
}
