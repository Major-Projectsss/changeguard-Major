import { useState, useEffect, useCallback } from 'react';
import { Service } from '../types/service';
import { servicesService, ListServicesParams, ServiceSyncResult } from '../services/services.service';
import { isLiveMode } from '../utils/dataSource';

export function useServices(params?: ListServicesParams) {
  const [services, setServices] = useState<Service[]>([]);
  const [loading, setLoading] = useState<boolean>(true);
  const [error, setError] = useState<Error | null>(null);

  const fetchServices = useCallback(async () => {
    try {
      setLoading(true);
      setError(null);
      const data = await servicesService.getServices(params);
      setServices(data || []);
    } catch (err: unknown) {
      console.error('[useServices] Failed to fetch services from API:', err);
      setError(err instanceof Error ? err : new Error(String(err)));
      setServices([]);
    } finally {
      setLoading(false);
    }
  }, [params?.tier, params?.health, params?.environment]);

  useEffect(() => {
    fetchServices();

    const handleModeChange = () => {
      fetchServices();
    };

    window.addEventListener('cg:data-source-change', handleModeChange);
    return () => {
      window.removeEventListener('cg:data-source-change', handleModeChange);
    };
  }, [fetchServices]);

  const syncServices = useCallback(async (): Promise<ServiceSyncResult> => {
    const result = await servicesService.syncServices();
    if (isLiveMode()) {
      await fetchServices();
    }
    return result;
  }, [fetchServices]);

  return {
    services,
    loading,
    error,
    refetch: fetchServices,
    syncServices,
  };
}

export function useService(id: string) {
  const [service, setService] = useState<Service | undefined>(undefined);
  const [loading, setLoading] = useState<boolean>(Boolean(id));
  const [error, setError] = useState<Error | null>(null);

  const fetchService = useCallback(async () => {
    if (!id) {
      setService(undefined);
      setLoading(false);
      return;
    }

    try {
      setLoading(true);
      setError(null);
      const data = await servicesService.getServiceById(id);
      setService(data);
    } catch (err: unknown) {
      console.error(`[useService] Failed to fetch service ${id}:`, err);
      setError(err instanceof Error ? err : new Error(String(err)));
      setService(undefined);
    } finally {
      setLoading(false);
    }
  }, [id]);

  useEffect(() => {
    fetchService();

    const handleModeChange = () => {
      fetchService();
    };

    window.addEventListener('cg:data-source-change', handleModeChange);
    return () => {
      window.removeEventListener('cg:data-source-change', handleModeChange);
    };
  }, [fetchService]);

  return {
    service,
    loading,
    error,
    refetch: fetchService,
  };
}