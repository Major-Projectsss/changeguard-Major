import React, { createContext, useContext, useState, useEffect, ReactNode, useCallback } from 'react';
import { User, LoginResult, UserRole } from '../types/auth';
import { apiClient, ApiError } from '../services/apiClient';
import { isDemoMode, isLiveMode } from '../utils/dataSource';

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

const DEMO_USER: User = {
  id: 'usr-demo-01',
  organizationId: 'org-acme-primary-01',
  name: 'Alex Morgan',
  email: 'alex.morgan@acme.corp',
  role: 'PLATFORM_ENGINEER',
  isActive: true,
  createdAt: new Date().toISOString(),
  updatedAt: new Date().toISOString(),
};

export const AuthProvider: React.FC<{ children: ReactNode }> = ({ children }) => {
  const [user, setUser] = useState<User | null>(() => {
    if (isDemoMode()) return DEMO_USER;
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

  const [token, setToken] = useState<string | null>(() => {
    if (isDemoMode()) return 'demo_token';
    return apiClient.getToken();
  });

  const [isLoading, setIsLoading] = useState<boolean>(!isDemoMode() && !!apiClient.getToken());
  const [error, setError] = useState<string | null>(null);

  // Synchronize with ApiClient's 401 notifications
  useEffect(() => {
    const unsubscribe = apiClient.onUnauthorized(() => {
      if (isLiveMode()) {
        setUser(null);
        setToken(null);
        if (typeof localStorage !== 'undefined') {
          localStorage.removeItem('cg_user');
        }
      }
    });

    return () => unsubscribe();
  }, []);

  // Synchronize when data source changes (live <-> demo)
  useEffect(() => {
    const handleDataSourceChange = () => {
      if (isDemoMode()) {
        setUser(DEMO_USER);
        setToken('demo_token');
        setIsLoading(false);
      } else {
        const storedToken = apiClient.getToken();
        setToken(storedToken);
        if (typeof localStorage !== 'undefined') {
          const savedUser = localStorage.getItem('cg_user');
          setUser(savedUser ? JSON.parse(savedUser) : null);
        } else {
          setUser(null);
        }
        setIsLoading(false);
      }
    };

    window.addEventListener('cg:data-source-change', handleDataSourceChange);
    return () => window.removeEventListener('cg:data-source-change', handleDataSourceChange);
  }, []);

  // Validate session on mount if token exists in live mode
  useEffect(() => {
    if (isDemoMode()) {
      setIsLoading(false);
      return;
    }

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
        // If /auth/me fails with 401, token is already cleared by onUnauthorized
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
      const res = await apiClient.post<LoginResult>('/auth/login', { email, password });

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
        msg = err.message;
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
      if (isLiveMode() && apiClient.getToken()) {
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

  const isAuthenticated = isDemoMode() ? true : !!token && !!user;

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
