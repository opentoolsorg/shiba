import { useApprovals } from "@shiba/app-core";
import { useState } from "react";
import { Alert, Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { approvalSummary, type ApprovalSummary } from "../approvals/view-model";
import type { MobileColors } from "../theme";

function ApprovalCard(input: {
  approval: ApprovalSummary;
  busy: boolean;
  colors: MobileColors;
  onDecision: (approval: ApprovalSummary, approved: boolean) => void;
}) {
  const styles = createStyles(input.colors);
  const kindLabel = input.approval.kind.replaceAll("_", " ");
  return (
    <View style={styles.card}>
      <View style={styles.cardHeader}>
        <Text style={styles.kind}>{kindLabel}</Text>
        {input.approval.createdAt ? <Text style={styles.date}>{new Date(input.approval.createdAt).toLocaleString()}</Text> : null}
      </View>
      <Text style={styles.task}>{input.approval.title}</Text>
      {input.approval.target ? <Text style={styles.meta}>{input.approval.target}</Text> : null}
      {input.approval.lane ? <Text style={styles.meta}>{input.approval.lane}</Text> : null}
      {input.approval.facts.map((fact) => <Text key={fact} style={styles.meta}>{fact}</Text>)}
      <Text style={styles.frozenLabel}>Frozen input reviewed by this decision</Text>
      <ScrollView nestedScrollEnabled style={styles.frozenBox}><Text selectable style={styles.frozenText}>{input.approval.frozenJson}</Text></ScrollView>
      {!input.approval.canDecide ? <Text style={styles.warning}>{input.approval.decisionBlockReason}</Text> : null}
      <View style={styles.actions}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`Reject ${input.approval.title}`}
          disabled={input.busy || !input.approval.canDecide}
          onPress={() => input.onDecision(input.approval, false)}
          style={({ pressed }) => [styles.rejectButton, (input.busy || !input.approval.canDecide) && styles.disabled, pressed && styles.pressed]}
        >
          <Text style={styles.rejectText}>Reject</Text>
        </Pressable>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`Approve ${input.approval.title}`}
          disabled={input.busy || !input.approval.canDecide}
          onPress={() => input.onDecision(input.approval, true)}
          style={({ pressed }) => [styles.approveButton, (input.busy || !input.approval.canDecide) && styles.disabled, pressed && styles.pressed]}
        >
          <Text style={styles.approveText}>Approve</Text>
        </Pressable>
      </View>
    </View>
  );
}

export function ApprovalsScreen(input: {
  colors: MobileColors;
  deviceName: string;
  baseUrl: string;
  error: string | null;
  onSignOut: () => Promise<void>;
}) {
  const approvals = useApprovals();
  const [busyId, setBusyId] = useState<string | null>(null);
  const [decisionError, setDecisionError] = useState<string | null>(null);
  const styles = createStyles(input.colors);
  const pending = (approvals.state.data?.approvals ?? []).map(approvalSummary);

  const decide = async (approval: ApprovalSummary, approved: boolean) => {
    if (!approval.threadKey) return;
    setBusyId(approval.approvalId);
    setDecisionError(null);
    try {
      await approvals.decide(approval.approvalId, {
        threadKey: approval.threadKey,
        approved,
        ...(approval.expectedInputHash ? { expectedInputHash: approval.expectedInputHash } : {}),
      });
      approvals.refresh();
    } catch (cause) {
      setDecisionError(cause instanceof Error ? cause.message : "The approval decision failed.");
    } finally {
      setBusyId(null);
    }
  };

  const confirmSignOut = () => {
    Alert.alert("Revoke this device?", "The server-side device credential and its refresh tokens will be revoked.", [
      { text: "Cancel", style: "cancel" },
      { text: "Revoke", style: "destructive", onPress: () => void input.onSignOut() },
    ]);
  };

  return (
    <View style={styles.container}>
      <View style={styles.header}>
        <View style={styles.headerText}>
          <Text style={styles.title}>Approvals</Text>
          <Text style={styles.meta}>{input.deviceName} · {input.baseUrl}</Text>
        </View>
        <Pressable accessibilityRole="button" accessibilityLabel="Revoke this device" onPress={confirmSignOut} style={styles.signOut}>
          <Text style={styles.signOutText}>Revoke</Text>
        </Pressable>
      </View>
      {input.error ? <Text style={styles.error}>{input.error}</Text> : null}
      {decisionError ? <Text style={styles.error}>{decisionError}</Text> : null}
      {approvals.state.status === "loading" ? <Text style={styles.meta}>Loading approvals…</Text> : null}
      {approvals.state.status === "error" ? <Text style={styles.error}>{approvals.state.error.message}</Text> : null}
      {approvals.state.status === "ready" && pending.length === 0 ? (
        <View style={styles.card}><Text style={styles.task}>No pending approvals</Text><Text style={styles.meta}>New approval requests will appear here after refresh.</Text></View>
      ) : null}
      <ScrollView contentContainerStyle={styles.list}>
        {pending.map((approval) => (
          <ApprovalCard key={approval.approvalId} approval={approval} busy={busyId === approval.approvalId} colors={input.colors} onDecision={(item, approved) => void decide(item, approved)} />
        ))}
      </ScrollView>
      <Pressable accessibilityRole="button" accessibilityLabel="Refresh approvals" onPress={approvals.refresh} style={styles.refresh}>
        <Text style={styles.refreshText}>Refresh</Text>
      </Pressable>
      <Text style={styles.note}>Native push is not wired in this scaffold: APNs/FCM/Expo remain reserved server channel ids, while Web Push belongs to the dashboard service worker.</Text>
    </View>
  );
}

