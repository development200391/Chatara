import { useInfo } from "@chatara/client-core/react";
import { isNewer } from "@chatara/shared";
import Constants from "expo-constants";
import { useEffect, useState } from "react";
import { Linking } from "react-native";
import { api } from "./api.ts";
import { readAnnouncement } from "./storage.ts";
import { Banner } from "./ui/Banner.tsx";
import { Button } from "./ui/Button.tsx";
import { useActive } from "./useActive.ts";

const version = Constants.expoConfig?.version;

/** Pengumuman dari pengelola server, dan ajakan mengunduh versi baru. */
export function InfoBanners() {
  const info = useInfo(api, useActive());
  return (
    <>
      {info?.announcement && <Announcement text={info.announcement} />}
      {version && info?.release?.downloads.android && isNewer(info.release.version, version) && (
        <Update url={info.release.downloads.android} />
      )}
    </>
  );
}

function Announcement({ text }: { text: string }) {
  /** `undefined` selama belum tahu mana yang terakhir dibaca. */
  const [read, setRead] = useState<string | null>();

  useEffect(() => {
    readAnnouncement.get().then(setRead, () => setRead(null));
  }, []);

  if (read === undefined || read === text) return null;

  function close() {
    setRead(text);
    readAnnouncement.set(text).catch(() => {});
  }

  return (
    <Banner text={text}>
      <Button kind="link" title="Mengerti" onPress={close} />
    </Banner>
  );
}

/** Tidak ada toko aplikasi yang memperbaruinya otomatis. */
function Update({ url }: { url: string }) {
  const [isClosed, setIsClosed] = useState(false);
  if (isClosed) return null;

  return (
    <Banner text="Versi baru Chatara sudah ada. Setelah diunduh, buka berkasnya untuk memasang.">
      <Button kind="link" title="Unduh" onPress={() => Linking.openURL(url).catch(() => {})} />
      <Button kind="link" title="Nanti" onPress={() => setIsClosed(true)} />
    </Banner>
  );
}
