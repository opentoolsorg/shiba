import { useCallback, useEffect, useState } from "react";
import { Platform } from "react-native";
import { devicePlatformFromOs } from "./credentials";
import { MobileDeviceSession, redeemPairingCode } from "./session";
import { secureDeviceCredentialStore, type DeviceCredentialStore } from "./store";

export type DeviceSessionState =
  | { status: "loading"; session: null }
  | { status: "unpaired"; session: null }
  | { status: "paired"; session: MobileDeviceSession };

export function useDeviceSession(store: DeviceCredentialStore = secureDeviceCredentialStore) {
  const [state, setState] = useState<DeviceSessionState>({ status: "loading", session: null });
  const [error, setError] = useState<string | null>(null);
  const sessionRevoked = useCallback(() => {
    setError("This device is no longer authorized. Pair it again.");
    setState({ status: "unpaired", session: null });
  }, []);

  useEffect(() => {
    let cancelled = false;
    void store.read().then(
      (credentials) => {
        if (cancelled) return;
        if (!credentials) {
          setState({ status: "unpaired", session: null });
          return;
        }
        const session = new MobileDeviceSession({ credentials, store, onRevoked: sessionRevoked });
        setState({ status: "paired", session });
      },
      () => {
        if (!cancelled) {
          setError("The device credential store could not be read.");
          setState({ status: "unpaired", session: null });
        }
      },
    );
    return () => {
      cancelled = true;
    };
  }, [store, sessionRevoked]);

  const pair = useCallback(
    async (input: { baseUrl: string; pairingInput: string; deviceName: string }) => {
      setError(null);
      const credentials = await redeemPairingCode({
        ...input,
        platform: devicePlatformFromOs(Platform.OS),
      });
      await store.write(credentials);
      const session = new MobileDeviceSession({ credentials, store, onRevoked: sessionRevoked });
      setState({ status: "paired", session });
    },
    [store, sessionRevoked],
  );

  const revokeAndSignOut = useCallback(async () => {
    if (state.status !== "paired") return;
    setError(null);
    try {
      await state.session.revokeAndForget();
      setError(null);
      setState({ status: "unpaired", session: null });
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "The device could not be revoked.");
    }
  }, [state]);

  return { state, error, pair, revokeAndSignOut };
}
