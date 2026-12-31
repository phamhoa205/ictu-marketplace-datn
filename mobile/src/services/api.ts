import * as SecureStore from "expo-secure-store";

const TOKEN_KEY = "ictu_jwt_token";
const API_URL_OVERRIDE_KEY = "ictu_api_url_override";

export class ApiError extends Error {
  status: number;
  data: Record<string, unknown>;

  constructor(status: number, message: string, data: Record<string, unknown> = {}) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.data = data;
  }
}

let unauthorizedHandler: (() => void) | null = null;

export function registerUnauthorizedHandler(handler: () => void) {
  unauthorizedHandler = handler;
}

export async function getStoredToken(): Promise<string | null> {
  try {
    return await SecureStore.getItemAsync(TOKEN_KEY);
  } catch {
    return null;
  }
}

export async function saveStoredToken(token: string): Promise<void> {
  await SecureStore.setItemAsync(TOKEN_KEY, token);
}

export async function clearStoredToken(): Promise<void> {
  try {
    await SecureStore.deleteItemAsync(TOKEN_KEY);
  } catch {
    // ignore cleanup errors
  }
}

export function getEnvApiUrl(): string {
  return (process.env.EXPO_PUBLIC_API_URL || "").trim().replace(/\/+$/, "");
}

export function getExplorerBaseUrl(): string {
  return (process.env.EXPO_PUBLIC_IBN_EXPLORER_URL || "https://explorer.ibn.ictu.edu.vn").replace(
    /\/+$/,
    ""
  );
}

export async function getApiBaseUrl(): Promise<string> {
  try {
    const override = await SecureStore.getItemAsync(API_URL_OVERRIDE_KEY);
    if (override && override.trim().length > 0) {
      return override.trim().replace(/\/+$/, "");
    }
  } catch {
    // fall through to env
  }
  return getEnvApiUrl();
}

export async function setApiBaseUrlOverride(url: string): Promise<void> {
  const clean = url.trim().replace(/\/+$/, "");
  if (!clean) {
    await SecureStore.deleteItemAsync(API_URL_OVERRIDE_KEY);
  } else {
    await SecureStore.setItemAsync(API_URL_OVERRIDE_KEY, clean);
  }
}

interface RequestOptions {
  method?: "GET" | "POST" | "PUT" | "PATCH" | "DELETE";
  body?: unknown;
  skipAuth?: boolean;
}

export async function apiRequest<T = unknown>(
  endpoint: string,
  options: RequestOptions = {}
): Promise<T> {
  const baseUrl = await getApiBaseUrl();
  if (!baseUrl) {
    throw new ApiError(
      0,
      "Chưa cấu hình địa chỉ máy chủ API (EXPO_PUBLIC_API_URL). Hãy thiết lập trong .env hoặc mục Cấu hình API ở màn Đăng nhập."
    );
  }

  const headers: Record<string, string> = {
    Accept: "application/json",
  };

  if (options.body !== undefined) {
    headers["Content-Type"] = "application/json";
  }

  if (!options.skipAuth) {
    const token = await getStoredToken();
    if (token) {
      headers.Authorization = `Bearer ${token}`;
    }
  }

  const path = endpoint.startsWith("/") ? endpoint : `/${endpoint}`;
  let response: Response;

  try {
    response = await fetch(`${baseUrl}${path}`, {
      method: options.method || "GET",
      headers,
      body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
    });
  } catch (networkErr: unknown) {
    const msg = networkErr instanceof Error ? networkErr.message : "Lỗi mạng";
    throw new ApiError(
      0,
      `Không thể kết nối tới máy chủ (${baseUrl}). Kiểm tra Wi-Fi LAN và Backend.\nChi tiết: ${msg}`
    );
  }

  let data: Record<string, unknown> = {};
  const rawText = await response.text();
  if (rawText) {
    try {
      data = JSON.parse(rawText);
    } catch {
      data = { raw: rawText };
    }
  }

  if (!response.ok) {
    const serverMsg =
      (typeof data.error === "string" && data.error) ||
      (typeof data.message === "string" && data.message) ||
      `Yêu cầu thất bại (HTTP ${response.status})`;

    if (response.status === 401) {
      await clearStoredToken();
      if (unauthorizedHandler && !options.skipAuth) {
        unauthorizedHandler();
      }
      throw new ApiError(401, serverMsg, data);
    }

    if (response.status === 403) {
      throw new ApiError(403, serverMsg, data);
    }

    if (response.status === 409) {
      const usedAt = typeof data.used_at === "string" ? `\nThời điểm sử dụng trước: ${data.used_at}` : "";
      throw new ApiError(409, `${serverMsg}${usedAt}`, data);
    }

    if (response.status === 502 || response.status === 504) {
      const hint =
        response.status === 504
          ? "Mạng Blockchain phản hồi chậm (Timeout 504). Giao dịch an toàn, bạn có thể thử lại."
          : "Lỗi ghi nhận giao dịch lên Blockchain (502). Hệ thống đã tự động hoàn tác trạng thái.";
      throw new ApiError(response.status, `${serverMsg}\n${hint}`, data);
    }

    throw new ApiError(response.status, serverMsg, data);
  }

  return data as T;
}
