import { memoryStore } from "./memoryStore.ts";
import { testStore, USER } from "./storeContract.ts";

testStore(() => memoryStore(USER));
