import { useState, useEffect, useCallback } from 'react';
import { useSimulation } from '../context/SimulationContext';
import { Incident } from '../types/incident';
import {
  incidentsService,
  ListIncidentsParams,
  CreateIncidentPayload,
  UpdateIncidentStatusPayload,
  UpdateIncidentRcaPayload,
} from '../services/incidents.service';
import { isLiveMode } from '../utils/dataSource';

export function useIncidents(params?: ListIncidentsParams) {
  const simulation = useSimulation();
  const live = isLiveMode();

  const [liveIncidents, setLiveIncidents] = useState<Incident[]>([]);
  const [createdDemoIncidents, setCreatedDemoIncidents] = useState<Incident[]>([]);
  const [loading, setLoading] = useState<boolean>(live);
  const [error, setError] = useState<Error | null>(null);

  const fetchIncidents = useCallback(async () => {
    if (!isLiveMode()) {
      setLoading(false);
      setError(null);
      return;
    }

    try {
      setLoading(true);
      setError(null);
      const data = await incidentsService.getIncidents(params);
      setLiveIncidents(data || []);
    } catch (err: unknown) {
      console.error('[useIncidents] Failed to fetch incidents from API:', err);
      setError(err instanceof Error ? err : new Error(String(err)));
      setLiveIncidents([]);
    } finally {
      setLoading(false);
    }
  }, [params?.severity, params?.status]);

  useEffect(() => {
    fetchIncidents();

    const handleModeChange = () => {
      fetchIncidents();
    };

    window.addEventListener('cg:data-source-change', handleModeChange);
    return () => {
      window.removeEventListener('cg:data-source-change', handleModeChange);
    };
  }, [fetchIncidents]);

  const createIncident = useCallback(
    async (payload: CreateIncidentPayload): Promise<Incident> => {
      const created = await incidentsService.createIncident(payload);
      if (isLiveMode()) {
        setLiveIncidents(prev => [created, ...prev]);
      } else {
        setCreatedDemoIncidents(prev => [created, ...prev]);
      }
      return created;
    },
    []
  );

  if (!live) {
    return {
      incidents: [...createdDemoIncidents, ...simulation.incidents],
      loading: false,
      error: null,
      refetch: () => Promise.resolve(),
      createIncident,
    };
  }

  return {
    incidents: liveIncidents,
    loading,
    error,
    refetch: fetchIncidents,
    createIncident,
  };
}

export function useIncident(id: string) {
  const simulation = useSimulation();
  const live = isLiveMode();

  const [liveIncident, setLiveIncident] = useState<Incident | undefined>(undefined);
  const [demoOverride, setDemoOverride] = useState<Incident | undefined>(undefined);
  const [loading, setLoading] = useState<boolean>(live);
  const [error, setError] = useState<Error | null>(null);

  const fetchIncident = useCallback(async () => {
    if (!id) return;

    if (!isLiveMode()) {
      setLoading(false);
      setError(null);
      return;
    }

    try {
      setLoading(true);
      setError(null);
      const data = await incidentsService.getIncidentById(id);
      setLiveIncident(data);
    } catch (err: unknown) {
      console.error(`[useIncident] Failed to fetch incident ${id}:`, err);
      setError(err instanceof Error ? err : new Error(String(err)));
      setLiveIncident(undefined);
    } finally {
      setLoading(false);
    }
  }, [id]);

  useEffect(() => {
    fetchIncident();

    const handleModeChange = () => {
      fetchIncident();
    };

    window.addEventListener('cg:data-source-change', handleModeChange);
    return () => {
      window.removeEventListener('cg:data-source-change', handleModeChange);
    };
  }, [fetchIncident]);

  const updateStatus = useCallback(
    async (payload: UpdateIncidentStatusPayload): Promise<Incident | undefined> => {
      if (!id) return undefined;
      const updated = await incidentsService.updateStatus(id, payload);
      if (isLiveMode()) {
        setLiveIncident(updated);
      } else {
        setDemoOverride(updated);
      }
      return updated;
    },
    [id]
  );

  const updateRca = useCallback(
    async (payload: UpdateIncidentRcaPayload): Promise<Incident | undefined> => {
      if (!id) return undefined;
      const updated = await incidentsService.updateRca(id, payload);
      if (isLiveMode()) {
        setLiveIncident(updated);
      } else {
        setDemoOverride(updated);
      }
      return updated;
    },
    [id]
  );

  if (!live) {
    const demoFound =
      demoOverride ||
      simulation.incidents.find(
        i =>
          i.id === id ||
          i.code.toLowerCase() === id.toLowerCase() ||
          i.code.toLowerCase() === `inc-${id.toLowerCase()}`
      );
    return {
      incident: demoFound,
      loading: false,
      error: null,
      refetch: () => Promise.resolve(),
      updateStatus,
      updateRca,
    };
  }

  return {
    incident: liveIncident,
    loading,
    error,
    refetch: fetchIncident,
    updateStatus,
    updateRca,
  };
}
