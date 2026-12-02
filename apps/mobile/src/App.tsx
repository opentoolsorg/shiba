import { ShibaAppCoreProvider } from "@shiba/app-core";
import { StatusBar } from "expo-status-bar";
import { useEffect, useState } from "react";
import { Linking, SafeAreaView, StyleSheet, Text, useColorScheme, View } from "react-native";
import { pairingCodeFromDeepLink } from "./device/credentials";
import { useDeviceSession } from "./device/use-device-session";
import { ApprovalsScreen } from "./screens/ApprovalsScreen";
import { PairingScreen } from "./screens/PairingScreen";
import { darkColors, lightColors } from "./theme";

function pairingCodeFromUrl(url: string | null): string | null {
  return url ? pairingCodeFromDeepLink(url) : null;
}

export function App() {
  const scheme = useColorScheme();
  const colors = scheme === "dark" ? darkColors : lightColors;
  const session = useDeviceSession();
  const [pairingCode, setPairingCode] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    void Linking.getInitialURL().then((url) => {
      const code = pairingCodeFromUrl(url ?? null);
      if (active && code) setPairingCode(code);
    });
    const subscription = Linking.addEventListener("url", ({ url }) => {
      const code = pairingCodeFromUrl(url ?? null);
      if (code) setPairingCode(code);
    });
    return () => {
      active = false;
      subscription.remove();
    };
  }, []);

  const styles = createStyles(colors);
  return (
    <SafeAreaView style={styles.safe}>
      <StatusBar style={scheme === "dark" ? "light" : "dark"} />
      <View style={styles.shell}>
        {session.state.status === "loading" ? <Text style={styles.text}>Loading device credentials…</Text> : null}
        {session.state.status === "unpaired" ? (
          <PairingScreen colors={colors} initialCode={pairingCode} error={session.error} onPair={session.pair} />
        ) : null}
        {session.state.status === "paired" ? (
          <ShibaAppCoreProvider client={session.state.session.client}>
            <ApprovalsScreen
              colors={colors}
              deviceName={session.state.session.credentials.device.name}
              baseUrl={session.state.session.credentials.baseUrl}
              error={session.error}
              onSignOut={session.revokeAndSignOut}
            />
          </ShibaAppCoreProvider>
        ) : null}
      </View>
    </SafeAreaView>
  );
}

const createStyles = (colors: typeof lightColors) =>
  StyleSheet.create({
    safe: { backgroundColor: colors.background, flex: 1 },
    shell: { flex: 1, padding: 20 },
    text: { color: colors.muted, fontSize: 14 },
  });
