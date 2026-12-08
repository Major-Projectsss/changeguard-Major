import { useState, useEffect, useCallback } from 'react';
import { User, UserRole } from '../types/auth';
import { teamService, InviteMemberPayload, InvitationSummary } from '../services/team.service';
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

  const inviteMember = useCallback(async (payload: InviteMemberPayload): Promise<InvitationSummary | User> => {
    const result = await teamService.inviteMember(payload);
    if (isLiveMode()) {
      await fetchMembers();
    } else if ('isActive' in result) {
      setMembers(prev => [...prev, result]);
    }
    return result;
  }, [fetchMembers]);

  const resendInvitation = useCallback(async (invitationId: string): Promise<InvitationSummary> => {
    const result = await teamService.resendInvitation(invitationId);
    if (isLiveMode()) {
      await fetchMembers();
    }
    return result;
  }, [fetchMembers]);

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
    resendInvitation,
    updateMemberRole,
    removeMember,
  };
}
