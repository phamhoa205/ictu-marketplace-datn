import React, { useState } from "react";
import {
  ActivityIndicator,
  Alert,
  Linking,
  Modal,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from "react-native";
import { CameraView, useCameraPermissions, type BarcodeScanningResult } from "expo-camera";
import { Ionicons } from "@expo/vector-icons";
import { ApiError, apiRequest } from "../../src/services/api";
import { COLORS, RADIUS } from "../../src/constants/theme";
import type { QrPayload } from "../../src/types";

interface ScanOutcome {
  kind: "success" | "warning" | "error";
  title: string;
  message: string;
  txHash?: string | null;
  retryEventId?: number | null;
}

export default function ScannerTabScreen() {
  const [permission, requestPermission] = useCameraPermissions();
  const [mode, setMode] = useState<"camera" | "manual">("camera");
  const [manualText, setManualText] = useState("");
  const [isLocked, setIsLocked] = useState(false);
  const [verifying, setVerifying] = useState(false);
  const [outcome, setOutcome] = useState<ScanOutcome | null>(null);
  const [retrying, setRetrying] = useState(false);

  async function processRawQr(raw: string) {
    if (verifying) return;
    setIsLocked(true);
    setVerifying(true);

    let parsed: QrPayload;
    try {
      const obj = JSON.parse(raw.trim());
      if (!obj || typeof obj !== "object" || !obj.type || !obj.refId || !obj.sig) {
        throw new Error("Thiếu trường bắt buộc trong mã QR.");
      }
      parsed = obj as QrPayload;
    } catch {
      setVerifying(false);
      setOutcome({
        kind: "error",
        title: "Mã QR không hợp lệ",
        message: "Chuỗi mã QR không đúng chuẩn JSON của hệ thống ICTU Marketplace.",
      });
      return;
    }

    try {
      const res = await apiRequest<Record<string, unknown>>("/qr/verify", {
        method: "POST",
        body: { qrPayload: parsed },
      });

      if (parsed.type === "EVENT_CHECKIN") {
        setOutcome({
          kind: "success",
          title: "Điểm danh sự kiện thành công!",
          message: `Sự kiện: ${String(res.eventTitle || parsed.refId)}\nThưởng: +${String(
            res.rewardAmount || 0
          )} ICTU\nTrạng thái: ${String(res.txStatus || "CONFIRMED")}`,
          txHash: typeof res.txHash === "string" ? res.txHash : null,
        });
      } else if (parsed.type === "ESCROW_DELIVERY") {
        setOutcome({
          kind: "success",
          title: "Xác nhận nhận hàng thành công!",
          message: `Đơn Escrow #${String(res.orderId || parsed.refId)} đã hoàn tất.\nĐã giải ngân ${String(
            res.amount || 0
          )} ICTU cho người bán.`,
          txHash: typeof res.settleTxHash === "string" ? res.settleTxHash : null,
        });
      } else if (parsed.type === "VOUCHER_REDEEM") {
        const voucher = (res.voucher || {}) as Record<string, unknown>;
        setOutcome({
          kind: "success",
          title: "Đối soát Voucher thành công (200 OK)",
          message: `Tiện ích: ${String(voucher.utility_title || parsed.refId)}\nSinh viên: ${String(
            voucher.student_id || ""
          )}\nGiá trị: ${String(voucher.token_spent || 0)} ICTU`,
        });
      } else {
        setOutcome({
          kind: "success",
          title: "Xác thực QR thành công",
          message: "Giao dịch đã được ghi nhận.",
        });
      }
    } catch (err: unknown) {
      if (err instanceof ApiError) {
        const isChainTimeout =
          parsed.type === "EVENT_CHECKIN" &&
          (err.status === 502 || err.status === 504 || err.data.txStatus === "FAILED");

        setOutcome({
          kind: err.status === 409 ? "warning" : "error",
          title:
            err.status === 409
              ? "Mã QR đã được sử dụng (409)"
              : err.status === 403
              ? "Không có quyền thực hiện (403)"
              : isChainTimeout
              ? "Điểm danh tạm lỗi mạng chuỗi khối"
              : `Xác thực thất bại (HTTP ${err.status || "Lỗi"})`,
          message: err.message,
          retryEventId: isChainTimeout ? parseInt(parsed.refId, 10) || null : null,
        });
      } else {
        setOutcome({
          kind: "error",
          title: "Lỗi không xác định",
          message: err instanceof Error ? err.message : "Vui lòng thử lại.",
        });
      }
    } finally {
      setVerifying(false);
    }
  }

  function handleBarcodeScanned(result: BarcodeScanningResult) {
    if (isLocked || verifying || !result.data) return;
    processRawQr(result.data);
  }

  async function handleRetryCheckin(eventId: number) {
    setRetrying(true);
    try {
      const res = await apiRequest<{ checkin?: { tx_hash?: string } }>(
        `/events/${eventId}/retry-checkin`,
        { method: "POST", body: {} }
      );
      setOutcome({
        kind: "success",
        title: "Nhận thưởng thành công!",
        message: "Giao dịch thưởng điểm danh đã được xác nhận trên Blockchain (CONFIRMED).",
        txHash: res.checkin?.tx_hash || null,
      });
    } catch (err: unknown) {
      Alert.alert("Thử lại chưa thành công", err instanceof Error ? err.message : "Lỗi");
    } finally {
      setRetrying(false);
    }
  }

  function resetScanner() {
    setOutcome(null);
    setIsLocked(false);
    setManualText("");
  }

  function renderCameraBody() {
    // 1. Permission loading
    if (!permission) {
      return (
        <View style={styles.permCard}>
          <ActivityIndicator color={COLORS.navy} />
          <Text style={styles.permDesc}>Đang kiểm tra quyền Camera...</Text>
        </View>
      );
    }

    // 2. Permission not granted (undetermined or denied) — NEVER crashes (NFR-08)
    if (!permission.granted) {
      const deniedPermanently = !permission.canAskAgain;
      return (
        <View style={styles.permCard}>
          <Ionicons name="camera-outline" size={48} color={COLORS.navy} />
          <Text style={styles.permTitle}>
            {deniedPermanently ? "Quyền Camera đang bị từ chối" : "Cần quyền truy cập Camera"}
          </Text>
          <Text style={styles.permDesc}>
            Ứng dụng cần Camera để quét mã QR điểm danh sự kiện, bàn giao Escrow hoặc đối soát voucher. Bạn vẫn có thể chuyển sang chế độ dán mã JSON thủ công.
          </Text>

          {!deniedPermanently ? (
            <TouchableOpacity style={styles.primaryBtn} onPress={requestPermission}>
              <Text style={styles.primaryBtnText}>Cấp quyền Camera</Text>
            </TouchableOpacity>
          ) : (
            <TouchableOpacity
              style={styles.primaryBtn}
              onPress={() => Linking.openSettings().catch(() => {})}
            >
              <Text style={styles.primaryBtnText}>Mở Cài đặt hệ thống</Text>
            </TouchableOpacity>
          )}

          <TouchableOpacity style={styles.secondaryBtn} onPress={() => setMode("manual")}>
            <Text style={styles.secondaryBtnText}>Chuyển sang dán mã QR thủ công</Text>
          </TouchableOpacity>
        </View>
      );
    }

    // 3. Permission granted — render CameraView
    return (
      <View style={styles.cameraContainer}>
        <CameraView
          style={StyleSheet.absoluteFill}
          facing="back"
          barcodeScannerSettings={{ barcodeTypes: ["qr"] }}
          onBarcodeScanned={isLocked ? undefined : handleBarcodeScanned}
        />
        <View style={styles.overlayFrame}>
          <View style={styles.scanWindow} />
          <Text style={styles.overlayHint}>
            {verifying
              ? "Đang xác thực mã QR với máy chủ..."
              : "Đưa mã QR sự kiện, Escrow hoặc voucher vào khung"}
          </Text>
          {verifying && <ActivityIndicator color={COLORS.white} style={{ marginTop: 10 }} />}
        </View>
      </View>
    );
  }

  return (
    <View style={styles.root}>
      {/* MODE SWITCHER */}
      <View style={styles.segmentWrap}>
        <TouchableOpacity
          style={[styles.segmentBtn, mode === "camera" && styles.segmentActive]}
          onPress={() => {
            setMode("camera");
            setIsLocked(false);
          }}
        >
          <Text style={[styles.segmentText, mode === "camera" && styles.segmentTextActive]}>
            Quét Camera
          </Text>
        </TouchableOpacity>
        <TouchableOpacity
          style={[styles.segmentBtn, mode === "manual" && styles.segmentActive]}
          onPress={() => setMode("manual")}
        >
          <Text style={[styles.segmentText, mode === "manual" && styles.segmentTextActive]}>
            Dán JSON thủ công
          </Text>
        </TouchableOpacity>
      </View>

      {mode === "camera" ? (
        <View style={{ flex: 1 }}>{renderCameraBody()}</View>
      ) : (
        <ScrollView contentContainerStyle={styles.manualWrap} keyboardShouldPersistTaps="handled">
          <View style={styles.manualCard}>
            <Text style={styles.permTitle}>Nhập / Dán payload QR thủ công</Text>
            <Text style={styles.permDesc}>
              Hỗ trợ cả 3 loại mã QR: EVENT_CHECKIN, ESCROW_DELIVERY và VOUCHER_REDEEM.
            </Text>
            <TextInput
              style={styles.manualInput}
              multiline
              placeholder='{"type":"EVENT_CHECKIN","refId":"1","nonce":"...","exp":...,"sig":"..."}'
              placeholderTextColor={COLORS.textMuted}
              value={manualText}
              onChangeText={setManualText}
            />
            <TouchableOpacity
              style={[styles.primaryBtn, verifying && { opacity: 0.6 }]}
              disabled={verifying || !manualText.trim()}
              onPress={() => processRawQr(manualText)}
            >
              {verifying ? (
                <ActivityIndicator color={COLORS.white} />
              ) : (
                <Text style={styles.primaryBtnText}>Xác thực mã QR</Text>
              )}
            </TouchableOpacity>
          </View>
        </ScrollView>
      )}

      {/* RESULT MODAL */}
      <Modal visible={Boolean(outcome)} animationType="fade" transparent>
        <View style={styles.modalBackdropCenter}>
          <View style={styles.resultCard}>
            {outcome && (
              <>
                <View
                  style={[
                    styles.resultIconWrap,
                    {
                      backgroundColor:
                        outcome.kind === "success"
                          ? COLORS.successBg
                          : outcome.kind === "warning"
                          ? COLORS.warningBg
                          : COLORS.dangerBg,
                    },
                  ]}
                >
                  <Ionicons
                    name={
                      outcome.kind === "success"
                        ? "checkmark-circle"
                        : outcome.kind === "warning"
                        ? "alert-circle"
                        : "close-circle"
                    }
                    size={42}
                    color={
                      outcome.kind === "success"
                        ? COLORS.success
                        : outcome.kind === "warning"
                        ? COLORS.warning
                        : COLORS.danger
                    }
                  />
                </View>

                <Text style={styles.resultTitle}>{outcome.title}</Text>
                <Text style={styles.resultMsg}>{outcome.message}</Text>

                {!!outcome.txHash && (
                  <Text style={styles.txBox} selectable>
                    TxHash: {outcome.txHash}
                  </Text>
                )}

                {outcome.retryEventId && (
                  <TouchableOpacity
                    style={[styles.primaryBtn, { backgroundColor: COLORS.warning }]}
                    disabled={retrying}
                    onPress={() => handleRetryCheckin(outcome.retryEventId!)}
                  >
                    {retrying ? (
                      <ActivityIndicator color={COLORS.white} />
                    ) : (
                      <Text style={styles.primaryBtnText}>Thử lại nhận thưởng</Text>
                    )}
                  </TouchableOpacity>
                )}

                <TouchableOpacity style={styles.primaryBtn} onPress={resetScanner}>
                  <Text style={styles.primaryBtnText}>Quét mã khác</Text>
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
  cameraContainer: { flex: 1, position: "relative", backgroundColor: "#000" },
  overlayFrame: {
    position: "absolute",
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    justifyContent: "center",
    alignItems: "center",
    backgroundColor: "rgba(15, 42, 74, 0.35)",
    padding: 20,
  },
  scanWindow: {
    width: 240,
    height: 240,
    borderRadius: 16,
    borderWidth: 3,
    borderColor: "#38BDF8",
    backgroundColor: "transparent",
  },
  overlayHint: {
    color: COLORS.white,
    marginTop: 18,
    fontSize: 13.5,
    fontWeight: "600",
    textAlign: "center",
  },
  permCard: {
    margin: 20,
    backgroundColor: COLORS.white,
    borderRadius: RADIUS.lg,
    padding: 24,
    alignItems: "center",
    borderWidth: 1,
    borderColor: COLORS.border,
  },
  permTitle: { fontSize: 17, fontWeight: "800", color: COLORS.navy, marginTop: 10, textAlign: "center" },
  permDesc: {
    fontSize: 13.5,
    color: COLORS.textMuted,
    textAlign: "center",
    marginTop: 8,
    marginBottom: 16,
    lineHeight: 20,
  },
  manualWrap: { padding: 16 },
  manualCard: {
    backgroundColor: COLORS.white,
    borderRadius: RADIUS.lg,
    padding: 18,
    borderWidth: 1,
    borderColor: COLORS.border,
  },
  manualInput: {
    borderWidth: 1,
    borderColor: COLORS.border,
    borderRadius: RADIUS.sm,
    padding: 12,
    height: 140,
    textAlignVertical: "top",
    fontFamily: "monospace",
    fontSize: 12.5,
    color: COLORS.text,
    marginBottom: 12,
  },
  primaryBtn: {
    backgroundColor: COLORS.navy,
    paddingVertical: 13,
    borderRadius: RADIUS.sm,
    alignItems: "center",
    width: "100%",
    marginTop: 10,
  },
  primaryBtnText: { color: COLORS.white, fontSize: 14.5, fontWeight: "700" },
  secondaryBtn: {
    backgroundColor: COLORS.accentSoft,
    paddingVertical: 11,
    borderRadius: RADIUS.sm,
    alignItems: "center",
    width: "100%",
    marginTop: 10,
  },
  secondaryBtnText: { color: COLORS.accent, fontSize: 13.5, fontWeight: "700" },
  modalBackdropCenter: {
    flex: 1,
    backgroundColor: "rgba(15,23,42,0.65)",
    justifyContent: "center",
    alignItems: "center",
    padding: 20,
  },
  resultCard: {
    backgroundColor: COLORS.white,
    borderRadius: RADIUS.lg,
    padding: 22,
    width: "100%",
    maxWidth: 360,
    alignItems: "center",
  },
  resultIconWrap: {
    width: 68,
    height: 68,
    borderRadius: 34,
    justifyContent: "center",
    alignItems: "center",
    marginBottom: 12,
  },
  resultTitle: { fontSize: 17, fontWeight: "800", color: COLORS.navy, textAlign: "center" },
  resultMsg: {
    fontSize: 13.5,
    color: COLORS.text,
    textAlign: "center",
    marginTop: 8,
    lineHeight: 20,
  },
  txBox: {
    marginTop: 10,
    padding: 8,
    backgroundColor: COLORS.bg,
    borderRadius: RADIUS.sm,
    fontSize: 11,
    fontFamily: "monospace",
    color: COLORS.textMuted,
    width: "100%",
  },
});
