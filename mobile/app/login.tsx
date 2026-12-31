import React, { useEffect, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  KeyboardAvoidingView,
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { useAuth } from "../src/context/AuthContext";
import { getApiBaseUrl, getEnvApiUrl, setApiBaseUrlOverride } from "../src/services/api";
import { COLORS, RADIUS } from "../src/constants/theme";

export default function LoginScreen() {
  const { login } = useAuth();
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [showPwd, setShowPwd] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  const [showApiConfig, setShowApiConfig] = useState(false);
  const [apiUrlInput, setApiUrlInput] = useState("");
  const [activeApiUrl, setActiveApiUrl] = useState("");

  useEffect(() => {
    (async () => {
      const current = await getApiBaseUrl();
      setActiveApiUrl(current);
      setApiUrlInput(current);
    })();
  }, []);

  async function handleLogin() {
    if (!username.trim() || !password) {
      Alert.alert("Thiếu thông tin", "Vui lòng nhập Mã sinh viên / Email và Mật khẩu.");
      return;
    }
    setSubmitting(true);
    try {
      await login(username, password);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : "Đăng nhập thất bại";
      Alert.alert("Đăng nhập thất bại", msg);
    } finally {
      setSubmitting(false);
    }
  }

  async function handleSaveApiUrl() {
    await setApiBaseUrlOverride(apiUrlInput);
    const updated = await getApiBaseUrl();
    setActiveApiUrl(updated);
    setApiUrlInput(updated);
    Alert.alert("Đã lưu cấu hình API", updated || "Đã khôi phục mặc định từ EXPO_PUBLIC_API_URL.");
  }

  return (
    <KeyboardAvoidingView
      style={styles.root}
      behavior={Platform.OS === "ios" ? "padding" : undefined}
    >
      <ScrollView contentContainerStyle={styles.scroll} keyboardShouldPersistTaps="handled">
        <View style={styles.hero}>
          <View style={styles.logoCircle}>
            <Ionicons name="school" size={38} color={COLORS.white} />
          </View>
          <Text style={styles.brandTitle}>ICTU MARKETPLACE</Text>
          <Text style={styles.brandSub}>Ví Token, Tiện ích & Chợ Sinh viên Blockchain</Text>
        </View>

        <View style={styles.card}>
          <Text style={styles.cardTitle}>Đăng nhập hệ thống</Text>
          <Text style={styles.hintText}>
            Sinh viên lần đầu dùng nhập Mã SV (VD: dtc235180001) hoặc email @ictu.edu.vn cùng mật khẩu được cấp.
          </Text>

          <Text style={styles.label}>Mã sinh viên / Email</Text>
          <TextInput
            style={styles.input}
            placeholder="dtc235180001 hoặc merchant@ictu.edu.vn"
            placeholderTextColor={COLORS.textMuted}
            autoCapitalize="none"
            autoCorrect={false}
            value={username}
            onChangeText={setUsername}
          />

          <Text style={styles.label}>Mật khẩu</Text>
          <View style={styles.pwdWrap}>
            <TextInput
              style={[styles.input, styles.pwdInput]}
              placeholder="Nhập mật khẩu"
              placeholderTextColor={COLORS.textMuted}
              secureTextEntry={!showPwd}
              value={password}
              onChangeText={setPassword}
            />
            <TouchableOpacity style={styles.eyeBtn} onPress={() => setShowPwd((v) => !v)}>
              <Ionicons
                name={showPwd ? "eye-off-outline" : "eye-outline"}
                size={20}
                color={COLORS.textMuted}
              />
            </TouchableOpacity>
          </View>

          <TouchableOpacity
            style={[styles.loginBtn, submitting && styles.btnDisabled]}
            onPress={handleLogin}
            disabled={submitting}
          >
            {submitting ? (
              <ActivityIndicator color={COLORS.white} />
            ) : (
              <Text style={styles.loginBtnText}>Đăng nhập</Text>
            )}
          </TouchableOpacity>

          <TouchableOpacity
            style={styles.apiToggle}
            onPress={() => setShowApiConfig((v) => !v)}
          >
            <Ionicons name="settings-outline" size={16} color={COLORS.accent} />
            <Text style={styles.apiToggleText}>
              {showApiConfig ? "Ẩn cấu hình API LAN" : "Cấu hình API URL (Test LAN)"}
            </Text>
          </TouchableOpacity>

          {showApiConfig && (
            <View style={styles.apiBox}>
              <Text style={styles.apiCurrent}>
                Đang dùng: {activeApiUrl || "(chưa đặt EXPO_PUBLIC_API_URL)"}
              </Text>
              <TextInput
                style={styles.input}
                placeholder="http://192.168.1.x:3000/api"
                placeholderTextColor={COLORS.textMuted}
                autoCapitalize="none"
                autoCorrect={false}
                value={apiUrlInput}
                onChangeText={setApiUrlInput}
              />
              <View style={styles.apiRow}>
                <TouchableOpacity style={styles.smallBtnPrimary} onPress={handleSaveApiUrl}>
                  <Text style={styles.smallBtnPrimaryText}>Lưu URL</Text>
                </TouchableOpacity>
                <TouchableOpacity
                  style={styles.smallBtnSecondary}
                  onPress={async () => {
                    await setApiBaseUrlOverride("");
                    const envUrl = getEnvApiUrl();
                    setActiveApiUrl(envUrl);
                    setApiUrlInput(envUrl);
                  }}
                >
                  <Text style={styles.smallBtnSecondaryText}>Mặc định .env</Text>
                </TouchableOpacity>
              </View>
            </View>
          )}
        </View>
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: COLORS.navy },
  scroll: { flexGrow: 1, justifyContent: "center", padding: 20 },
  hero: { alignItems: "center", marginBottom: 24 },
  logoCircle: {
    width: 72,
    height: 72,
    borderRadius: 36,
    backgroundColor: COLORS.accent,
    justifyContent: "center",
    alignItems: "center",
    marginBottom: 12,
  },
  brandTitle: { fontSize: 22, fontWeight: "800", color: COLORS.white, letterSpacing: 0.8 },
  brandSub: { fontSize: 13, color: "#CBD5E1", marginTop: 4, textAlign: "center" },
  card: {
    backgroundColor: COLORS.card,
    borderRadius: RADIUS.lg,
    padding: 20,
    shadowColor: "#000",
    shadowOpacity: 0.12,
    shadowRadius: 12,
    elevation: 4,
  },
  cardTitle: { fontSize: 18, fontWeight: "700", color: COLORS.navy, marginBottom: 6 },
  hintText: { fontSize: 12.5, color: COLORS.textMuted, marginBottom: 16, lineHeight: 18 },
  label: { fontSize: 13, fontWeight: "600", color: COLORS.text, marginBottom: 6, marginTop: 8 },
  input: {
    borderWidth: 1,
    borderColor: COLORS.border,
    borderRadius: RADIUS.sm,
    paddingHorizontal: 12,
    paddingVertical: 11,
    fontSize: 14,
    color: COLORS.text,
    backgroundColor: COLORS.white,
  },
  pwdWrap: { position: "relative" },
  pwdInput: { paddingRight: 44 },
  eyeBtn: { position: "absolute", right: 12, top: 12 },
  loginBtn: {
    backgroundColor: COLORS.navy,
    borderRadius: RADIUS.sm,
    paddingVertical: 13,
    alignItems: "center",
    marginTop: 18,
  },
  btnDisabled: { opacity: 0.65 },
  loginBtnText: { color: COLORS.white, fontSize: 15, fontWeight: "700" },
  apiToggle: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 6,
    marginTop: 16,
    paddingVertical: 4,
  },
  apiToggleText: { color: COLORS.accent, fontSize: 13, fontWeight: "600" },
  apiBox: {
    marginTop: 10,
    padding: 12,
    borderRadius: RADIUS.sm,
    backgroundColor: COLORS.bg,
    borderWidth: 1,
    borderColor: COLORS.border,
  },
  apiCurrent: { fontSize: 12, color: COLORS.textMuted, marginBottom: 8 },
  apiRow: { flexDirection: "row", gap: 8, marginTop: 10 },
  smallBtnPrimary: {
    flex: 1,
    backgroundColor: COLORS.accent,
    paddingVertical: 9,
    borderRadius: RADIUS.sm,
    alignItems: "center",
  },
  smallBtnPrimaryText: { color: COLORS.white, fontSize: 13, fontWeight: "600" },
  smallBtnSecondary: {
    flex: 1,
    backgroundColor: COLORS.white,
    borderWidth: 1,
    borderColor: COLORS.border,
    paddingVertical: 9,
    borderRadius: RADIUS.sm,
    alignItems: "center",
  },
  smallBtnSecondaryText: { color: COLORS.text, fontSize: 13, fontWeight: "600" },
});
