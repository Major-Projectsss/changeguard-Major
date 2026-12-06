import { useState, useEffect, useCallback } from 'react';
import { User, UserRole } from '../types/auth';
import { teamService, InviteMemberPayload } from '../services/team.service';
import { isLiveMode } from '../utils/dataSource';

export function useTeam() {
  const live = isLiveMode();

  const [members, setMembers] = useState<User[]>([]);
  const [loading, setLoading] = useState<boolean>(true);
  const [error, setError] = useState<Error | null>(null);

  const fetchMembers = useCallback(async () => {
    try {
      setLoading(true);
      setError(null);
      const data = await teamService.listMembers();
      setMembers(data || []);
    } catch (err: unknown) {
      console.error('[useTeam] Failed to fetch team members:', err);
      setError(err instanceof Error ? err : new Error(String(err)));
      if (isLiveMode()) {
        setMembers([]);
      }
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchMembers();

    const handleModeChange = () => {
      fetchMembers();
    };

    window.addEventListener('cg:data-source-change', handleModeChange);
    return () => {
      window.removeEventListener('cg:data-source-change', handleModeChange);
    };
  }, [fetchMembers]);

  const inviteMember = useCallback(async (payload: InviteMemberPayload): Promise<User> => {
    const created = await teamService.inviteMember(payload);
    setMembers(prev => [...prev, created]);
    return created;
  }, []);

  const updateMemberRole = useCallback(async (userId: string, role: UserRole): Promise<User> => {
    const updated = await teamService.updateMemberRole(userId, role);
    setMembers(prev => prev.map(m => (m.id === userId ? updated : m)));
    return updated;
  }, []);

  const removeMember = useCallback(async (userId: string): Promise<void> => {
    await teamService.removeMember(userId);
    setMembers(prev => prev.filter(m => m.id !== userId));
  }, []);

  return {
    members,
    loading: live ? loading : false,
    error,
    refetch: fetchMembers,
    inviteMember,
    updateMemberRole,
    removeMember,
  };
}
