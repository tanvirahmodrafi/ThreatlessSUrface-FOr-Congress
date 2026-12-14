import * as React from "react";
import { useLocation, useNavigate } from "react-router";
import {
  login as apiLogin,
  getMe,
  logout as apiLogout,
  changePassword as apiChangePassword,
  refreshToken,
  type ProductUser,
} from "@/lib/api/auth";

export type User = ProductUser;

interface AuthContextValue {
  user: User | null;
  isAuthenticated: boolean;
  isLoading: boolean;
  mustChangePassword: boolean;
  login: (email: string, password: string) => Promise<void>;
  logout: () => void;
  /** Changes the signed-in user's password and clears a pending must-change. */
  changePassword: (currentPassword: string, newPassword: string) => Promise<void>;
}

const AuthContext = React.createContext<AuthContextValue | undefined>(undefined);

// Signed-out only: a signed-in user here is sent home.
const GUEST_PATHS = ["/login"];

// Open to everyone, signed in or not: the public docs page gates itself on the
// admin-set visibility window, not on sign-in.
function isOpenPath(pathname: string) {
  return pathname === "/docs" || pathname.startsWith("/docs/");
}

const TOKEN_REFRESH_MS = 30 * 60 * 1000;

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = React.useState<User | null>(null);
  const [token, setToken] = React.useState<string | null>(null);
  const [isLoading, setIsLoading] = React.useState(true);
  const [mustChangePassword, setMustChangePassword] = React.useState(false);
  const navigate = useNavigate();
  const { pathname } = useLocation();

  const DISABLE_AUTH =
    import.meta.env.DEV && import.meta.env.VITE_DISABLE_LOGIN === "true";

  const isAuthenticated = DISABLE_AUTH || !!token;

  React.useEffect(() => {
    let cancelled = false;

    const checkSession = async () => {
      try {
        const storedToken = localStorage.getItem("tango_token");
        if (!storedToken) return;

        setToken(storedToken);

        const me = await getMe();
        if (cancelled) return;

        setUser(me);
        if (me.must_change_password) {
          setMustChangePassword(true);
        }
      } catch {
        localStorage.removeItem("tango_token");
        setToken(null);
        setUser(null);
      } finally {
        if (!cancelled) setIsLoading(false);
      }
    };

    checkSession();
    return () => {
      cancelled = true;
    };
  }, []);

  React.useEffect(() => {
    if (!token) return;

    const interval = setInterval(async () => {
      try {
        const res = await refreshToken();
        localStorage.setItem("tango_token", res.token);
        setToken(res.token);
      } catch {
        // Refresh failed; token may have expired. The next API call will
        // trigger a 401 and redirect to login.
      }
    }, TOKEN_REFRESH_MS);

    return () => clearInterval(interval);
  }, [token]);

  React.useEffect(() => {
    if (isLoading) return;
    if (DISABLE_AUTH) return;

    if (isOpenPath(pathname)) return;
    const isPublicPath = GUEST_PATHS.includes(pathname);

    if (!isAuthenticated && !isPublicPath) {
      navigate("/login", { replace: true });
    } else if (isAuthenticated && isPublicPath) {
      navigate("/", { replace: true });
    }
  }, [isAuthenticated, isLoading, pathname, navigate, DISABLE_AUTH]);

  const login = React.useCallback(
    async (email: string, password: string) => {
      const result = await apiLogin(email, password);
      localStorage.removeItem("tango_force_logged_out");
      localStorage.setItem("tango_token", result.token);
      setToken(result.token);

      if (result.must_change_password) {
        setMustChangePassword(true);
      }

      const me = await getMe();
      setUser(me);

      navigate("/", { replace: true });
    },
    [navigate]
  );

  const logout = React.useCallback(async () => {
    await apiLogout();
    localStorage.removeItem("tango_token");
    localStorage.removeItem("tango_force_logged_out");
    setToken(null);
    setUser(null);
    setMustChangePassword(false);
    navigate("/login", { replace: true });
  }, [navigate]);

  const changePassword = React.useCallback(
    async (currentPassword: string, newPassword: string) => {
      await apiChangePassword(currentPassword, newPassword);
      setMustChangePassword(false);
      // The engine revokes the token the change was made with and sends no new
      // one, so sign in again with the new password to stay signed in.
      const email = user?.email;
      try {
        if (!email) throw new Error("No signed-in user");
        const result = await apiLogin(email, newPassword);
        localStorage.setItem("tango_token", result.token);
        setToken(result.token);
        setUser(await getMe());
      } catch {
        // The password did change; signing in again is all that is left.
        localStorage.removeItem("tango_token");
        setToken(null);
        setUser(null);
        navigate("/login", { replace: true });
      }
    },
    [user?.email, navigate]
  );

  React.useEffect(() => {
    if (!isLoading && DISABLE_AUTH && !user) {
      setUser({
        uuid: "guest",
        email: "guest@tango.local",
        username: "guest",
        role: "super_admin",
        org_uuid: "00000000-0000-0000-0000-000000000001",
        status: "active",
        must_change_password: false,
        last_login_at: null,
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      });
    }
  }, [isLoading, DISABLE_AUTH, user]);

  return (
    <AuthContext.Provider
      value={{
        user,
        isAuthenticated,
        isLoading,
        mustChangePassword,
        login,
        logout,
        changePassword,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const context = React.useContext(AuthContext);
  if (context === undefined) {
    throw new Error("useAuth must be used within an AuthProvider");
  }
  return context;
}
