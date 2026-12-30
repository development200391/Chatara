import { initialOf } from "@chatara/client-core";
import { AVATAR_MAX } from "@chatara/shared";
import { useRef } from "react";
import { useDownloadOnView, useFile } from "./useFile.ts";

interface AvatarProps {
  name: string;
  /** ID filenya, atau `null` kalau tidak punya foto. */
  photo: string | null;
  isLarge?: boolean;
}

/** Hiasan saja, jadi tidak dibacakan. Namanya selalu tertulis di sebelahnya. */
export function Avatar({ name, photo, isLarge = false }: AvatarProps) {
  return (
    <span className={isLarge ? "avatar is-large" : "avatar"} aria-hidden="true">
      {initialOf(name)}
      {photo && <Photo key={photo} id={photo} />}
    </span>
  );
}

/** Menutupi hurufnya begitu fotonya ada di browser ini. */
function Photo({ id }: { id: string }) {
  const box = useRef<HTMLSpanElement>(null);
  // Ukuran persisnya tidak diketahui. Jenisnya ditentukan di sini, supaya hanya bisa tampil
  // sebagai gambar.
  const file = useFile({ id, size: AVATAR_MAX, mime: "image/jpeg" });
  useDownloadOnView(box, file);
  return <span ref={box}>{file.url && <img src={file.url} alt="" />}</span>;
}
