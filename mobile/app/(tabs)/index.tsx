import React, { useCallback, useEffect, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  Linking,
  Modal,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { useRouter } from "expo-router";
import { useAuth } from "../../src/context/AuthContext";
import { apiRequest, getExplorerBaseUrl } from "../../src/services/api";
import { COLORS, RADIUS } from "../../src/constants/theme";
import type { CampusEvent, WalletSummary, WalletTx } from "../../src/types";

function shortHex(hex?: string | null): string {
  if (!hex) return "--";
  if (hex.length <= 14) return hex;
  return `${hex.slice(0, 8)}...${hex.slice(-6)}`;
}

export default function WalletTabScreen() {
  const { user, logout } = useAuth();
  const router = useRouter();

  const [summary, setSummary] = useState<WalletSummary | null>(null);
  const [events, setEvents] = useState<CampusEvent[]>([]);
  const [refreshing, setRefreshing] = useState(false);
  const [loading, setLoading] = useState(true);
  const [showEventsModal, setShowEventsModal] = useState(false);
  const [retryingEventId, setRetryingEventId] = useState<number | null>(null);

  const loadData = useCallback(async () => {
    try {
      const promises: Promise<unknown>[] = [
        apiRequest<{ events: CampusEvent[] }>("/events")
          .then((r) => setEvents(r.events || []))
          .catch(() => {}),
      ];
      if (user?.role === "STUDENT") {
        promises.push(
          apiRequest<WalletSummary>("/wallet/summary")
            .then((w) => setSummary(w))
            .catch(() => {})
        );
      }
      await Promise.all(promises);
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [user?.role]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  function onRefresh() {
    setRefreshing(true);
    loadData();
  }

  async function handleRetryCheckin(eventId: number) {
    setRetryingEventId(eventId);
    try {
      await apiRequest(`/events/${eventId}/retry-checkin`, { method: "POST", body: {} });
      Alert.alert("Thành công", "Đã nhận thưởng điểm danh thành công lên Blockchain!");
      loadData();
    } catch (err: unknown) {
      Alert.alert("Thử lại chưa thành công", err instanceof Error ? err.message : "Lỗi thử lại");
    } finally {
      setRetryingEventId(null);
    }
  }

  function handleOpenTx(tx: WalletTx) {
    if (!tx.txHash) return;
    const explorerUrl = `${getExplorerBaseUrl()}/tx/${tx.txHash}`;
    Alert.alert(
      "Chi tiết giao dịch Blockchain",
      `Mô tả: ${tx.description}\nTxHash:\n${tx.txHash}`,
      [
        { text: "Đóng", style: "cancel" },
        {
          text: "Mở IBN Explorer",
          onPress: () => Linking.openURL(explorerUrl).catch(() => {}),
        },
      ]
    );
  }

  function handleLogout() {
    Alert.alert("Đăng xuất", "Bạn có chắc muốn đăng xuất khỏi ứng dụng?", [
      { text: "Hủy", style: "cancel" },
      { text: "Đăng xuất", style: "destructive", onPress: () => logout() },
    ]);
  }

  const displayName = summary?.name || user?.name || user?.username || "Người dùng";
  const displayWallet = summary?.wallet || user?.wallet || "--";
  const balance = summary?.balance ?? 0;

  return (
    <ScrollView
      style={styles.root}
      contentContainerStyle={styles.content}
      refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} colors={[COLORS.navy]} />}
    >
      {/* WALLET HERO CARD */}
      <View style={styles.walletCard}>
        <View style={styles.walletHeaderRow}>
          <View>
            <Text style={styles.walletName}>{displayName}</Text>
            <Text style={styles.walletSub}>
              {user?.studentId ? `MSSV: ${user.studentId} • ` : ""}
              {user?.role}
            </Text>
          </View>
          <TouchableOpacity style={styles.logoutChip} onPress={handleLogout}>
            <Ionicons name="log-out-outline" size={16} color={COLORS.white} />
            <Text style={styles.logoutChipText}>Thoát</Text>
          </TouchableOpacity>
        </View>

        <Text style={styles.balanceLabel}>Số dư khả dụng</Text>
        <Text style={styles.balanceValue}>
          {loading ? "..." : `${balance.toLocaleString()} ICTU`}
        </Text>

        <TouchableOpacity
          style={styles.walletAddrBox}
          onPress={() => Alert.alert("Địa chỉ ví EVM", displayWallet)}
        >
          <Ionicons name="key-outline" size={14} color="#93C5FD" />
          <Text style={styles.walletAddrText}>Ví EVM: {shortHex(displayWallet)}</Text>
          <Ionicons name="copy-outline" size={14} color="#93C5FD" />
        </TouchableOpacity>
      </View>

      {/* QUICK ACTIONS */}
      <View style={styles.quickRow}>
        <TouchableOpacity
          style={[styles.quickBtn, { backgroundColor: COLORS.accent }]}
          onPress={() => router.push("/(tabs)/scanner")}
        >
          <Ionicons name="qr-code-outline" size={22} color={COLORS.white} />
          <Text style={styles.quickBtnText}>Quét QR nhanh</Text>
        </TouchableOpacity>

        <TouchableOpacity
          style={[styles.quickBtn, { backgroundColor: COLORS.navy }]}
          onPress={() => setShowEventsModal(true)}
        >
          <Ionicons name="calendar-outline" size={22} color={COLORS.white} />
          <Text style={styles.quickBtnText}>Sự kiện ({events.length})</Text>
        </TouchableOpacity>
      </View>

      {/* UNIFIED TRANSACTION HISTORY */}
      <View style={styles.sectionHeader}>
        <Text style={styles.sectionTitle}>Lịch sử giao dịch hợp nhất</Text>
        <Text style={styles.sectionCount}>{summary?.transactions?.length || 0} mục</Text>
      </View>

      {loading ? (
        <ActivityIndicator color={COLORS.navy} style={{ marginTop: 24 }} />
      ) : !summary || summary.transactions.length === 0 ? (
        <View style={styles.emptyCard}>
          <Ionicons name="receipt-outline" size={32} color={COLORS.textMuted} />
          <Text style={styles.emptyText}>Chưa có lịch sử giao dịch nào.</Text>
        </View>
      ) : (
        summary.transactions.map((tx, idx) => {
          const isOut = tx.direction === "OUT";
          return (
            <TouchableOpacity
              key={`${tx.type}-${tx.txHash || idx}-${idx}`}
              style={styles.txCard}
              onPress={() => handleOpenTx(tx)}
              activeOpacity={tx.txHash ? 0.7 : 1}
            >
              <View style={[styles.txIcon, { backgroundColor: isOut ? COLORS.dangerBg : COLORS.successBg }]}>
                <Ionicons
                  name={isOut ? "arrow-up-outline" : "arrow-down-outline"}
                  size={18}
                  color={isOut ? COLORS.danger : COLORS.success}
                />
              </View>
              <View style={styles.txBody}>
                <Text style={styles.txDesc} numberOfLines={2}>
                  {tx.description}
                </Text>
                <Text style={styles.txMeta}>
                  {tx.type} {tx.txHash ? `• ${shortHex(tx.txHash)}` : ""}
                </Text>
              </View>
              <Text style={[styles.txAmount, { color: isOut ? COLORS.danger : COLORS.success }]}>
                {isOut ? "-" : "+"}
                {tx.amount.toLocaleString()}
              </Text>
            </TouchableOpacity>
          );
        })
      )}

      {/* MODAL: ACTIVE EVENTS & RETRY CHECKIN */}
      <Modal visible={showEventsModal} animationType="slide" transparent>
        <View style={styles.modalBackdrop}>
          <View style={styles.modalSheet}>
            <View style={styles.modalHeader}>
              <Text style={styles.modalTitle}>Sự kiện đang mở điểm danh</Text>
              <TouchableOpacity onPress={() => setShowEventsModal(false)}>
                <Ionicons name="close" size={24} color={COLORS.text} />
              </TouchableOpacity>
            </View>
            <ScrollView style={{ maxHeight: 420 }}>
              {events.length === 0 ? (
                <Text style={styles.emptyText}>Hiện chưa có sự kiện nào đang mở.</Text>
              ) : (
                events.map((ev) => (
                  <View key={ev.id} style={styles.eventCard}>
                    <View style={{ flex: 1 }}>
                      <Text style={styles.eventTitle}>{ev.title}</Text>
                      <Text style={styles.eventOrg}>{ev.organizer}</Text>
                      <Text style={styles.eventReward}>Thưởng: +{ev.reward_amount} ICTU</Text>
                    </View>
                    <View style={{ gap: 6 }}>
                      <TouchableOpacity
                        style={styles.eventScanBtn}
                        onPress={() => {
                          setShowEventsModal(false);
                          router.push("/(tabs)/scanner");
                        }}
                      >
                        <Text style={styles.eventScanText}>Quét QR</Text>
                      </TouchableOpacity>
                      {user?.role === "STUDENT" && (
                        <TouchableOpacity
                          style={styles.eventRetryBtn}
                          disabled={retryingEventId === ev.id}
                          onPress={() => handleRetryCheckin(ev.id)}
                        >
                          <Text style={styles.eventRetryText}>
                            {retryingEventId === ev.id ? "..." : "Thử lại"}
                          </Text>
                        </TouchableOpacity>
                      )}
                    </View>
                  </View>
                ))
              )}
            </ScrollView>
          </View>
        </View>
      </Modal>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: COLORS.bg },
  content: { padding: 16, paddingBottom: 32 },
  walletCard: {
    backgroundColor: COLORS.navy,
    borderRadius: RADIUS.lg,
    padding: 18,
    marginBottom: 14,
  },
  walletHeaderRow: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "flex-start",
  },
  walletName: { color: COLORS.white, fontSize: 17, fontWeight: "700" },
  walletSub: { color: "#CBD5E1", fontSize: 12.5, marginTop: 2 },
  logoutChip: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    backgroundColor: "rgba(255,255,255,0.15)",
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: RADIUS.full,
  },
  logoutChipText: { color: COLORS.white, fontSize: 12, fontWeight: "600" },
  balanceLabel: { color: "#93C5FD", fontSize: 12.5, marginTop: 16 },
  balanceValue: { color: COLORS.white, fontSize: 30, fontWeight: "800", marginTop: 2 },
  walletAddrBox: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    marginTop: 12,
    backgroundColor: "rgba(255,255,255,0.1)",
    paddingHorizontal: 10,
    paddingVertical: 7,
    borderRadius: RADIUS.sm,
    alignSelf: "flex-start",
  },
  walletAddrText: { color: "#E2E8F0", fontSize: 12, fontFamily: "monospace" },
  quickRow: { flexDirection: "row", gap: 10, marginBottom: 20 },
  quickBtn: {
    flex: 1,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 8,
    paddingVertical: 13,
    borderRadius: RADIUS.md,
  },
  quickBtnText: { color: COLORS.white, fontSize: 14, fontWeight: "700" },
  sectionHeader: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    marginBottom: 10,
  },
  sectionTitle: { fontSize: 15.5, fontWeight: "700", color: COLORS.navy },
  sectionCount: { fontSize: 12.5, color: COLORS.textMuted },
  emptyCard: {
    backgroundColor: COLORS.card,
    borderRadius: RADIUS.md,
    padding: 28,
    alignItems: "center",
    borderWidth: 1,
    borderColor: COLORS.border,
  },
  emptyText: { color: COLORS.textMuted, marginTop: 8, fontSize: 13.5, textAlign: "center" },
  txCard: {
    flexDirection: "row",
    alignItems: "center",
    backgroundColor: COLORS.card,
    borderRadius: RADIUS.md,
    padding: 12,
    marginBottom: 8,
    borderWidth: 1,
    borderColor: COLORS.border,
    gap: 10,
  },
  txIcon: { width: 36, height: 36, borderRadius: 18, justifyContent: "center", alignItems: "center" },
  txBody: { flex: 1 },
  txDesc: { fontSize: 13.5, fontWeight: "600", color: COLORS.text },
  txMeta: { fontSize: 11.5, color: COLORS.textMuted, marginTop: 2 },
  txAmount: { fontSize: 14.5, fontWeight: "800" },
  modalBackdrop: {
    flex: 1,
    backgroundColor: "rgba(15,23,42,0.55)",
    justifyContent: "flex-end",
  },
  modalSheet: {
    backgroundColor: COLORS.white,
    borderTopLeftRadius: 20,
    borderTopRightRadius: 20,
    padding: 18,
  },
  modalHeader: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    marginBottom: 12,
  },
  modalTitle: { fontSize: 16.5, fontWeight: "700", color: COLORS.navy },
  eventCard: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    backgroundColor: COLORS.bg,
    borderRadius: RADIUS.md,
    padding: 12,
    marginBottom: 10,
    borderWidth: 1,
    borderColor: COLORS.border,
  },
  eventTitle: { fontSize: 14, fontWeight: "700", color: COLORS.text },
  eventOrg: { fontSize: 12, color: COLORS.textMuted, marginTop: 2 },
  eventReward: { fontSize: 12.5, fontWeight: "700", color: COLORS.success, marginTop: 4 },
  eventScanBtn: {
    backgroundColor: COLORS.accent,
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: RADIUS.sm,
    alignItems: "center",
  },
  eventScanText: { color: COLORS.white, fontSize: 12, fontWeight: "700" },
  eventRetryBtn: {
    backgroundColor: COLORS.warningBg,
    borderWidth: 1,
    borderColor: COLORS.warning,
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: RADIUS.sm,
    alignItems: "center",
  },
  eventRetryText: { color: COLORS.warning, fontSize: 11.5, fontWeight: "700" },
});
