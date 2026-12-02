import * as SecureStore from "expo-secure-store";
import { parseStoredCredentials, type StoredDeviceCredentials } from "./credentials";

const STORE_KEY = "shiba.mobile.deviceCredentials.v1";

export interface DeviceCredentialStore {
  read(): Promise<StoredDeviceCredentials | null>;
  write(credentials: StoredDeviceCredentials): Promise<void>;
  clear(): Promise<void>;
}

/** Native keychain/keystore persistence. Tokens are serialized as one value so a partial rotation cannot mix families. */
export const secureDeviceCredentialStore: DeviceCredentialStore = {
  async read() {
    const value = await SecureStore.getItemAsync(STORE_KEY);
    if (!value) return null;
    const parsed = parseStoredCredentials(value);
    if (!parsed) await SecureStore.deleteItemAsync(STORE_KEY);
    return parsed;
  },
  async write(credentials) {
    await SecureStore.setItemAsync(STORE_KEY, JSON.stringify(credentials), {
      keychainAccessible: SecureStore.AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY,
    });
  },
  async clear() {
    await SecureStore.deleteItemAsync(STORE_KEY);
  },
};
