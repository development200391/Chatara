import type { CallKind } from "@chatara/shared";
import { NativeModule, requireNativeModule } from "expo";

export interface CallInfo {
  id: string;
  conversationId: string;
  /** Nama lawan bicara. */
  title: string;
  kind: CallKind;
}

/** Panggilan yang notifikasinya ditekan. */
export interface OpenedCall extends CallInfo {
  /** Yang ditekan tombol untuk mengangkatnya. */
  isAnswered: boolean;
}

declare class CallsModule extends NativeModule<{ onOpen: () => void }> {
  /** Hanya bisa diambil sekali. */
  takeOpened(): OpenedCall | null;
  isLocked(): boolean;
  ring(call: CallInfo, isVisible: boolean): Promise<void>;
  stopRinging(id: string): Promise<void>;
  /** Nada tunggu untuk penelepon. */
  setWaiting(isWaiting: boolean): Promise<void>;
  /** Suaranya diatur untuk menelepon, dan panggilannya tetap jalan di latar belakang. */
  start(call: CallInfo): Promise<void>;
  setSpeaker(isOn: boolean): Promise<void>;
  stop(): Promise<void>;
  /** Meminta kunci HP-nya dibuka. Hasilnya `false` kalau dibatalkan. */
  unlock(): Promise<boolean>;
  reveal(): Promise<void>;
  leave(): Promise<void>;
}

/** Bagian Android dari panggilan, di `modules/calls`. */
export const phone = requireNativeModule<CallsModule>("ChataraCalls");
