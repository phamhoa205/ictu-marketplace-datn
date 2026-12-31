import React, { useCallback, useEffect, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  Modal,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from "react-native";
import { Ionicons } from "@expo/vector-icons";
import QRCode from "react-native-qrcode-svg";
import { apiRequest } from "../../src/services/api";
import { COLORS, RADIUS } from "../../src/constants/theme";
import type { UtilityItem, VoucherRedemption } from "../../src/types";

const CATEGORIES = [
  "Tất cả",
  "Gửi xe",
  "In ấn / Photo",
  "Căng-tin ICTU",
  "Phòng tự học / Lab",
  "Quà sự kiện",
];

const VOUCHER_FILTERS: Array<{ key: string; label: string }> = [
  { key: "", label: "Tất cả" },
  { key: "ISSUED", label: "Chưa dùng" },
  { key: "USED", label: "Đã dùng" },
  { key: "EXPIRED", label: "Hết hạn" },
];

export default function UtilitiesTabScreen() {
  const [subTab, setSubTab] = useState<"catalog" | "vouchers">("catalog");
  const [search, setSearch] = useState("");
  const [category, setCategory] = useState("Tất cả");
  const [voucherFilter, setVoucherFilter] = useState("");

  const [utilities, setUtilities] = useState<UtilityItem[]>([]);
  const [vouchers, setVouchers] = useState<VoucherRedemption[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);

  const [selectedUtility, setSelectedUtility] = useState<UtilityItem | null>(null);
  const [redeeming, setRedeeming] = useState(false);
  const [activeVoucherQr, setActiveVoucherQr] = useState<VoucherRedemption | null>(null);

  const loadUtilities = useCallback(async () => {
    const params = new URLSearchParams({ limit: "50" });
    if (search.trim()) params.set("q", search.trim());
    if (category !== "Tất cả") params.set("category", category);
    const res = await apiRequest<{ items: UtilityItem[] }>(`/utilities?${params.toString()}`);
    setUtilities(res.items || []);
  }, [search, category]);

  const loadVouchers = useCallback(async () => {
    const q = voucherFilter ? `?status=${voucherFilter}` : "";
    const res = await apiRequest<{ vouchers: VoucherRedemption[] }>(`/utilities/my-vouchers${q}`);
    setVouchers(res.vouchers || []);
  }, [voucherFilter]);

  const loadAll = useCallback(async () => {
    try {
      await Promise.all([loadUtilities().catch(() => {}), loadVouchers().catch(() => {})]);
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [loadUtilities, loadVouchers]);

  useEffect(() => {
    loadAll();
  }, [loadAll]);

  function confirmRedeem(item: UtilityItem) {
    Alert.alert(
      "Xác nhận đổi tiện ích",
      `Đổi "${item.title}" với giá ${item.token_price.toLocaleString()} ICTU Token?\nToken sẽ được đốt trực tiếp trên Blockchain IBN.`,
      [
        { text: "Hủy", style: "cancel" },
        { text: "Đổi ngay", onPress: () => executeRedeem(item) },
      ]
    );
  }

  async function executeRedeem(item: UtilityItem) {
    setRedeeming(true);
    try {
      const res = await apiRequest<{ redemption: VoucherRedemption }>(
        `/utilities/${item.id}/redeem`,
        { method: "POST", body: {} }
      );
      setSelectedUtility(null);
      await loadAll();
      setSubTab("vouchers");
      setActiveVoucherQr({
        ...res.redemption,
        utility_title: item.title,
      });
    } catch (err: unknown) {
      Alert.alert("Đổi tiện ích thất bại", err instanceof Error ? err.message : "Lỗi đổi tiện ích");
    } finally {
      setRedeeming(false);
    }
  }

  return (
    <View style={styles.root}>
      {/* SUB-TAB HEADER */}
      <View style={styles.segmentWrap}>
        <TouchableOpacity
          style={[styles.segmentBtn, subTab === "catalog" && styles.segmentActive]}
          onPress={() => setSubTab("catalog")}
        >
          <Text style={[styles.segmentText, subTab === "catalog" && styles.segmentTextActive]}>
            Sàn tiện ích
          </Text>
        </TouchableOpacity>
        <TouchableOpacity
          style={[styles.segmentBtn, subTab === "vouchers" && styles.segmentActive]}
          onPress={() => setSubTab("vouchers")}
        >
          <Text style={[styles.segmentText, subTab === "vouchers" && styles.segmentTextActive]}>
            Voucher của tôi ({vouchers.length})
          </Text>
        </TouchableOpacity>
      </View>

      {subTab === "catalog" ? (
        <ScrollView
          contentContainerStyle={styles.scroll}
          refreshControl={
            <RefreshControl
              refreshing={refreshing}
              onRefresh={() => {
                setRefreshing(true);
                loadAll();
              }}
            />
          }
        >
          <View style={styles.searchBox}>
            <Ionicons name="search-outline" size={18} color={COLORS.textMuted} />
            <TextInput
              style={styles.searchInput}
              placeholder="Tìm vé gửi xe, in ấn, căng-tin..."
              placeholderTextColor={COLORS.textMuted}
              value={search}
              onChangeText={setSearch}
            />
          </View>

          <ScrollView horizontal showsHorizontalScrollIndicator={false} style={styles.chipRow}>
            {CATEGORIES.map((cat) => (
              <TouchableOpacity
                key={cat}
                style={[styles.chip, category === cat && styles.chipActive]}
                onPress={() => setCategory(cat)}
              >
                <Text style={[styles.chipText, category === cat && styles.chipTextActive]}>{cat}</Text>
              </TouchableOpacity>
            ))}
          </ScrollView>

          {loading ? (
            <ActivityIndicator color={COLORS.navy} style={{ marginTop: 28 }} />
          ) : utilities.length === 0 ? (
            <Text style={styles.emptyText}>Không tìm thấy tiện ích phù hợp.</Text>
          ) : (
            utilities.map((u) => (
              <TouchableOpacity
                key={u.id}
                style={styles.card}
                onPress={() => setSelectedUtility(u)}
                activeOpacity={0.8}
              >
                <View style={styles.cardTop}>
                  <Text style={styles.catTag}>{u.category}</Text>
                  <Text style={styles.stockText}>Còn {u.stock}</Text>
                </View>
                <Text style={styles.cardTitle}>{u.title}</Text>
                {!!u.description && (
                  <Text style={styles.cardDesc} numberOfLines={2}>
                    {u.description}
                  </Text>
                )}
                <View style={styles.cardBottom}>
                  <Text style={styles.priceText}>{u.token_price.toLocaleString()} ICTU</Text>
                  <View style={[styles.actionPill, u.stock <= 0 && { backgroundColor: COLORS.textMuted }]}>
                    <Text style={styles.actionPillText}>
                      {u.stock > 0 ? "Xem & Đổi" : "Hết suất"}
                    </Text>
                  </View>
                </View>
              </TouchableOpacity>
            ))
          )}
        </ScrollView>
      ) : (
        <ScrollView
          contentContainerStyle={styles.scroll}
          refreshControl={
            <RefreshControl
              refreshing={refreshing}
              onRefresh={() => {
                setRefreshing(true);
                loadAll();
              }}
            />
          }
        >
          <ScrollView horizontal showsHorizontalScrollIndicator={false} style={styles.chipRow}>
            {VOUCHER_FILTERS.map((f) => (
              <TouchableOpacity
                key={f.key}
                style={[styles.chip, voucherFilter === f.key && styles.chipActive]}
                onPress={() => setVoucherFilter(f.key)}
              >
                <Text style={[styles.chipText, voucherFilter === f.key && styles.chipTextActive]}>
                  {f.label}
                </Text>
              </TouchableOpacity>
            ))}
          </ScrollView>

          {vouchers.length === 0 ? (
            <Text style={styles.emptyText}>Bạn chưa có voucher nào trong mục này.</Text>
          ) : (
            vouchers.map((v) => {
              const isIssued = v.status === "ISSUED";
              return (
                <TouchableOpacity
                  key={v.id}
                  style={styles.card}
                  onPress={() => setActiveVoucherQr(v)}
                >
                  <View style={styles.cardTop}>
                    <Text style={styles.catTag}>{v.utility_category || "Voucher ICTU"}</Text>
                    <View
                      style={[
                        styles.statusBadge,
                        { backgroundColor: isIssued ? COLORS.successBg : COLORS.bg },
                      ]}
                    >
                      <Text
                        style={[
                          styles.statusBadgeText,
                          { color: isIssued ? COLORS.success : COLORS.textMuted },
                        ]}
                      >
                        {v.status}
                      </Text>
                    </View>
                  </View>
                  <Text style={styles.cardTitle}>{v.utility_title || `Tiện ích #${v.utility_id}`}</Text>
                  <View style={styles.cardBottom}>
                    <Text style={styles.priceText}>{v.token_spent.toLocaleString()} ICTU</Text>
                    <View style={styles.qrOpenRow}>
                      <Ionicons name="qr-code-outline" size={16} color={COLORS.accent} />
                      <Text style={styles.qrOpenText}>Mở mã QR</Text>
                    </View>
                  </View>
                </TouchableOpacity>
              );
            })
          )}
        </ScrollView>
      )}

      {/* MODAL: UTILITY DETAIL & REDEEM */}
      <Modal visible={Boolean(selectedUtility)} animationType="slide" transparent>
        <View style={styles.modalBackdrop}>
          <View style={styles.modalSheet}>
            {selectedUtility && (
              <>
                <View style={styles.modalHeader}>
                  <Text style={styles.modalTitle}>{selectedUtility.title}</Text>
                  <TouchableOpacity
                    disabled={redeeming}
                    onPress={() => setSelectedUtility(null)}
                  >
                    <Ionicons name="close" size={24} color={COLORS.text} />
                  </TouchableOpacity>
                </View>
                <Text style={styles.catTag}>{selectedUtility.category}</Text>
                <Text style={styles.modalDesc}>
                  {selectedUtility.description || "Tiện ích nội bộ dành cho sinh viên ICTU."}
                </Text>
                <View style={styles.infoRow}>
                  <Text style={styles.infoLabel}>Giá đổi:</Text>
                  <Text style={styles.priceText}>
                    {selectedUtility.token_price.toLocaleString()} ICTU
                  </Text>
                </View>
                <View style={styles.infoRow}>
                  <Text style={styles.infoLabel}>Tồn kho còn lại:</Text>
                  <Text style={styles.infoVal}>{selectedUtility.stock}</Text>
                </View>

                {redeeming ? (
                  <View style={styles.chainPendingBox}>
                    <ActivityIndicator color={COLORS.navy} />
                    <Text style={styles.chainPendingText}>
                      Đang ghi nhận lên chuỗi khối IBN...
                    </Text>
                  </View>
                ) : (
                  <TouchableOpacity
                    style={[
                      styles.primaryBtn,
                      selectedUtility.stock <= 0 && { backgroundColor: COLORS.textMuted },
                    ]}
                    disabled={selectedUtility.stock <= 0}
                    onPress={() => confirmRedeem(selectedUtility)}
                  >
                    <Text style={styles.primaryBtnText}>
                      {selectedUtility.stock > 0 ? "Đổi ngay bằng Token" : "Đã hết suất"}
                    </Text>
                  </TouchableOpacity>
                )}
              </>
            )}
          </View>
        </View>
      </Modal>

      {/* MODAL: VOUCHER QR DISPLAY */}
      <Modal visible={Boolean(activeVoucherQr)} animationType="fade" transparent>
        <View style={styles.modalBackdropCenter}>
          <View style={styles.qrModalCard}>
            {activeVoucherQr && (
              <>
                <Text style={styles.modalTitle}>
                  {activeVoucherQr.utility_title || "Mã QR Voucher"}
                </Text>
                <Text style={styles.qrSub}>
                  Trạng thái: {activeVoucherQr.status}
                  {activeVoucherQr.expires_at
                    ? ` • Hạn: ${activeVoucherQr.expires_at.slice(0, 10)}`
                    : ""}
                </Text>

                <View style={styles.qrFrame}>
                  <QRCode
                    value={activeVoucherQr.qr_payload}
                    size={210}
                    color={COLORS.navy}
                    backgroundColor={COLORS.white}
                  />
                </View>

                <Text style={styles.qrHint}>
                  Đưa mã QR này cho nhân viên Quầy dịch vụ quét đối soát.
                </Text>

                <TouchableOpacity
                  style={styles.secondaryBtn}
                  onPress={() =>
                    Alert.alert(
                      "Chuỗi JSON Voucher QR (Dùng test Web Merchant)",
                      activeVoucherQr.qr_payload
                    )
                  }
                >
                  <Text style={styles.secondaryBtnText}>Xem / Lấy chuỗi JSON QR</Text>
                </TouchableOpacity>

                <TouchableOpacity
                  style={styles.primaryBtn}
                  onPress={() => setActiveVoucherQr(null)}
                >
                  <Text style={styles.primaryBtnText}>Đóng</Text>
                </TouchableOpacity>
              </>
            )}
          </View>
        </View>
      </Modal>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: COLORS.bg },
  segmentWrap: {
    flexDirection: "row",
    backgroundColor: COLORS.white,
    padding: 8,
    gap: 8,
    borderBottomWidth: 1,
    borderBottomColor: COLORS.border,
  },
  segmentBtn: {
    flex: 1,
    paddingVertical: 9,
    borderRadius: RADIUS.sm,
    alignItems: "center",
    backgroundColor: COLORS.bg,
  },
  segmentActive: { backgroundColor: COLORS.navy },
  segmentText: { fontSize: 13.5, fontWeight: "700", color: COLORS.textMuted },
  segmentTextActive: { color: COLORS.white },
  scroll: { padding: 14, paddingBottom: 28 },
  searchBox: {
    flexDirection: "row",
    alignItems: "center",
    backgroundColor: COLORS.white,
    borderWidth: 1,
    borderColor: COLORS.border,
    borderRadius: RADIUS.md,
    paddingHorizontal: 12,
    gap: 8,
    marginBottom: 10,
  },
  searchInput: { flex: 1, paddingVertical: 10, fontSize: 14, color: COLORS.text },
  chipRow: { marginBottom: 12 },
  chip: {
    paddingHorizontal: 13,
    paddingVertical: 7,
    borderRadius: RADIUS.full,
    backgroundColor: COLORS.white,
    borderWidth: 1,
    borderColor: COLORS.border,
    marginRight: 8,
  },
  chipActive: { backgroundColor: COLORS.navy, borderColor: COLORS.navy },
  chipText: { fontSize: 12.5, fontWeight: "600", color: COLORS.text },
  chipTextActive: { color: COLORS.white },
  card: {
    backgroundColor: COLORS.white,
    borderRadius: RADIUS.md,
    padding: 14,
    marginBottom: 10,
    borderWidth: 1,
    borderColor: COLORS.border,
  },
  cardTop: { flexDirection: "row", justifyContent: "space-between", alignItems: "center" },
  catTag: { fontSize: 11.5, fontWeight: "700", color: COLORS.accent, textTransform: "uppercase" },
  stockText: { fontSize: 12, color: COLORS.textMuted, fontWeight: "600" },
  cardTitle: { fontSize: 15, fontWeight: "700", color: COLORS.text, marginTop: 4 },
  cardDesc: { fontSize: 12.5, color: COLORS.textMuted, marginTop: 4, lineHeight: 18 },
  cardBottom: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    marginTop: 12,
  },
  priceText: { fontSize: 15.5, fontWeight: "800", color: COLORS.navy },
  actionPill: {
    backgroundColor: COLORS.accent,
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: RADIUS.sm,
  },
  actionPillText: { color: COLORS.white, fontSize: 12.5, fontWeight: "700" },
  statusBadge: { paddingHorizontal: 8, paddingVertical: 3, borderRadius: RADIUS.full },
  statusBadgeText: { fontSize: 11.5, fontWeight: "700" },
  qrOpenRow: { flexDirection: "row", alignItems: "center", gap: 4 },
  qrOpenText: { color: COLORS.accent, fontWeight: "700", fontSize: 13 },
  emptyText: { textAlign: "center", color: COLORS.textMuted, marginTop: 28, fontSize: 14 },
  modalBackdrop: {
    flex: 1,
    backgroundColor: "rgba(15,23,42,0.55)",
    justifyContent: "flex-end",
  },
  modalSheet: {
    backgroundColor: COLORS.white,
    borderTopLeftRadius: 20,
    borderTopRightRadius: 20,
    padding: 20,
  },
  modalHeader: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    marginBottom: 8,
  },
  modalTitle: { fontSize: 17, fontWeight: "800", color: COLORS.navy, flex: 1, paddingRight: 8 },
  modalDesc: { fontSize: 13.5, color: COLORS.textMuted, marginTop: 8, marginBottom: 14, lineHeight: 20 },
  infoRow: {
    flexDirection: "row",
    justifyContent: "space-between",
    paddingVertical: 6,
    borderBottomWidth: 1,
    borderBottomColor: COLORS.border,
  },
  infoLabel: { fontSize: 13.5, color: COLORS.textMuted },
  infoVal: { fontSize: 14, fontWeight: "700", color: COLORS.text },
  chainPendingBox: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 10,
    backgroundColor: COLORS.accentSoft,
    padding: 14,
    borderRadius: RADIUS.md,
    marginTop: 16,
  },
  chainPendingText: { color: COLORS.navy, fontWeight: "700", fontSize: 13.5 },
  primaryBtn: {
    backgroundColor: COLORS.navy,
    paddingVertical: 13,
    borderRadius: RADIUS.sm,
    alignItems: "center",
    marginTop: 14,
    width: "100%",
  },
  primaryBtnText: { color: COLORS.white, fontSize: 14.5, fontWeight: "700" },
  secondaryBtn: {
    backgroundColor: COLORS.accentSoft,
    paddingVertical: 11,
    borderRadius: RADIUS.sm,
    alignItems: "center",
    marginTop: 12,
    width: "100%",
  },
  secondaryBtnText: { color: COLORS.accent, fontSize: 13.5, fontWeight: "700" },
  modalBackdropCenter: {
    flex: 1,
    backgroundColor: "rgba(15,23,42,0.65)",
    justifyContent: "center",
    alignItems: "center",
    padding: 20,
  },
  qrModalCard: {
    backgroundColor: COLORS.white,
    borderRadius: RADIUS.lg,
    padding: 20,
    width: "100%",
    maxWidth: 360,
    alignItems: "center",
  },
  qrSub: { fontSize: 12.5, color: COLORS.textMuted, marginTop: 4, marginBottom: 14 },
  qrFrame: {
    padding: 14,
    backgroundColor: COLORS.white,
    borderWidth: 2,
    borderColor: COLORS.navy,
    borderRadius: RADIUS.md,
  },
  qrHint: { fontSize: 12.5, color: COLORS.textMuted, textAlign: "center", marginTop: 12 },
});
