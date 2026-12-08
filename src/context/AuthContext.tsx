import React, { createContext, useContext, useState, useEffect, ReactNode, useCallback } from 'react';
import { User, LoginResult, UserRole } from '../types/auth';
import { apiClient, ApiError } from '../services/apiClient';

interface AuthContextType {
  user: User | null;
  token: string | null;
  isAuthenticated: boolean;
  isLoading: boolean;
  error: string | null;
  login: (email: string, password?: string) => Promise<User>;
  logout: () => Promise<void>;
  clearError: () => void;
  hasRole: (roles: UserRole | UserRole[]) => boolean;
}

const AuthContext = createContext<AuthContextType | undefined>(undefined);

export const AuthProvider: React.FC<{ children: ReactNode }> = ({ children }) => {
  const [user, setUser] = useState<User | null>(() => {
    if (typeof localStorage !== 'undefined') {
      const savedUser = localStorage.getItem('cg_user');
      if (savedUser) {
        try {
          return JSON.parse(savedUser);
        } catch {
          // ignore parse error
        }
      }
    }
    return null;
  });

  const [token, setToken] = useState<string | null>(() => apiClient.getToken());

  const [isLoading, setIsLoading] = useState<boolean>(!!apiClient.getToken());
  const [error, setError] = useState<string | null>(null);

  // Synchronize with ApiClient's 401 notifications
  useEffect(() => {
    const unsubscribe = apiClient.onUnauthorized(() => {
      setUser(null);
      setToken(null);
      if (typeof localStorage !== 'undefined') {
        localStorage.removeItem('cg_user');
      }
    });

    return () => unsubscribe();
  }, []);

  // Validate session on mount if token exists
  useEffect(() => {
    const currentToken = apiClient.getToken();
    if (!currentToken) {
      setUser(null);
      setIsLoading(false);
      return;
    }

    let isMounted = true;
    apiClient
      .get<{ data: User; permissions?: string[] }>('/auth/me')
      .then(res => {
        if (!isMounted) return;
        const validUser = (res as any).data || (res as any);
        if (validUser && validUser.id) {
          setUser(validUser);
          if (typeof localStorage !== 'undefined') {
            localStorage.setItem('cg_user', JSON.stringify(validUser));
          }
        }
      })
      .catch(err => {
        if (!isMounted) return;
        if (err instanceof ApiError && (err.status === 401 || err.status === 404)) {
          apiClient.setToken(null);
          setToken(null);
          setUser(null);
          if (typeof localStorage !== 'undefined') {
            localStorage.removeItem('cg_user');
          }
        }
        console.warn('[AuthContext] Session verification notice:', (err as Error).message);
      })
      .finally(() => {
        if (isMounted) setIsLoading(false);
      });

    return () => {
      isMounted = false;
    };
  }, []);

  const login = async (email: string, password?: string): Promise<User> => {
    setError(null);
    setIsLoading(true);

    try {
      const normalizedEmail = email.trim();
      const res = await apiClient.post<LoginResult>('/auth/login', {
        email: normalizedEmail,
        password,
      });

      if (!res.token || !res.user) {
        throw new Error('Invalid authentication response from server.');
      }

      apiClient.setToken(res.token);
      setToken(res.token);
      setUser(res.user);

      if (typeof localStorage !== 'undefined') {
        localStorage.setItem('cg_user', JSON.stringify(res.user));
      }

      return res.user;
    } catch (err) {
      let msg = 'Failed to sign in. Please verify your credentials.';
      if (err instanceof ApiError) {
        msg =
          Array.isArray(err.details) && err.details.length > 0
            ? `${err.message}: ${err.details.join(', ')}`
            : err.message;
      } else if (err instanceof Error) {
        msg = err.message;
      }
      setError(msg);
      throw err;
    } finally {
      setIsLoading(false);
    }
  };

  const logout = async (): Promise<void> => {
    try {
      if (apiClient.getToken()) {
        await apiClient.post('/auth/logout').catch(() => {
          // ignore network failure on logout
        });
      }
    } finally {
      apiClient.setToken(null);
      setToken(null);
      setUser(null);
      if (typeof localStorage !== 'undefined') {
        localStorage.removeItem('cg_user');
      }
    }
  };

  const clearError = () => setError(null);

  const hasRole = useCallback(
    (roles: UserRole | UserRole[]): boolean => {
      if (!user) return false;
      const roleList = Array.isArray(roles) ? roles : [roles];
      return roleList.includes(user.role);
    },
    [user]
  );

  const isAuthenticated = !!token && !!user;

  return (
    <AuthContext.Provider
      value={{
        user,
        token,
        isAuthenticated,
        isLoading,
        error,
        login,
        logout,
        clearError,
        hasRole,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
};

export const useAuth = () => {
  const context = useContext(AuthContext);
  if (!context) {
    throw new Error('useAuth must be used within an AuthProvider');
  }
  return context;
};