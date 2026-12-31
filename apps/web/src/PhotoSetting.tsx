import type { ChatClient } from "@chatara/client-core";
import { useSubmit } from "@chatara/client-core/react";
import { type ChangeEvent, useRef } from "react";
import { Avatar } from "./Avatar.tsx";
import { prepareAvatar } from "./prepare.ts";
import { useFileSource } from "./useFile.ts";

interface PhotoSettingProps {
  name: string;
  photo: string | null;
  client: ChatClient;
  /** Menyimpannya di server. `null` berarti fotonya dihapus. */
  onChange: (photo: string | null) => Promise<void>;
}

/** Foto profil atau foto grup, dengan tombol untuk menggantinya. */
export function PhotoSetting({ name, photo, client, onChange }: PhotoSettingProps) {
  const input = useRef<HTMLInputElement>(null);
  const { photos } = useFileSource();
  const { busy, error, submit } = useSubmit();

  function handlePick({ target }: ChangeEvent<HTMLInputElement>) {
    const [picked] = target.files ?? [];
    // Supaya foto yang sama bisa dipilih lagi setelah gagal.
    target.value = "";
    if (!picked) return;
    submit(async () => {
      const { id, blob } = await prepareAvatar(picked);
      await photos.save(id, blob);
      await client.uploadPhoto({ id, size: blob.size }, onChange);
    });
  }

  return (
    <>
      <div className="photo-setting">
        <Avatar name={name} photo={photo} isLarge />
        <button
          type="button"
          className="link"
          onClick={() => input.current?.click()}
          disabled={busy}
        >
          {busy ? "Menyimpan" : photo ? "Ganti foto" : "Tambah foto"}
        </button>
        {photo && (
          <button
            type="button"
            className="link"
            onClick={() => submit(() => onChange(null))}
            disabled={busy}
          >
            Hapus foto
          </button>
        )}
        <input ref={input} type="file" accept="image/*" hidden onChange={handlePick} />
      </div>
      {error && (
        <p className="hint is-error" role="alert">
          {error}
        </p>
      )}
    </>
  );
}
