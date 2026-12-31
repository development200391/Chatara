import type { RunCrypto } from "@chatara/crypto";
import { requireNativeModule } from "expo";

const native = requireNativeModule<{ run: RunCrypto }>("ChataraCrypto");

export const runCrypto: RunCrypto = (request) => native.run(request);
