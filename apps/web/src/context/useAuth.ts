import type { LoginInput, SignupInput, UserDto } from '@krikbuzz/shared';
import { createContext, useContext } from 'react';

export interface AuthContextValue {
  user: UserDto | null;
  token: string | null;
  isAuthenticated: boolean;
  login: (input: LoginInput) => Promise<UserDto>;
  signup: (input: SignupInput) => Promise<UserDto>;
  logout: () => void;
}

export const AuthContext = createContext<AuthContextValue | null>(null);

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error('useAuth must be used inside AuthProvider');
  }
  return ctx;
}
