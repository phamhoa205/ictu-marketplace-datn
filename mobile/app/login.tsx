import React, { useEffect, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  Image,
  KeyboardAvoidingView,
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  TurboModuleRegistry,
  View,
} from "react-native";
import Constants, { ExecutionEnvironment } from "expo-constants";
import * as Linking from "expo-linking";
import * as WebBrowser from "expo-web-browser";
import { Ionicons } from "@expo/vector-icons";
import { useAuth } from "../src/context/AuthContext";
import { ApiError, getApiBaseUrl, getEnvApiUrl, setApiBaseUrlOverride } from "../src/services/api";
import { COLORS, RADIUS } from "../src/constants/theme";

WebBrowser.maybeCompleteAuthSession();

const DEFAULT_GOOGLE_WEB_CLIENT_ID =
  "1028946700644-f8ktn81rrvpthcnbefskcboh1t5r56fi.apps.googleusercontent.com";
const DEFAULT_GOOGLE_REDIRECT_URI =
  "https://ictu-marketplace-datn-web.vercel.app/mobile-auth-callback.html";

interface GoogleSignInModule {
  GoogleSignin: {
    configure: (options: { webClientId?: string; offlineAccess?: boolean }) => void;
    hasPlayServices: (options?: { showPlayServicesUpdateDialog?: boolean }) => Promise<boolean>;
    signOut: () => Promise<unknown>;
    signIn: () => Promise<{
      type?: string;
      idToken?: string | null;
      data?: { idToken?: string | null } | null;
    }>;
    getTokens: () => Promise<{ idToken?: string; accessToken?: string }>;
  };
  statusCodes?: {
    SIGN_IN_CANCELLED?: string;
    IN_PROGRESS?: string;
    PLAY_SERVICES_NOT_AVAILABLE?: string;
  };
}

function isExpoGoRuntime(): boolean {
  const appOwnership = (Constants as { appOwnership?: string | null }).appOwnership;
  return (
    Constants.executionEnvironment === ExecutionEnvironment.StoreClient ||
    appOwnership === "expo"
  );
}

function loadGoogleSignInModule(): GoogleSignInModule | null {
  // Never require native module inside Expo Go or when RNGoogleSignin TurboModule is absent
  if (isExpoGoRuntime()) {
    return null;
  }
  try {
    const nativeMod = TurboModuleRegistry.get("RNGoogleSignin");
    if (!nativeMod) {
      return null;
    }
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const mod = require("@react-native-google-signin/google-signin") as GoogleSignInModule;
    if (!mod || !mod.GoogleSignin || typeof mod.GoogleSignin.signIn !== "function") {
      return null;
    }
    return mod;
  } catch {
    return null;
  }
}

function generateRandomNonce(length = 24): string {
  const chars = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789";
  let out = "";
  for (let i = 0; i < length; i++) {
    out += chars.charAt(Math.floor(Math.random() * chars.length));
  }
  return out;
}

function encodeBase64Url(input: string): string {
  const table = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";
  const utf8 = unescape(encodeURIComponent(input));
  let output = "";
  for (let i = 0; i < utf8.length; i += 3) {
    const b0 = utf8.charCodeAt(i);
    const hasB1 = i + 1 < utf8.length;
    const hasB2 = i + 2 < utf8.length;
    const b1 = hasB1 ? utf8.charCodeAt(i + 1) : 0;
    const b2 = hasB2 ? utf8.charCodeAt(i + 2) : 0;

    output += table[b0 >> 2];
    output += table[((b0 & 3) << 4) | (b1 >> 4)];
    if (hasB1) output += table[((b1 & 15) << 2) | (b2 >> 6)];
    if (hasB2) output += table[b2 & 63];
  }
  return output;
}

function parseCallbackParams(url: string): Record<string, string> {
  const result: Record<string, string> = {};
  const hashIndex = url.indexOf("#");
  const queryIndex = url.indexOf("?");

  const extract = (raw: string) => {
    if (!raw) return;
    const pairs = raw.split("&");
    for (const pair of pairs) {
      if (!pair) continue;
      const eq = pair.indexOf("=");
      const k = eq >= 0 ? decodeURIComponent(pair.slice(0, eq)) : decodeURIComponent(pair);
      const v = eq >= 0 ? decodeURIComponent(pair.slice(eq + 1).replace(/\+/g, " ")) : "";
      if (k) result[k] = v;
    }
  };

  if (queryIndex >= 0) {
    const queryEnd = hashIndex >= 0 && hashIndex > queryIndex ? hashIndex : url.length;
    extract(url.slice(queryIndex + 1, queryEnd));
  }
  if (hashIndex >= 0) {
    extract(url.slice(hashIndex + 1));
  }
  return result;
}

