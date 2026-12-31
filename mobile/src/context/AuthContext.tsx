import React, { createContext, useCallback, useContext, useEffect, useState } from "react";
import {
  apiRequest,
  clearStoredToken,
  getStoredToken,
  registerUnauthorizedHandler,
  saveStoredToken,
} from "../services/api";
import type { UserProfile } from "../types";

interface LoginResponse {
  token: string;
  username: string;
  role: UserProfile["role"];
  studentId?: string | null;
  name?: string;
  studentName?: string;
  teacherName?: string;
  wallet?: string | null;
}

export interface GoogleLoginPayload {
  credential?: string;
  access_token?: string;
}

interface AuthContextValue {
  user: UserProfile | null;
  token: string | null;
  loading: boolean;
  login: (username: string, password: string) => Promise<void>;
  loginWithGoogle: (payload: GoogleLoginPayload) => Promise<void>;
  logout: () => Promise<void>;
  refreshMe: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<UserProfile | null>(null);
  const [token, setToken] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  const logout = useCallback(async () => {
    await clearStoredToken();
    setToken(null);
    setUser(null);
  }, []);

  const refreshMe = useCallback(async () => {
    const saved = await getStoredToken();
    if (!saved) {
      setToken(null);
      setUser(null);
      return;
    }
    try {
      const me = await apiRequest<UserProfile>("/auth/me");
      setToken(saved);
      setUser({
        ...me,
        wallet: me.studentDetails?.wallet || me.wallet || null,
      });
    } catch {
      await clearStoredToken();
      setToken(null);
      setUser(null);
    }
  }, []);

  useEffect(() => {
    registerUnauthorizedHandler(() => {
      setToken(null);
      setUser(null);
    });

    (async () => {
      setLoading(true);
      await refreshMe();
      setLoading(false);
    })();
  }, [refreshMe]);

  const login = useCallback(async (username: string, password: string) => {
    const res = await apiRequest<LoginResponse>("/auth/login", {
      method: "POST",
      body: { username: username.trim(), password },
      skipAuth: true,
    });

    await saveStoredToken(res.token);
    setToken(res.token);
    setUser({
      username: res.username,
      role: res.role,
      studentId: res.studentId || null,
      name: res.studentName || res.teacherName || res.name || res.username,
      wallet: res.wallet || null,
    });
  }, []);

  const loginWithGoogle = useCallback(async (payload: GoogleLoginPayload) => {
    const res = await apiRequest<LoginResponse>("/auth/google", {
      method: "POST",
      body: payload,
      skipAuth: true,
    });

    await saveStoredToken(res.token);
    setToken(res.token);
    setUser({
      username: res.username,
      role: res.role,
      studentId: res.studentId || null,
      name: res.studentName || res.teacherName || res.name || res.username,
      wallet: res.wallet || null,
    });
  }, []);

  return (
    <AuthContext.Provider
      value={{ user, token, loading, login, loginWithGoogle, logout, refreshMe }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error("useAuth must be used inside AuthProvider");
  return ctx;
}
