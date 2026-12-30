import { getRandomValues } from "expo-crypto";

// `createId` di client-core memakai `crypto` bawaan browser, yang tidak ada di React Native.
globalThis.crypto ??= { getRandomValues } as Crypto;
