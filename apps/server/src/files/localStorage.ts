import { createHmac, randomUUID, timingSafeEqual } from "node:crypto";
import { createReadStream, createWriteStream } from "node:fs";
import { mkdir, rename, rm, stat } from "node:fs/promises";
import { join } from "node:path";
import type { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { idSchema } from "@chatara/shared";
import { z } from "zod";
import { ApiError, idParamsSchema, parseInput } from "../errors.ts";
import { DOWNLOAD_URL_SECONDS, type FileStorage, UPLOAD_URL_SECONDS } from "./storage.ts";

export const LOCAL_FILES_PATH = "/v1/storage";

const ticketSchema = z.object({
  /** Hanya untuk mengunggah. */
  size: z.coerce.number().int().min(1).optional(),
  expires: z.coerce.number().int(),
  signature: z.string(),
});

const notFound = () => new ApiError(404, "not_found", "File tidak ditemukan.");

/** Menyimpan file di satu folder, untuk komputer sendiri atau satu server kecil. */
export function createLocalStorage(folder: string, secret: string): FileStorage {
  // ID-nya diperiksa lagi, karena dipakai sebagai nama berkas.
  const pathOf = (id: string) => join(folder, idSchema.parse(id));

  const sign = (method: "GET" | "PUT", id: string, expires: number, size?: number) =>
    createHmac("sha256", secret)
      .update(`file:${method}:${id}:${expires}:${size ?? ""}`)
      .digest("base64url");

  function urlFor(method: "GET" | "PUT", id: string, seconds: number, size?: number) {
    const expires = Math.floor(Date.now() / 1000) + seconds;
    const query = new URLSearchParams({
      expires: String(expires),
      ...(size !== undefined && { size: String(size) }),
      signature: sign(method, id, expires, size),
    });
    return `${LOCAL_FILES_PATH}/${id}?${query}`;
  }

  /** Memeriksa alamat yang dibuat `urlFor`. */
  function checkTicket(method: "GET" | "PUT", params: unknown, query: unknown) {
    const { id } = parseInput(idParamsSchema, params);
    const { size, expires, signature } = parseInput(ticketSchema, query);
    const expected = Buffer.from(sign(method, id, expires, size));
    const given = Buffer.from(signature);
    const valid = expected.length === given.length && timingSafeEqual(expected, given);
    if (!valid || expires < Date.now() / 1000) {
      throw new ApiError(403, "forbidden", "Alamat file ini sudah tidak berlaku.");
    }
    return { id, size };
  }

  async function sizeOf(id: string) {
    try {
      return (await stat(pathOf(id))).size;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return undefined;
      throw error;
    }
  }

  return {
    uploadUrl: async (id, size) => urlFor("PUT", id, UPLOAD_URL_SECONDS, size),
    downloadUrl: async (id) => urlFor("GET", id, DOWNLOAD_URL_SECONDS),
    sizeOf,
    remove: (id) => rm(pathOf(id), { force: true }),

    async routes(app) {
      await mkdir(folder, { recursive: true });
      // Isinya disimpan apa adanya, apa pun jenisnya.
      app.removeAllContentTypeParsers();
      app.addContentTypeParser("*", (_request, body, done) => done(null, body));

      app.put("/:id", async (request, reply) => {
        const { id, size } = checkTicket("PUT", request.params, request.query);
        // Node.js menolak isi yang tidak sesuai dengan content-length, jadi cukup dicek di sini.
        if (size === undefined || Number(request.headers["content-length"]) !== size) {
          throw new ApiError(400, "invalid_request", "Ukuran file tidak sesuai.");
        }
        // Baru diberi nama aslinya setelah utuh, supaya unggahan yang terputus tidak terpakai.
        const partial = `${pathOf(id)}.${randomUUID()}`;
        try {
          await pipeline(request.body as Readable, createWriteStream(partial));
          await rename(partial, pathOf(id));
        } catch (error) {
          await rm(partial, { force: true });
          throw error;
        }
        return reply.code(204).send();
      });

      app.get("/:id", async (request, reply) => {
        const { id } = checkTicket("GET", request.params, request.query);
        const size = await sizeOf(id);
        if (size === undefined) throw notFound();
        return (
          reply
            // Tidak pernah dibuka sebagai halaman, karena isinya kiriman orang lain.
            .headers({
              "content-type": "application/octet-stream",
              "content-disposition": "attachment",
              "x-content-type-options": "nosniff",
              "cache-control": "private, no-store",
              "content-length": size,
            })
            .send(createReadStream(pathOf(id)))
        );
      });
    },
  };
}
