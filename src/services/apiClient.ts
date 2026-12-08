export interface ApiErrorPayload {
  message?: string;
  error?: {
    message?: string;
    code?: string;
    requestId?: string;
    details?: unknown;
  } | string;
  statusCode?: number;
  [key: string]: any;
}

export class ApiError extends Error {
  public status: number;
  public code: string;
  public requestId?: string;
  public details?: unknown;

  constructor(message: string, status: number, code = 'HTTP_ERROR', requestId?: string, details?: unknown) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
    this.requestId = requestId;
    this.details = details;
  }
}

export interface RequestOptions extends RequestInit {
  raw?: boolean;
  params?: Record<string, any>;
}

const getApiBaseUrl = (): string => {
  try {
    if (typeof import.meta !== 'undefined' && (import.meta as any).env) {
      const env = (import.meta as any).env;
      if (env.VITE_API_BASE_URL) return env.VITE_API_BASE_URL;
      if (env.VITE_API_URL) return env.VITE_API_URL;
    }
  } catch {
    // import.meta not available
  }
  if (typeof process !== 'undefined' && process.env) {
    if (process.env.VITE_API_BASE_URL) return process.env.VITE_API_BASE_URL;
    if (process.env.VITE_API_URL) return process.env.VITE_API_URL;
  }
  return 'http://localhost:3000/api/v1';
};

const API_BASE_URL = getApiBaseUrl().replace(/\/+$/, '');

type UnauthorizedHandler = () => void;

class ApiClient {
  private token: string | null = null;
  private unauthorizedHandlers: Set<UnauthorizedHandler> = new Set();
  private inFlightGetRequests: Map<string, Promise<any>> = new Map();

  constructor() {
    if (typeof localStorage !== 'undefined') {
      this.token = localStorage.getItem('cg_token');
    }
  }

  public setToken(token: string | null) {
    this.token = token;
    if (typeof localStorage !== 'undefined') {
      if (token) {
        localStorage.setItem('cg_token', token);
      } else {
        localStorage.removeItem('cg_token');
      }
    }
  }

  public getToken(): string | null {
    if (this.token) return this.token;
    if (typeof localStorage !== 'undefined') {
      const stored = localStorage.getItem('cg_token');
      this.token = stored;
      return stored;
    }
    return null;
  }

  public onUnauthorized(handler: UnauthorizedHandler): () => void {
    this.unauthorizedHandlers.add(handler);
    return () => this.unauthorizedHandlers.delete(handler);
  }

  private notifyUnauthorized() {
    this.setToken(null);
    for (const handler of this.unauthorizedHandlers) {
      try {
        handler();
      } catch (err) {
        console.error('[ApiClient] Error in unauthorized handler:', err);
      }
    }
  }