export default function LoginScreen() {
  const { login, loginWithGoogle } = useAuth();
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [showPwd, setShowPwd] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [googleLoading, setGoogleLoading] = useState(false);

  const [showApiConfig, setShowApiConfig] = useState(false);
  const [apiUrlInput, setApiUrlInput] = useState("");
  const [activeApiUrl, setActiveApiUrl] = useState("");

  useEffect(() => {
    (async () => {
      const current = await getApiBaseUrl();
      setActiveApiUrl(current);
      setApiUrlInput(current);
    })();

    const webClientId = (
      process.env.EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID || DEFAULT_GOOGLE_WEB_CLIENT_ID
    ).trim();
    const googleMod = loadGoogleSignInModule();
    if (googleMod && webClientId) {
      try {
        googleMod.GoogleSignin.configure({
          webClientId,
          offlineAccess: false,
        });
      } catch {
        // Ignore configure error in unsupported runtimes
      }
    }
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

  async function handleWebBrowserGoogleLogin(webClientId: string) {
    const redirectUri = (
      process.env.EXPO_PUBLIC_GOOGLE_REDIRECT_URI || DEFAULT_GOOGLE_REDIRECT_URI
    ).trim();
    const returnUrl = Linking.createURL("auth-callback");
    const nonce = generateRandomNonce(24);
    const state = encodeBase64Url(JSON.stringify({ r: returnUrl, n: nonce }));

    const queryParts = [
      `client_id=${encodeURIComponent(webClientId)}`,
      `redirect_uri=${encodeURIComponent(redirectUri)}`,
      `response_type=${encodeURIComponent("id_token token")}`,
      `scope=${encodeURIComponent("openid email profile")}`,
      `prompt=${encodeURIComponent("select_account")}`,
      `nonce=${encodeURIComponent(nonce)}`,
      `state=${encodeURIComponent(state)}`,
    ];
    const authUrl = `https://accounts.google.com/o/oauth2/v2/auth?${queryParts.join("&")}`;

    const result = await WebBrowser.openAuthSessionAsync(authUrl, returnUrl);
    if (result.type !== "success" || !result.url) {
      return;
    }

    const params = parseCallbackParams(result.url);
    if (params.error) {
      if (params.error === "access_denied") {
        return;
      }
      Alert.alert(
        "Đăng nhập Google thất bại",
        params.error_description || `Google trả về lỗi: ${params.error}`
      );
      return;
    }

    if (params.nonce && params.nonce !== nonce) {
      Alert.alert(
        "Đăng nhập Google thất bại",
        "Mã xác thực phiên (nonce) không khớp. Vui lòng thử lại."
      );
      return;
    }

    const idToken = params.id_token || "";
    const accessToken = params.access_token || "";
    if (!idToken && !accessToken) {
      Alert.alert(
        "Đăng nhập Google thất bại",
        "Không nhận được mã xác thực từ Google. Vui lòng thử lại."
      );
      return;
    }

    await loginWithGoogle(idToken ? { credential: idToken } : { access_token: accessToken });
  }

  async function handleGoogleLogin() {
    const webClientId = (
      process.env.EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID || DEFAULT_GOOGLE_WEB_CLIENT_ID
    ).trim();
    const googleMod = loadGoogleSignInModule();

    setGoogleLoading(true);
    try {
      // Fallback to in-app OAuth browser flow when running in Expo Go
      if (!googleMod) {
        await handleWebBrowserGoogleLogin(webClientId);
        return;
      }

      const { GoogleSignin } = googleMod;
      GoogleSignin.configure({
        webClientId,
        offlineAccess: false,
      });

      await GoogleSignin.hasPlayServices({ showPlayServicesUpdateDialog: true });
      await GoogleSignin.signOut().catch(() => {});

      const signInRes = await GoogleSignin.signIn();
      if (signInRes && signInRes.type === "cancelled") {
        return;
      }

      let idToken = signInRes?.data?.idToken || signInRes?.idToken || "";
      let accessToken = "";

      if (!idToken) {
        const tokens = await GoogleSignin.getTokens().catch(() => null);
        idToken = tokens?.idToken || "";
        accessToken = tokens?.accessToken || "";
      }

      if (!idToken && !accessToken) {
        Alert.alert(
          "Đăng nhập Google thất bại",
          "Không nhận được mã xác thực (ID Token / Access Token) từ Google."
        );
        return;
      }

      await loginWithGoogle(idToken ? { credential: idToken } : { access_token: accessToken });
    } catch (err: unknown) {
      if (err instanceof ApiError) {
        Alert.alert("Đăng nhập Google thất bại", err.message);
        return;
      }

      const errorObj = err as { code?: string | number; message?: string };
      const codeStr = errorObj?.code !== undefined ? String(errorObj.code) : "";
      const rawMessage = errorObj?.message || "";
      const codes = googleMod?.statusCodes;

      if (
        (codes?.SIGN_IN_CANCELLED && codeStr === String(codes.SIGN_IN_CANCELLED)) ||
        codeStr === "SIGN_IN_CANCELLED" ||
        codeStr === "12501"
      ) {
        return;
      }

      if (
        (codes?.IN_PROGRESS && codeStr === String(codes.IN_PROGRESS)) ||
        codeStr === "IN_PROGRESS"
      ) {
        Alert.alert("Đang xử lý", "Phiên đăng nhập Google đang được thực hiện, vui lòng chờ.");
        return;
      }

      if (
        (codes?.PLAY_SERVICES_NOT_AVAILABLE &&
          codeStr === String(codes.PLAY_SERVICES_NOT_AVAILABLE)) ||
        codeStr === "PLAY_SERVICES_NOT_AVAILABLE"
      ) {
        Alert.alert(
          "Thiếu Google Play Services",
          "Thiết bị chưa cài đặt hoặc cần cập nhật Google Play Services để đăng nhập bằng Google."
        );
        return;
      }

      if (
        codeStr === "10" ||
        codeStr === "DEVELOPER_ERROR" ||
        rawMessage.toUpperCase().includes("DEVELOPER_ERROR")
      ) {
        Alert.alert(
          "Lỗi cấu hình Google Sign-In (Mã 10)",
          "DEVELOPER_ERROR: Vui lòng kiểm tra lại mã SHA-1 của EAS Keystore và Google Client ID trong Google Cloud Console."
        );
        return;
      }

      Alert.alert(
        "Đăng nhập Google thất bại",
        rawMessage || "Không thể xác thực tài khoản Google. Vui lòng thử lại."
      );
    } finally {
      setGoogleLoading(false);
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
          <Image
            source={require("../assets/icon.png")}
            style={styles.logoImage}
            resizeMode="cover"
          />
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
            style={[styles.loginBtn, (submitting || googleLoading) && styles.btnDisabled]}
            onPress={handleLogin}
            disabled={submitting || googleLoading}
          >
            {submitting ? (
              <ActivityIndicator color={COLORS.white} />
            ) : (
              <Text style={styles.loginBtnText}>Đăng nhập</Text>
            )}
          </TouchableOpacity>

          <View style={styles.dividerRow}>
            <View style={styles.dividerLine} />
            <Text style={styles.dividerText}>Hoặc</Text>
            <View style={styles.dividerLine} />
          </View>

          <TouchableOpacity
            style={[styles.googleBtn, (submitting || googleLoading) && styles.btnDisabled]}
            onPress={handleGoogleLogin}
            disabled={submitting || googleLoading}
            activeOpacity={0.8}
          >
            {googleLoading ? (
              <ActivityIndicator color={COLORS.navy} />
            ) : (
              <>
                <Ionicons name="logo-google" size={18} color="#DB4437" />
                <Text style={styles.googleBtnText}>Đăng nhập bằng Google (@ictu.edu.vn)</Text>
              </>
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
  logoImage: {
    width: 84,
    height: 84,
    borderRadius: 20,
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
  dividerRow: {
    flexDirection: "row",
    alignItems: "center",
    marginVertical: 14,
    gap: 10,
  },
  dividerLine: {
    flex: 1,
    height: 1,
    backgroundColor: COLORS.border,
  },
  dividerText: {
    fontSize: 12.5,
    color: COLORS.textMuted,
    fontWeight: "600",
  },
  googleBtn: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 10,
    backgroundColor: COLORS.white,
    borderWidth: 1,
    borderColor: COLORS.border,
    borderRadius: RADIUS.sm,
    paddingVertical: 12,
    paddingHorizontal: 14,
  },
  googleBtnText: {
    color: COLORS.navy,
    fontSize: 14,
    fontWeight: "700",
  },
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
