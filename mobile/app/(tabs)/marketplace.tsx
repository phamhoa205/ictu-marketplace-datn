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
import { useRouter } from "expo-router";
import QRCode from "react-native-qrcode-svg";
import { useAuth } from "../../src/context/AuthContext";
import { apiRequest } from "../../src/services/api";
import { COLORS, RADIUS } from "../../src/constants/theme";
import type { EscrowOrder, MarketplaceItem } from "../../src/types";

const ITEM_CATEGORIES = ["Tất cả", "Giáo trình", "Tài liệu ôn thi", "Kit điện tử / IoT", "Đồ học tập"];

export default function MarketplaceTabScreen() {
  const { user } = useAuth();
  const router = useRouter();

  const [subTab, setSubTab] = useState<"explore" | "mine" | "escrow">("explore");
  const [search, setSearch] = useState("");
  const [category, setCategory] = useState("Tất cả");

  const [items, setItems] = useState<MarketplaceItem[]>([]);
  const [myItems, setMyItems] = useState<MarketplaceItem[]>([]);
  const [orders, setOrders] = useState<EscrowOrder[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);

  const [selectedItem, setSelectedItem] = useState<MarketplaceItem | null>(null);
  const [busy, setBusy] = useState(false);

  // Create / Edit Item modal
  const [showItemForm, setShowItemForm] = useState(false);
  const [editItemId, setEditItemId] = useState<number | null>(null);
  const [formTitle, setFormTitle] = useState("");
  const [formCategory, setFormCategory] = useState("Giáo trình");
  const [formPrice, setFormPrice] = useState("");
  const [formCondition, setFormCondition] = useState("");

  // Delivery QR modal (for Seller)
  const [deliveryQrOrder, setDeliveryQrOrder] = useState<EscrowOrder | null>(null);

  // Dispute modal
  const [disputeOrder, setDisputeOrder] = useState<EscrowOrder | null>(null);
  const [disputeReason, setDisputeReason] = useState("");

  const loadAll = useCallback(async () => {
    try {
      const params = new URLSearchParams({ limit: "60", status: "AVAILABLE" });
      if (search.trim()) params.set("q", search.trim());
      if (category !== "Tất cả") params.set("category", category);

      const tasks: Promise<unknown>[] = [
        apiRequest<{ items: MarketplaceItem[] }>(`/marketplace/items?${params.toString()}`)
          .then((r) => setItems(r.items || []))
          .catch(() => {}),
      ];

      if (user?.role === "STUDENT") {
        tasks.push(
          apiRequest<{ items: MarketplaceItem[] }>("/marketplace/my-items")
            .then((r) => setMyItems(r.items || []))
            .catch(() => {})
        );
      }

      if (user?.role === "STUDENT" || user?.role === "ADMIN") {
        tasks.push(
          apiRequest<{ orders: EscrowOrder[] }>("/escrow/orders")
            .then((r) => setOrders(r.orders || []))
            .catch(() => {})
        );
      }

      await Promise.all(tasks);
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [search, category, user?.role]);

  useEffect(() => {
    loadAll();
  }, [loadAll]);

  async function handleBuyEscrow(item: MarketplaceItem) {
    setBusy(true);
    try {
      await apiRequest(`/marketplace/items/${item.id}/buy`, { method: "POST", body: {} });
      setSelectedItem(null);
      Alert.alert(
        "Đã khóa token ký quỹ (Escrow)",
        `Đã khóa ${item.price_token} ICTU an toàn trong hợp đồng thông minh.\nKhi gặp người bán nhận hàng, hãy quét mã QR bàn giao để giải ngân.`
      );
      await loadAll();
      setSubTab("escrow");
    } catch (err: unknown) {
      Alert.alert("Đặt mua thất bại", err instanceof Error ? err.message : "Lỗi Escrow");
    } finally {
      setBusy(false);
    }
  }

  function openNewItemModal(item?: MarketplaceItem) {
    if (item) {
      setEditItemId(item.id);
      setFormTitle(item.title);
      setFormCategory(item.category);
      setFormPrice(String(item.price_token));
      setFormCondition(item.condition_note || "");
    } else {
      setEditItemId(null);
      setFormTitle("");
      setFormCategory("Giáo trình");
      setFormPrice("");
      setFormCondition("");
    }
    setShowItemForm(true);
  }

  async function handleSaveItem() {
    const price = parseInt(formPrice, 10);
    if (!formTitle.trim() || !Number.isInteger(price) || price <= 0) {
      Alert.alert("Thiếu thông tin", "Vui lòng nhập tên vật phẩm và giá token nguyên dương.");
      return;
    }
    setBusy(true);
    try {
      const payload = {
        title: formTitle.trim(),
        category: formCategory,
        price_token: price,
        condition_note: formCondition.trim() || undefined,
      };
      if (editItemId) {
        await apiRequest(`/marketplace/items/${editItemId}`, { method: "PUT", body: payload });
      } else {
        await apiRequest("/marketplace/items", { method: "POST", body: payload });
      }
      setShowItemForm(false);
      await loadAll();
      Alert.alert("Thành công", editItemId ? "Đã cập nhật tin đăng." : "Đã đăng bán vật phẩm mới.");
    } catch (err: unknown) {
      Alert.alert("Lưu tin thất bại", err instanceof Error ? err.message : "Lỗi lưu tin");
    } finally {
      setBusy(false);
    }
  }

  function handleDeleteItem(item: MarketplaceItem) {
    Alert.alert("Gỡ tin đăng", `Bạn muốn gỡ tin "${item.title}" khỏi chợ?`, [
      { text: "Hủy", style: "cancel" },
      {
        text: "Gỡ tin",
        style: "destructive",
        onPress: async () => {
          try {
            await apiRequest(`/marketplace/items/${item.id}`, { method: "DELETE" });
            await loadAll();
          } catch (err: unknown) {
            Alert.alert("Không thể gỡ tin", err instanceof Error ? err.message : "Lỗi");
          }
        },
      },
    ]);
  }

  async function handleCancelOrder(order: EscrowOrder) {
    Alert.alert("Hủy đơn ký quỹ", "Hủy đơn này sẽ hoàn 100% token về ví người mua.", [
      { text: "Đóng", style: "cancel" },
      {
        text: "Xác nhận hủy",
        style: "destructive",
        onPress: async () => {
          try {
            await apiRequest(`/escrow/orders/${order.id}/cancel`, { method: "POST", body: {} });
            Alert.alert("Đã hủy đơn", "Token đã được hoàn về ví người mua.");
            await loadAll();
          } catch (err: unknown) {
            Alert.alert("Lỗi hủy đơn", err instanceof Error ? err.message : "Lỗi");
          }
        },
      },
    ]);
  }

  async function handleConfirmOrderDirect(order: EscrowOrder) {
    Alert.alert(
      "Xác nhận đã nhận hàng",
      `Giải ngân ${order.amount} ICTU từ hợp đồng Escrow cho người bán ${order.seller_student_id}?`,
      [
        { text: "Hủy", style: "cancel" },
        {
          text: "Xác nhận giải ngân",
          onPress: async () => {
            try {
              await apiRequest(`/escrow/orders/${order.id}/confirm`, { method: "POST", body: {} });
              Alert.alert("Hoàn tất giao dịch", "Token đã được giải ngân cho người bán.");
              await loadAll();
            } catch (err: unknown) {
              Alert.alert("Xác nhận thất bại", err instanceof Error ? err.message : "Lỗi");
            }
          },
        },
      ]
    );
  }

  async function handleSubmitDispute() {
    if (!disputeOrder) return;
    if (!disputeReason.trim()) {
      Alert.alert("Thiếu lý do", "Vui lòng nhập nội dung khiếu nại.");
      return;
    }
    setBusy(true);
    try {
      await apiRequest(`/escrow/orders/${disputeOrder.id}/dispute`, {
        method: "POST",
        body: { reason: disputeReason.trim() },
      });
      setDisputeOrder(null);
      setDisputeReason("");
      Alert.alert("Đã mở tranh chấp", "Đơn hàng đã chuyển sang DISPUTED chờ Admin xử lý.");
      await loadAll();
    } catch (err: unknown) {
      Alert.alert("Khiếu nại thất bại", err instanceof Error ? err.message : "Lỗi");
    } finally {
      setBusy(false);
    }
  }

  const buyOrders = orders.filter((o) => o.buyer_student_id === user?.studentId);
  const sellOrders = orders.filter((o) => o.seller_student_id === user?.studentId);

  function renderOrderCard(o: EscrowOrder, isSeller: boolean) {
    const statusStyle =
      o.status === "COMPLETED"
        ? { bg: COLORS.successBg, fg: COLORS.success }
        : o.status === "DISPUTED"
        ? { bg: COLORS.dangerBg, fg: COLORS.danger }
        : o.status === "LOCKED"
        ? { bg: COLORS.warningBg, fg: COLORS.warning }
        : { bg: COLORS.bg, fg: COLORS.textMuted };

    return (
      <View key={o.id} style={styles.card}>
        <View style={styles.cardTop}>
          <Text style={styles.catTag}>
            {isSeller ? `Bán cho ${o.buyer_student_id}` : `Mua từ ${o.seller_student_id}`}
          </Text>
          <View style={[styles.statusBadge, { backgroundColor: statusStyle.bg }]}>
            <Text style={[styles.statusBadgeText, { color: statusStyle.fg }]}>{o.status}</Text>
          </View>
        </View>

        <Text style={styles.cardTitle}>{o.item_title || `Vật phẩm #${o.item_id}`}</Text>
        <Text style={styles.priceText}>{o.amount.toLocaleString()} ICTU</Text>

        {o.isTimedOut && (
          <View style={styles.timeoutBanner}>
            <Ionicons name="time-outline" size={15} color={COLORS.danger} />
            <Text style={styles.timeoutText}>Quá hạn 72 giờ — có thể mở tranh chấp</Text>
          </View>
        )}

        {o.status === "LOCKED" && (
          <View style={styles.orderActions}>
            {isSeller ? (
              <>
                {!!o.delivery_qr_payload && (
                  <TouchableOpacity
                    style={styles.smallPrimary}
                    onPress={() => setDeliveryQrOrder(o)}
                  >
                    <Text style={styles.smallPrimaryText}>Hiện mã QR bàn giao</Text>
                  </TouchableOpacity>
                )}
                <TouchableOpacity
                  style={styles.smallDanger}
                  onPress={() => handleCancelOrder(o)}
                >
                  <Text style={styles.smallDangerText}>Hủy đơn</Text>
                </TouchableOpacity>
                {o.isTimedOut && (
                  <TouchableOpacity
                    style={styles.smallWarning}
                    onPress={() => {
                      setDisputeOrder(o);
                      setDisputeReason("");
                    }}
                  >
                    <Text style={styles.smallWarningText}>Khiếu nại 72h</Text>
                  </TouchableOpacity>
                )}
              </>
            ) : (
              <>
                <TouchableOpacity
                  style={styles.smallPrimary}
                  onPress={() => router.push("/(tabs)/scanner")}
                >
                  <Text style={styles.smallPrimaryText}>Quét QR nhận hàng</Text>
                </TouchableOpacity>
                <TouchableOpacity
                  style={styles.smallSecondary}
                  onPress={() => handleConfirmOrderDirect(o)}
                >
                  <Text style={styles.smallSecondaryText}>Xác nhận nhận hàng</Text>
                </TouchableOpacity>
                <TouchableOpacity
                  style={styles.smallDanger}
                  onPress={() => {
                    setDisputeOrder(o);
                    setDisputeReason("");
                  }}
                >
                  <Text style={styles.smallDangerText}>Khiếu nại</Text>
                </TouchableOpacity>
              </>
            )}
          </View>
        )}
      </View>
    );
  }

  return (
    <View style={styles.root}>
      {/* 3 SUB-TABS */}
      <View style={styles.segmentWrap}>
        {(
          [
            ["explore", "Khám phá"],
            ["mine", "Tin của tôi"],
            ["escrow", `Ký quỹ (${orders.length})`],
          ] as const
        ).map(([k, label]) => (
          <TouchableOpacity
            key={k}
            style={[styles.segmentBtn, subTab === k && styles.segmentActive]}
            onPress={() => setSubTab(k)}
          >
            <Text style={[styles.segmentText, subTab === k && styles.segmentTextActive]}>
              {label}
            </Text>
          </TouchableOpacity>
        ))}
      </View>

      {subTab === "explore" && (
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
              placeholder="Tìm giáo trình, môn học, khoa, Arduino..."
              placeholderTextColor={COLORS.textMuted}
              value={search}
              onChangeText={setSearch}
            />
          </View>

          <ScrollView horizontal showsHorizontalScrollIndicator={false} style={styles.chipRow}>
            {ITEM_CATEGORIES.map((cat) => (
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
          ) : items.length === 0 ? (
            <Text style={styles.emptyText}>Chưa có vật phẩm phù hợp.</Text>
          ) : (
            items.map((it) => (
              <TouchableOpacity
                key={it.id}
                style={styles.card}
                onPress={() => setSelectedItem(it)}
              >
                <View style={styles.cardTop}>
                  <Text style={styles.catTag}>{it.category}</Text>
                  <Text style={styles.sellerText}>SV: {it.seller_student_id}</Text>
                </View>
                <Text style={styles.cardTitle}>{it.title}</Text>
                {!!it.condition_note && (
                  <Text style={styles.cardDesc} numberOfLines={2}>
                    {it.condition_note}
                  </Text>
                )}
                <View style={styles.cardBottom}>
                  <Text style={styles.priceText}>{it.price_token.toLocaleString()} ICTU</Text>
                  <View style={styles.actionPill}>
                    <Text style={styles.actionPillText}>Xem chi tiết</Text>
                  </View>
                </View>
              </TouchableOpacity>
            ))
          )}
        </ScrollView>
      )}

      {subTab === "mine" && (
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
          <TouchableOpacity style={styles.primaryBtn} onPress={() => openNewItemModal()}>
            <Text style={styles.primaryBtnText}>+ Đăng bán vật phẩm mới</Text>
          </TouchableOpacity>

          <View style={{ height: 12 }} />

          {myItems.length === 0 ? (
            <Text style={styles.emptyText}>Bạn chưa có tin đăng bán nào.</Text>
          ) : (
            myItems.map((it) => (
              <View key={it.id} style={styles.card}>
                <View style={styles.cardTop}>
                  <Text style={styles.catTag}>{it.category}</Text>
                  <Text style={styles.sellerText}>{it.status}</Text>
                </View>
                <Text style={styles.cardTitle}>{it.title}</Text>
                <Text style={styles.priceText}>{it.price_token.toLocaleString()} ICTU</Text>
                {it.status === "AVAILABLE" && (
                  <View style={styles.orderActions}>
                    <TouchableOpacity
                      style={styles.smallSecondary}
                      onPress={() => openNewItemModal(it)}
                    >
                      <Text style={styles.smallSecondaryText}>Chỉnh sửa</Text>
                    </TouchableOpacity>
                    <TouchableOpacity
                      style={styles.smallDanger}
                      onPress={() => handleDeleteItem(it)}
                    >
                      <Text style={styles.smallDangerText}>Gỡ tin</Text>
                    </TouchableOpacity>
                  </View>
                )}
              </View>
            ))
          )}
        </ScrollView>
      )}

      {subTab === "escrow" && (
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
          <Text style={styles.groupHeading}>Đơn tôi mua ({buyOrders.length})</Text>
          {buyOrders.length === 0 ? (
            <Text style={styles.emptySub}>Chưa có đơn mua ký quỹ nào.</Text>
          ) : (
            buyOrders.map((o) => renderOrderCard(o, false))
          )}

          <Text style={[styles.groupHeading, { marginTop: 18 }]}>
            Đơn tôi bán ({sellOrders.length})
          </Text>
          {sellOrders.length === 0 ? (
            <Text style={styles.emptySub}>Chưa có đơn bán ký quỹ nào.</Text>
          ) : (
            sellOrders.map((o) => renderOrderCard(o, true))
          )}
        </ScrollView>
      )}

      {/* MODAL: ITEM DETAIL & BUY ESCROW */}
      <Modal visible={Boolean(selectedItem)} animationType="slide" transparent>
        <View style={styles.modalBackdrop}>
          <View style={styles.modalSheet}>
            {selectedItem && (
              <>
                <View style={styles.modalHeader}>
                  <Text style={styles.modalTitle}>{selectedItem.title}</Text>
                  <TouchableOpacity disabled={busy} onPress={() => setSelectedItem(null)}>
                    <Ionicons name="close" size={24} color={COLORS.text} />
                  </TouchableOpacity>
                </View>
                <Text style={styles.catTag}>
                  {selectedItem.category} • Người bán: {selectedItem.seller_student_id}
                </Text>
                <Text style={styles.cardDesc}>
                  {selectedItem.condition_note || "Không có ghi chú tình trạng."}
                </Text>
                <Text style={[styles.priceText, { fontSize: 20, marginVertical: 10 }]}>
                  {selectedItem.price_token.toLocaleString()} ICTU
                </Text>

                <View style={styles.escrowNotice}>
                  <Ionicons name="shield-checkmark-outline" size={18} color={COLORS.navy} />
                  <Text style={styles.escrowNoticeText}>
                    Cơ chế Ký quỹ Escrow: Token được khóa an toàn trong Smart Contract, chỉ chuyển cho người bán khi bạn quét mã QR xác nhận đã nhận đúng hàng.
                  </Text>
                </View>

                {selectedItem.seller_student_id === user?.studentId ? (
                  <Text style={styles.emptySub}>Đây là tin đăng của chính bạn.</Text>
                ) : (
                  <TouchableOpacity
                    style={[styles.primaryBtn, busy && { opacity: 0.6 }]}
                    disabled={busy}
                    onPress={() => handleBuyEscrow(selectedItem)}
                  >
                    {busy ? (
                      <ActivityIndicator color={COLORS.white} />
                    ) : (
                      <Text style={styles.primaryBtnText}>Đặt mua ký quỹ (Escrow)</Text>
                    )}
                  </TouchableOpacity>
                )}
              </>
            )}
          </View>
        </View>
      </Modal>

      {/* MODAL: CREATE / EDIT ITEM */}
      <Modal visible={showItemForm} animationType="slide" transparent>
        <View style={styles.modalBackdrop}>
          <View style={styles.modalSheet}>
            <View style={styles.modalHeader}>
              <Text style={styles.modalTitle}>
                {editItemId ? "Sửa tin đăng bán" : "Đăng bán vật phẩm"}
              </Text>
              <TouchableOpacity onPress={() => setShowItemForm(false)}>
                <Ionicons name="close" size={24} color={COLORS.text} />
              </TouchableOpacity>
            </View>
            <TextInput
              style={styles.input}
              placeholder="Tên vật phẩm (VD: Giáo trình Mạng máy tính - CNTT)"
              value={formTitle}
              onChangeText={setFormTitle}
            />
            <ScrollView horizontal showsHorizontalScrollIndicator={false} style={styles.chipRow}>
              {ITEM_CATEGORIES.filter((c) => c !== "Tất cả").map((c) => (
                <TouchableOpacity
                  key={c}
                  style={[styles.chip, formCategory === c && styles.chipActive]}
                  onPress={() => setFormCategory(c)}
                >
                  <Text style={[styles.chipText, formCategory === c && styles.chipTextActive]}>
                    {c}
                  </Text>
                </TouchableOpacity>
              ))}
            </ScrollView>
            <TextInput
              style={styles.input}
              placeholder="Giá bán (ICTU Token)"
              keyboardType="numeric"
              value={formPrice}
              onChangeText={setFormPrice}
            />
            <TextInput
              style={[styles.input, { height: 76, textAlignVertical: "top" }]}
              placeholder="Ghi chú tình trạng vật phẩm..."
              multiline
              value={formCondition}
              onChangeText={setFormCondition}
            />
            <TouchableOpacity style={styles.primaryBtn} disabled={busy} onPress={handleSaveItem}>
              {busy ? (
                <ActivityIndicator color={COLORS.white} />
              ) : (
                <Text style={styles.primaryBtnText}>Lưu tin đăng</Text>
              )}
            </TouchableOpacity>
          </View>
        </View>
      </Modal>

      {/* MODAL: SELLER DELIVERY QR */}
      <Modal visible={Boolean(deliveryQrOrder)} animationType="fade" transparent>
        <View style={styles.modalBackdropCenter}>
          <View style={styles.qrModalCard}>
            {deliveryQrOrder && (
              <>
                <Text style={styles.modalTitle}>Mã QR Bàn giao Escrow</Text>
                <Text style={styles.cardDesc}>
                  Đơn #{deliveryQrOrder.id} • {deliveryQrOrder.amount} ICTU
                </Text>
                <View style={styles.qrFrame}>
                  <QRCode
                    value={deliveryQrOrder.delivery_qr_payload || ""}
                    size={210}
                    color={COLORS.navy}
                    backgroundColor={COLORS.white}
                  />
                </View>
                <Text style={styles.qrHint}>
                  Đưa người mua ({deliveryQrOrder.buyer_student_id}) quét mã này khi bàn giao để giải ngân tự động.
                </Text>
                <TouchableOpacity
                  style={styles.primaryBtn}
                  onPress={() => setDeliveryQrOrder(null)}
                >
                  <Text style={styles.primaryBtnText}>Đóng</Text>
                </TouchableOpacity>
              </>
            )}
          </View>
        </View>
      </Modal>

      {/* MODAL: RAISE DISPUTE */}
      <Modal visible={Boolean(disputeOrder)} animationType="slide" transparent>
        <View style={styles.modalBackdrop}>
          <View style={styles.modalSheet}>
            <View style={styles.modalHeader}>
              <Text style={styles.modalTitle}>Khiếu nại tranh chấp Escrow</Text>
              <TouchableOpacity onPress={() => setDisputeOrder(null)}>
                <Ionicons name="close" size={24} color={COLORS.text} />
              </TouchableOpacity>
            </View>
            <TextInput
              style={[styles.input, { height: 90, textAlignVertical: "top" }]}
              placeholder="Mô tả chi tiết lý do khiếu nại để Admin rà soát..."
              multiline
              value={disputeReason}
              onChangeText={setDisputeReason}
            />
            <TouchableOpacity
              style={[styles.primaryBtn, { backgroundColor: COLORS.danger }]}
              disabled={busy}
              onPress={handleSubmitDispute}
            >
              <Text style={styles.primaryBtnText}>Gửi khiếu nại lên Blockchain</Text>
            </TouchableOpacity>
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
    gap: 6,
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
  segmentText: { fontSize: 12.5, fontWeight: "700", color: COLORS.textMuted },
  segmentTextActive: { color: COLORS.white },
  scroll: { padding: 14, paddingBottom: 30 },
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
  catTag: { fontSize: 11.5, fontWeight: "700", color: COLORS.accent },
  sellerText: { fontSize: 12, color: COLORS.textMuted, fontWeight: "600" },
  cardTitle: { fontSize: 15, fontWeight: "700", color: COLORS.text, marginTop: 4 },
  cardDesc: { fontSize: 12.5, color: COLORS.textMuted, marginTop: 4, lineHeight: 18 },
  cardBottom: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    marginTop: 10,
  },
  priceText: { fontSize: 15.5, fontWeight: "800", color: COLORS.navy, marginTop: 4 },
  actionPill: {
    backgroundColor: COLORS.accent,
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: RADIUS.sm,
  },
  actionPillText: { color: COLORS.white, fontSize: 12.5, fontWeight: "700" },
  statusBadge: { paddingHorizontal: 8, paddingVertical: 3, borderRadius: RADIUS.full },
  statusBadgeText: { fontSize: 11.5, fontWeight: "700" },
  timeoutBanner: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    backgroundColor: COLORS.dangerBg,
    padding: 8,
    borderRadius: RADIUS.sm,
    marginTop: 8,
  },
  timeoutText: { color: COLORS.danger, fontSize: 12, fontWeight: "700" },
  orderActions: { flexDirection: "row", flexWrap: "wrap", gap: 8, marginTop: 12 },
  smallPrimary: {
    backgroundColor: COLORS.navy,
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: RADIUS.sm,
  },
  smallPrimaryText: { color: COLORS.white, fontSize: 12.5, fontWeight: "700" },
  smallSecondary: {
    backgroundColor: COLORS.accentSoft,
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: RADIUS.sm,
  },
  smallSecondaryText: { color: COLORS.accent, fontSize: 12.5, fontWeight: "700" },
  smallDanger: {
    backgroundColor: COLORS.dangerBg,
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: RADIUS.sm,
  },
  smallDangerText: { color: COLORS.danger, fontSize: 12.5, fontWeight: "700" },
  smallWarning: {
    backgroundColor: COLORS.warningBg,
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: RADIUS.sm,
  },
  smallWarningText: { color: COLORS.warning, fontSize: 12.5, fontWeight: "700" },
  groupHeading: { fontSize: 15, fontWeight: "800", color: COLORS.navy, marginBottom: 8 },
  emptyText: { textAlign: "center", color: COLORS.textMuted, marginTop: 28, fontSize: 14 },
  emptySub: { color: COLORS.textMuted, fontSize: 13, marginBottom: 10 },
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
    marginBottom: 12,
  },
  modalTitle: { fontSize: 17, fontWeight: "800", color: COLORS.navy, flex: 1 },
  escrowNotice: {
    flexDirection: "row",
    gap: 8,
    backgroundColor: COLORS.accentSoft,
    padding: 12,
    borderRadius: RADIUS.md,
    marginVertical: 10,
  },
  escrowNoticeText: { flex: 1, fontSize: 12.5, color: COLORS.navy, lineHeight: 18 },
  input: {
    borderWidth: 1,
    borderColor: COLORS.border,
    borderRadius: RADIUS.sm,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: 14,
    marginBottom: 10,
    color: COLORS.text,
  },
  primaryBtn: {
    backgroundColor: COLORS.navy,
    paddingVertical: 13,
    borderRadius: RADIUS.sm,
    alignItems: "center",
    marginTop: 6,
    width: "100%",
  },
  primaryBtnText: { color: COLORS.white, fontSize: 14.5, fontWeight: "700" },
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
  qrFrame: {
    padding: 14,
    backgroundColor: COLORS.white,
    borderWidth: 2,
    borderColor: COLORS.navy,
    borderRadius: RADIUS.md,
    marginTop: 12,
  },
  qrHint: { fontSize: 12.5, color: COLORS.textMuted, textAlign: "center", marginVertical: 12 },
});