const createStyles = (colors: MobileColors) =>
  StyleSheet.create({
    container: { flex: 1, gap: 12 },
    header: { alignItems: "center", flexDirection: "row", justifyContent: "space-between" },
    headerText: { flex: 1, gap: 2, paddingRight: 12 },
    title: { color: colors.foreground, fontSize: 24, fontWeight: "600" },
    list: { gap: 12, paddingBottom: 12 },
    card: { backgroundColor: colors.surfaceElevated, borderRadius: 12, gap: 8, padding: 16 },
    cardHeader: { flexDirection: "row", justifyContent: "space-between", gap: 12 },
    kind: { color: colors.accent, fontSize: 12, fontWeight: "700", textTransform: "uppercase" },
    date: { color: colors.muted, fontSize: 11 },
    task: { color: colors.foreground, fontSize: 15, fontWeight: "600", lineHeight: 21 },
    meta: { color: colors.muted, fontSize: 12, lineHeight: 18 },
    frozenLabel: { color: colors.foreground, fontSize: 11, fontWeight: "700" },
    frozenBox: { backgroundColor: colors.surfaceMuted, borderColor: colors.border, borderRadius: 8, borderWidth: 1, maxHeight: 220, padding: 10 },
    frozenText: { color: colors.muted, fontFamily: "monospace", fontSize: 10, lineHeight: 14 },
    warning: { color: colors.dangerFg, fontSize: 12, lineHeight: 18 },
    actions: { flexDirection: "row", gap: 10, marginTop: 4 },
    approveButton: { alignItems: "center", backgroundColor: colors.buttonPrimaryBg, borderRadius: 8, flex: 1, justifyContent: "center", minHeight: 44 },
    approveText: { color: colors.buttonPrimaryText, fontWeight: "700" },
    rejectButton: { alignItems: "center", backgroundColor: colors.surfaceMuted, borderRadius: 8, flex: 1, justifyContent: "center", minHeight: 44 },
    rejectText: { color: colors.dangerFg, fontWeight: "700" },
    disabled: { opacity: 0.48 },
    pressed: { opacity: 0.82 },
    error: { color: colors.dangerFg, fontSize: 13, lineHeight: 19 },
    signOut: { alignItems: "center", borderColor: colors.border, borderRadius: 8, borderWidth: 1, justifyContent: "center", minHeight: 44, minWidth: 76 },
    signOutText: { color: colors.dangerFg, fontSize: 12, fontWeight: "700" },
    refresh: { alignItems: "center", backgroundColor: colors.surfaceMuted, borderRadius: 8, justifyContent: "center", minHeight: 44 },
    refreshText: { color: colors.foreground, fontWeight: "700" },
    note: { color: colors.muted, fontSize: 11, lineHeight: 16 },
  });
