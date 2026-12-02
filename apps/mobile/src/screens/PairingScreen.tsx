import { useEffect, useState } from "react";
import { Pressable, StyleSheet, Text, TextInput, View } from "react-native";
import type { MobileColors } from "../theme";

export function PairingScreen(input: {
  colors: MobileColors;
  initialCode: string | null;
  error: string | null;
  onPair: (value: { baseUrl: string; pairingInput: string; deviceName: string }) => Promise<void>;
}) {
  const [baseUrl, setBaseUrl] = useState("");
  const [code, setCode] = useState(input.initialCode ?? "");
  const [deviceName, setDeviceName] = useState("Shiba mobile");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (input.initialCode) setCode(input.initialCode);
  }, [input.initialCode]);

  const submit = async () => {
    setBusy(true);
    setError(null);
    try {
      await input.onPair({ baseUrl, pairingInput: code, deviceName });
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Pairing failed.");
    } finally {
      setBusy(false);
    }
  };

  const styles = createStyles(input.colors);
  return (
    <View style={styles.container}>
      <Text style={styles.title}>Pair this device</Text>
      <Text style={styles.body}>
        Paste the single-use code created from an authenticated Shiba dashboard session, or open its shiba://pair link on this device.
      </Text>
      <Text accessibilityRole="text" style={styles.label}>Deployment URL</Text>
      <TextInput
        accessibilityLabel="Deployment URL"
        autoCapitalize="none"
        autoCorrect={false}
        keyboardType="url"
        onChangeText={setBaseUrl}
        placeholder="https://shiba.example.com"
        placeholderTextColor={input.colors.mutedLight}
        style={styles.input}
        value={baseUrl}
      />
      <Text style={styles.label}>Pairing code</Text>
      <TextInput
        accessibilityLabel="Pairing code"
        autoCapitalize="characters"
        autoCorrect={false}
        onChangeText={setCode}
        placeholder="ABCD2345"
        placeholderTextColor={input.colors.mutedLight}
        style={styles.input}
        value={code}
      />
      <Text style={styles.label}>Device name</Text>
      <TextInput
        accessibilityLabel="Device name"
        autoCorrect={false}
        onChangeText={setDeviceName}
        placeholder="Owner iPhone"
        placeholderTextColor={input.colors.mutedLight}
        style={styles.input}
        value={deviceName}
      />
      {error || input.error ? <Text style={styles.error}>{error ?? input.error}</Text> : null}
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="Pair device"
        disabled={busy || !baseUrl.trim() || !code.trim() || !deviceName.trim()}
        onPress={() => void submit()}
        style={({ pressed }) => [styles.button, (busy || !baseUrl.trim() || !code.trim() || !deviceName.trim()) && styles.disabled, pressed && styles.pressed]}
      >
        <Text style={styles.buttonText}>{busy ? "Pairing…" : "Pair device"}</Text>
      </Pressable>
      <Text style={styles.note}>
        Pairing creates only a revocable device credential. It does not approve work, grant repository access, or enable native push.
      </Text>
    </View>
  );
}

const createStyles = (colors: MobileColors) =>
  StyleSheet.create({
    container: { gap: 12 },
    title: { color: colors.foreground, fontSize: 24, fontWeight: "600" },
    body: { color: colors.muted, fontSize: 14, lineHeight: 21 },
    label: { color: colors.foreground, fontSize: 12, fontWeight: "600", marginTop: 4 },
    input: {
      backgroundColor: colors.inputBackground,
      borderColor: colors.inputBorder,
      borderRadius: 8,
      borderWidth: 1,
      color: colors.foreground,
      fontSize: 15,
      minHeight: 44,
      paddingHorizontal: 12,
    },
    button: {
      alignItems: "center",
      backgroundColor: colors.buttonPrimaryBg,
      borderRadius: 8,
      justifyContent: "center",
      minHeight: 44,
      marginTop: 4,
    },
    buttonText: { color: colors.buttonPrimaryText, fontSize: 14, fontWeight: "600" },
    disabled: { opacity: 0.48 },
    pressed: { opacity: 0.82 },
    error: { color: colors.dangerFg, fontSize: 13, lineHeight: 19 },
    note: { color: colors.muted, fontSize: 12, lineHeight: 18, marginTop: 8 },
  });
