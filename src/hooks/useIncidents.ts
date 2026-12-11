
import { useState, useEffect, useCallback } from 'react';
import { Incident } from '../types/incident';
import {
  incidentsService,
  ListIncidentsParams,
  CreateIncidentPayload,
  UpdateIncidentStatusPayload,
  UpdateIncidentRcaPayload,
} from '../services/incidents.service';

export function useIncidents(params?: ListIncidentsParams) {
  const [incidents, setIncidents] = useState<Incident[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<Error | null>(null);

  const fetchIncidents = useCallback(async () => {
    try {
      setLoading(true);
      setError(null);

      const data = await incidentsService.getIncidents(params);
      setIncidents(data || []);
    } catch (err: unknown) {
      console.error('[useIncidents] Failed to fetch incidents:', err);
      setError(err instanceof Error ? err : new Error(String(err)));
      setIncidents([]);
    } finally {
      setLoading(false);
    }
  }, [params?.severity, params?.status]);

  useEffect(() => {
    void fetchIncidents();

    window.addEventListener('cg:data-source-change', fetchIncidents);

    return () => {
      window.removeEventListener('cg:data-source-change', fetchIncidents);
    };
  }, [fetchIncidents]);

  const createIncident = useCallback(
    async (payload: CreateIncidentPayload): Promise<Incident> => {
      const created = await incidentsService.createIncident(payload);
      setIncidents(prev => [created, ...prev]);
      return created;
    },
    []
  );

  return {
    incidents,
    loading,
    error,
    refetch: fetchIncidents,
    createIncident,
  };
}

export function useIncident(id: string) {
  const [incident, setIncident] = useState<Incident | undefined>();
  const [loading, setLoading] = useState(Boolean(id));
  const [error, setError] = useState<Error | null>(null);

  const fetchIncident = useCallback(async () => {
    if (!id) {
      setIncident(undefined);
      setLoading(false);
      return;
    }

    try {
      setLoading(true);
      setError(null);

      const data = await incidentsService.getIncidentById(id);
      setIncident(data);
    } catch (err: unknown) {
      console.error(`[useIncident] Failed to fetch incident ${id}:`, err);
      setError(err instanceof Error ? err : new Error(String(err)));
      setIncident(undefined);
    } finally {
      setLoading(false);
    }
  }, [id]);

  useEffect(() => {
    void fetchIncident();

    window.addEventListener('cg:data-source-change', fetchIncident);

    return () => {
      window.removeEventListener('cg:data-source-change', fetchIncident);
    };
  }, [fetchIncident]);

  const updateStatus = useCallback(
    async (payload: UpdateIncidentStatusPayload): Promise<Incident | undefined> => {
      if (!id) return undefined;

      const updated = await incidentsService.updateStatus(id, payload);
      setIncident(updated);
      return updated;
    },
    [id]
  );

  const updateRca = useCallback(
    async (payload: UpdateIncidentRcaPayload): Promise<Incident | undefined> => {
      if (!id) return undefined;

      const updated = await incidentsService.updateRca(id, payload);
      setIncident(updated);
      return updated;
    },
    [id]
  );

  return {
    incident,
    loading,
    error,
    refetch: fetchIncident,
    updateStatus,
    updateRca,
  };
}
