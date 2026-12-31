import { memoryStore } from "./memoryStore.ts";
import { testKeys, testStore, USER } from "./storeContract.ts";

testStore(() => memoryStore(USER));
testKeys(() => memoryStore().keys);