  public async request<T>(endpoint: string, options: RequestOptions = {}): Promise<T> {
    const isGet = !options.method || options.method.toUpperCase() === 'GET';
    const cleanEndpoint = endpoint.startsWith('/') ? endpoint : `/${endpoint}`;
    let url = `${API_BASE_URL}${cleanEndpoint}`;
    if (options.params) {
      const sp = new URLSearchParams();
      for (const [k, v] of Object.entries(options.params)) {
        if (v !== undefined && v !== null && v !== '') {
          sp.append(k, String(v));
        }
      }
      const qs = sp.toString();
      if (qs) {
        url += (url.includes('?') ? '&' : '?') + qs;
      }
    }

    // Request deduplication for concurrent identical in-flight GET requests
    const cacheKey = isGet ? `${url}:${JSON.stringify(options.headers || {})}` : null;
    if (cacheKey && this.inFlightGetRequests.has(cacheKey)) {
      return this.inFlightGetRequests.get(cacheKey) as Promise<T>;
    }

    const execute = async (): Promise<T> => {
      const headers = new Headers(options.headers || {});

      const hasBody = options.body !== undefined && options.body !== null;

      if (
        hasBody &&
        !headers.has('Content-Type') &&
        !(options.body instanceof FormData)
      ) {
        headers.set('Content-Type', 'application/json');
      }

      const currentToken = this.getToken();
      if (currentToken && !headers.has('Authorization')) {
        headers.set('Authorization', `Bearer ${currentToken}`);
      }

      let response: Response;
      try {
        response = await fetch(url, {
          ...options,
          headers,
        });
      } catch (networkError) {
        throw new ApiError(
          `Unable to connect to ChangeGuard API at ${API_BASE_URL}. Ensure the backend server is running.`,
          0,
          'NETWORK_ERROR'
        );
      }

      // Handle 401 Unauthorized
      if (response.status === 401) {
        this.notifyUnauthorized();
        let errorMessage = 'Session expired or invalid credentials';
        try {
          const errPayload = await response.json();
          const errObj = typeof errPayload?.error === 'object' && errPayload.error !== null ? errPayload.error : null;
          errorMessage = errObj?.message || (typeof errPayload?.error === 'string' ? errPayload.error : errorMessage);
        } catch {
          // Non-JSON 401
        }
        throw new ApiError(errorMessage, 401, 'UNAUTHORIZED');
      }

      if (!response.ok) {
        let errorPayload: ApiErrorPayload | null = null;
        try {
          errorPayload = await response.json();
        } catch {
          // Fallback for non-JSON errors
        }

        const errObj = typeof errorPayload?.error === 'object' && errorPayload.error !== null ? errorPayload.error : null;
        const errorMessage =
          errObj?.message ||
          (typeof errorPayload?.error === 'string' ? errorPayload.error : null) ||
          errorPayload?.message ||
          `HTTP ${response.status}: ${response.statusText}`;

        const code = errObj?.code || (response.status === 403 ? 'FORBIDDEN' : 'HTTP_ERROR');
        throw new ApiError(errorMessage, response.status, code, errObj?.requestId, errObj?.details);
      }

      if (response.status === 204) {
        return {} as T;
      }

      const json = await response.json();

      // Return raw payload if requested
      if (options.raw) {
        return json as T;
      }

      // Special case: Do not unwrap login responses ({ token, user })
      if (cleanEndpoint.startsWith('/auth/login') || cleanEndpoint.startsWith('/auth/sso/callback')) {
        return json as T;
      }

      // Handle backend response envelopes: if { data: ... } exists, unwrap json.data
      if (json && typeof json === 'object' && 'data' in json) {
        return json.data as T;
      }

      return json as T;
    };

    if (cacheKey) {
      const promise = execute().finally(() => {
        this.inFlightGetRequests.delete(cacheKey);
      });
      this.inFlightGetRequests.set(cacheKey, promise);
      return promise;
    }

    return execute();
  }

  public get<T>(endpoint: string, options?: RequestOptions): Promise<T> {
    return this.request<T>(endpoint, { ...options, method: 'GET' });
  }

  public post<T>(endpoint: string, body?: unknown, options?: RequestOptions): Promise<T> {
    return this.request<T>(endpoint, {
      ...options,
      method: 'POST',
      body: body !== undefined ? (typeof body === 'string' ? body : JSON.stringify(body)) : '{}',
    });
  }

  public patch<T>(endpoint: string, body?: unknown, options?: RequestOptions): Promise<T> {
    return this.request<T>(endpoint, {
      ...options,
      method: 'PATCH',
      body: body !== undefined ? (typeof body === 'string' ? body : JSON.stringify(body)) : '{}',
    });
  }

  public put<T>(endpoint: string, body?: unknown, options?: RequestOptions): Promise<T> {
    return this.request<T>(endpoint, {
      ...options,
      method: 'PUT',
      body: body !== undefined ? (typeof body === 'string' ? body : JSON.stringify(body)) : '{}',
    });
  }

  public delete<T>(endpoint: string, options?: RequestOptions): Promise<T> {
    return this.request<T>(endpoint, { ...options, method: 'DELETE' });
  }
}

export const apiClient = new ApiClient();
