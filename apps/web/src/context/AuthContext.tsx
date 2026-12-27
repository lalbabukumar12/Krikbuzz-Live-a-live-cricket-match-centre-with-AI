import type { LoginInput, SignupInput, UserDto } from '@krikbuzz/shared';
import {
  useCallback,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react';
import { apiClient, setUnauthorizedHandler } from '../lib/api';
import { AuthContext, type AuthContextValue } from './useAuth';

const TOKEN_KEY = 'krikbuzz_token';
const USER_KEY = 'krikbuzz_user';

function readStoredAuth(): { token: string | null; user: UserDto | null } {
  try {
    const token = localStorage.getItem(TOKEN_KEY);
    const rawUser = localStorage.getItem(USER_KEY);
    if (!token || !rawUser) {
      return { token: null, user: null };
    }
    const parsedUser = JSON.parse(rawUser) as UserDto;
    return { token, user: parsedUser };
  } catch {
    return { token: null, user: null };
  }
}

function storeUser(nextUser: UserDto): void {
  try {
    localStorage.setItem(USER_KEY, JSON.stringify(nextUser));
  } catch {
    // Ignore storage quota errors
  }
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const initial = useMemo(() => readStoredAuth(), []);
  const [token, setToken] = useState<string | null>(initial.token);
  const [user, setUser] = useState<UserDto | null>(initial.user);

  const persistSession = useCallback((nextToken: string, nextUser: UserDto) => {
    setToken(nextToken);
    setUser(nextUser);
    try {
      localStorage.setItem(TOKEN_KEY, nextToken);
      localStorage.setItem(USER_KEY, JSON.stringify(nextUser));
    } catch {
      // Ignore storage quota errors
    }
  }, []);

  const logout = useCallback(() => {
    setToken(null);
    setUser(null);
    try {
      localStorage.removeItem(TOKEN_KEY);
      localStorage.removeItem(USER_KEY);
    } catch {
      // Ignore storage errors
    }
  }, []);

  useEffect(() => {
    setUnauthorizedHandler(logout);
    return () => {
      setUnauthorizedHandler(null);
    };
  }, [logout]);

  const refreshUser = useCallback(async (): Promise<UserDto | null> => {
    if (!token) {
      return null;
    }
    try {
      const res = await apiClient.me();
      setUser(res.user);
      storeUser(res.user);
      return res.user;
    } catch {
      return null;
    }
  }, [token]);

  // Revalidate the cached session against the server so role changes or
  // deleted accounts are reflected without waiting for the token to expire.
  useEffect(() => {
    if (!token) {
      return;
    }
    let cancelled = false;
    void apiClient
      .me()
      .then((res) => {
        if (cancelled) {
          return;
        }
        setUser(res.user);
        storeUser(res.user);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [token]);

  const login = useCallback(
    async (input: LoginInput): Promise<UserDto> => {
      const res = await apiClient.login(input);
      persistSession(res.token, res.user);
      return res.user;
    },
    [persistSession],
  );

  const adminLogin = useCallback(
    async (input: LoginInput): Promise<UserDto> => {
      const res = await apiClient.adminLogin(input);
      persistSession(res.token, res.user);
      return res.user;
    },
    [persistSession],
  );

  const signup = useCallback(
    async (input: SignupInput): Promise<UserDto> => {
      const res = await apiClient.signup(input);
      persistSession(res.token, res.user);
      return res.user;
    },
    [persistSession],
  );

  const value = useMemo<AuthContextValue>(
    () => ({
      user,
      token,
      isAuthenticated: Boolean(token && user),
      isAdmin: user?.role === 'admin',
      login,
      adminLogin,
      signup,
      refreshUser,
      logout,
    }),
    [user, token, login, adminLogin, signup, refreshUser, logout],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}
