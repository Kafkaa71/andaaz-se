import {
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useState,
} from "react";
import { API_CREDENTIALS, apiUrl } from "../services/api";

export interface AuthUser {
  id: string;
  name: string;
  email: string;
  avatar?: string | null;
  provider?: "local" | "google";
  state?: string | null;
  familyId?: string | null;
  familyRole?: "owner" | "member" | null;
  alexaHandle?: string | null;
}

interface AuthContextValue {
  user: AuthUser | null;
  signed: boolean;
  loading: boolean;
  providers: { google: boolean };
  authError: string | null;
  authModalOpen: boolean;
  openAuthModal: (tab?: "login" | "signup") => void;
  closeAuthModal: () => void;
  authModalTab: "login" | "signup";
  login: (email: string, password: string) => Promise<AuthUser>;
  signup: (name: string, email: string, password: string, state?: string | null) => Promise<AuthUser>;
  updateProfile: (patch: { state?: string | null; name?: string }) => Promise<AuthUser>;
  logout: () => Promise<void>;
  refreshAuth: () => Promise<void>;
  clearAuthError: () => void;
}

const AuthContext = createContext<AuthContextValue | null>(null);

const ERROR_MESSAGES: Record<string, string> = {
  google_not_configured:
    "Google sign-in isn't configured yet. Add GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET to .env.",
  google_denied: "Google sign-in was cancelled or denied.",
  invalid_state: "Google sign-in expired or failed verification. Please try again.",
  token_exchange_failed: "Could not complete Google sign-in. Please try again.",
  profile_fetch_failed: "Could not load your Google profile. Please try again.",
  profile_incomplete: "Google didn't return an email address for this account.",
  oauth_error: "Something went wrong during Google sign-in. Please try again.",
};

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<AuthUser | null>(null);
  const [loading, setLoading] = useState(true);
  const [providers, setProviders] = useState<{ google: boolean }>({ google: false });
  const [authModalOpen, setAuthModalOpen] = useState(false);
  const [authModalTab, setAuthModalTab] = useState<"login" | "signup">("login");
  const [authError, setAuthError] = useState<string | null>(null);

  const refreshAuth = useCallback(async () => {
    try {
      const [meRes, provRes] = await Promise.all([
        fetch(apiUrl("/api/auth/me"), { credentials: API_CREDENTIALS }),
        fetch(apiUrl("/api/auth/providers"), { credentials: API_CREDENTIALS }),
      ]);
      if (meRes.ok) {
        const meData = await meRes.json();
        setUser(meData?.user ?? null);
      } else {
        setUser(null);
      }
      if (provRes.ok) {
        const provData = await provRes.json();
        setProviders({ google: Boolean(provData?.google) });
      }
    } catch {
      setUser(null);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void refreshAuth();
    if (typeof window !== "undefined") {
      const params = new URLSearchParams(window.location.search);
      const errCode = params.get("authError");
      if (errCode) {
        setAuthError(ERROR_MESSAGES[errCode] || "Could not sign in. Please try again.");
        setAuthModalOpen(true);
      }
    }
  }, [refreshAuth]);

  const openAuthModal = useCallback((tab: "login" | "signup" = "login") => {
    setAuthModalTab(tab);
    setAuthError(null);
    setAuthModalOpen(true);
  }, []);

  const closeAuthModal = useCallback(() => {
    setAuthModalOpen(false);
    setAuthError(null);
  }, []);

  const login = useCallback(async (email: string, password: string) => {
    const res = await fetch(apiUrl("/api/auth/login"), {
      method: "POST",
      credentials: API_CREDENTIALS,
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email, password }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(data?.message || "Invalid email or password.");
    }
    setUser(data.user);
    setAuthModalOpen(false);
    setAuthError(null);
    return data.user as AuthUser;
  }, []);

  const signup = useCallback(
    async (name: string, email: string, password: string, state?: string | null) => {
      const res = await fetch(apiUrl("/api/auth/signup"), {
        method: "POST",
        credentials: API_CREDENTIALS,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name,
          email,
          password,
          ...(state ? { state } : {}),
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(data?.message || "Could not create account.");
      }
      setUser(data.user);
      setAuthModalOpen(false);
      setAuthError(null);
      return data.user as AuthUser;
    },
    []
  );

  const updateProfile = useCallback(async (patch: { state?: string | null; name?: string }) => {
    const res = await fetch(apiUrl("/api/me"), {
      method: "PATCH",
      credentials: API_CREDENTIALS,
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(patch),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(data?.message || "Could not update profile.");
    }
    setUser(data.user);
    return data.user as AuthUser;
  }, []);

  const logout = useCallback(async () => {
    await fetch(apiUrl("/api/auth/logout"), {
      method: "POST",
      credentials: API_CREDENTIALS,
    }).catch(() => {});
    setUser(null);
  }, []);

  return (
    <AuthContext.Provider
      value={{
        user,
        signed: Boolean(user),
        loading,
        providers,
        authError,
        authModalOpen,
        authModalTab,
        openAuthModal,
        closeAuthModal,
        login,
        signup,
        updateProfile,
        logout,
        refreshAuth,
        clearAuthError: () => setAuthError(null),
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error("useAuth must be used within AuthProvider");
  return ctx;
}
