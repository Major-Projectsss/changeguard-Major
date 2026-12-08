import React, { useState } from 'react';
import { UserPlus, AlertCircle, CheckCircle2, RefreshCw, Trash2, X, Mail } from 'lucide-react';
import { useTeam } from '../../hooks/useTeam';
import { useAuth } from '../../context/AuthContext';
import { User, UserRole } from '../../types/auth';
import { ApiError } from '../../services/apiClient';
import { Button } from '../../components/common/Button';
import { Skeleton } from '../../components/common/Skeleton';
import { isLiveMode } from '../../utils/dataSource';

const ROLE_OPTIONS: { value: UserRole; label: string }[] = [
  { value: 'ADMIN', label: 'Admin' },
  { value: 'PLATFORM_ENGINEER', label: 'Platform Engineer' },
  { value: 'SRE', label: 'SRE' },
  { value: 'APPROVER', label: 'Approver' },
  { value: 'DEVELOPER', label: 'Developer' },
];

export const TeamSettings: React.FC = () => {
  const { members, loading, error, refetch, inviteMember, resendInvitation, updateMemberRole, removeMember } = useTeam();
  const { user: currentUser, hasRole } = useAuth();
  const isLive = isLiveMode();
  const isAdmin = !isLive || hasRole(['ADMIN']);

  const [showInvite, setShowInvite] = useState(false);
  const [inviteName, setInviteName] = useState('');
  const [inviteEmail, setInviteEmail] = useState('');
  const [inviteRole, setInviteRole] = useState<UserRole>('DEVELOPER');
  const [submitting, setSubmitting] = useState(false);
  const [resendingId, setResendingId] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [successMessage, setSuccessMessage] = useState<string | null>(null);

  const formatErrorMessage = (err: unknown, fallback: string): string => {
    if (err instanceof ApiError && Array.isArray(err.details) && err.details.length > 0) {
      return `${err.message}: ${err.details.join(', ')}`;
    }
    return err instanceof Error ? err.message : fallback;
  };

  const handleInvite = async (e: React.FormEvent) => {
    e.preventDefault();
    setActionError(null);
    setSuccessMessage(null);
    const trimmedEmail = inviteEmail.trim();
    try {
      setSubmitting(true);
      await inviteMember({
        name: inviteName.trim(),
        email: trimmedEmail,
        role: inviteRole,
      });
      setSuccessMessage(
        isLive
          ? `Invitation sent to ${trimmedEmail}. They have 48 hours to accept and set their password.`
          : `Added ${trimmedEmail} in demo mode.`
      );
      setInviteName('');
      setInviteEmail('');
      setInviteRole('DEVELOPER');
      setShowInvite(false);
    } catch (err: unknown) {
      setActionError(formatErrorMessage(err, 'Failed to invite team member'));
    } finally {
      setSubmitting(false);
    }
  };

  const handleRoleChange = async (userId: string, role: UserRole) => {
    setActionError(null);
    setSuccessMessage(null);
    try {
      await updateMemberRole(userId, role);
    } catch (err: unknown) {
      setActionError(formatErrorMessage(err, 'Failed to update member role'));
    }
  };

  const handleRemove = async (userId: string) => {
    setActionError(null);
    setSuccessMessage(null);
    try {
      await removeMember(userId);
    } catch (err: unknown) {
      setActionError(formatErrorMessage(err, 'Failed to remove member'));
    }
  };

  const handleResend = async (member: User) => {
    setActionError(null);
    setSuccessMessage(null);
    const invId = member.invitationId || member.id;
    try {
      setResendingId(member.id);
      await resendInvitation(invId);
      setSuccessMessage(`Invitation resent to ${member.email}. They have 48 hours to accept and set their password.`);
    } catch (err: unknown) {
      setActionError(formatErrorMessage(err, 'Failed to resend invitation'));
    } finally {
      setResendingId(null);
    }
  };

  const formatDate = (iso?: string): string | null => {
    if (!iso) return null;
    const ms = Date.parse(iso);
    if (Number.isNaN(ms)) return null;
    return new Date(ms).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
  };

  return (
    <div className="space-y-6 text-xs">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h3 className="text-sm font-bold text-slate-900">Team Members &amp; Role-Based Access</h3>
          <p className="text-slate-500 mt-0.5">
            Manage engineering workspace permissions, release signoff authorities, and audit actors.
          </p>
        </div>

        <div className="flex items-center gap-2">
          {isLive && (
            <Button
              variant="outline"
              size="xs"
              onClick={() => refetch()}
              icon={<RefreshCw size={12} className={loading ? 'animate-spin' : ''} />}
            >
              Refresh
            </Button>
          )}
          <Button
            variant="primary"
            size="xs"
            icon={<UserPlus size={13} />}
            disabled={!isAdmin}
            onClick={() => setShowInvite(prev => !prev)}
            title={
              isAdmin
                ? 'Invite engineer'
                : `Role ${currentUser?.role} cannot invite members (requires ADMIN)`
            }
          >
            Invite Engineer
          </Button>
        </div>
      </div>

      {error && (
        <div className="p-4 bg-rose-50 border border-rose-200 rounded-lg flex items-start justify-between gap-3 text-rose-800">
          <div className="flex items-start gap-2.5">
            <AlertCircle size={16} className="text-rose-600 shrink-0 mt-0.5" />
            <div>
              <p className="font-semibold">Failed to load team directory</p>
              <p className="mt-0.5 text-rose-700">{error.message}</p>
            </div>
          </div>
          <Button variant="secondary" size="xs" onClick={() => refetch()}>
            Retry
          </Button>
        </div>
      )}

      {successMessage && (
        <div className="p-3 bg-emerald-50 border border-emerald-200 rounded-lg flex items-center justify-between text-emerald-800">
          <div className="flex items-center gap-2">
            <CheckCircle2 size={15} className="text-emerald-600 shrink-0" />
            <span>{successMessage}</span>
          </div>
          <button onClick={() => setSuccessMessage(null)} className="font-medium hover:underline">
            Dismiss
          </button>
        </div>
      )}

      {actionError && (
        <div className="p-3 bg-rose-50 border border-rose-200 rounded-lg flex items-center justify-between text-rose-800">
          <span>{actionError}</span>
          <button onClick={() => setActionError(null)} className="font-medium hover:underline">
            Dismiss
          </button>
        </div>
      )}

      {showInvite && (
        <form
          onSubmit={handleInvite}
          className="p-4 bg-slate-50 border border-slate-200 rounded-lg space-y-3"
        >
          <div className="flex items-center justify-between">
            <span className="font-semibold text-slate-900">Invite Team Member</span>
            <button type="button" onClick={() => setShowInvite(false)} className="text-slate-400 hover:text-slate-600">
              <X size={14} />
            </button>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <input
              type="text"
              required
              value={inviteName}
              onChange={e => setInviteName(e.target.value)}
              placeholder="Full name"
              className="bg-white border border-slate-300 rounded px-2.5 py-1.5 text-xs"
            />
            <input
              type="email"
              required
              value={inviteEmail}
              onChange={e => setInviteEmail(e.target.value)}
              placeholder="teammate@organization.example"
              className="bg-white border border-slate-300 rounded px-2.5 py-1.5 text-xs"
            />
            <select
              value={inviteRole}
              onChange={e => setInviteRole(e.target.value as UserRole)}
              className="bg-white border border-slate-300 rounded px-2.5 py-1.5 text-xs"
            >
              {ROLE_OPTIONS.map(opt => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </select>
          </div>
          <div className="flex justify-end gap-2">
            <Button type="button" variant="secondary" size="xs" onClick={() => setShowInvite(false)}>
              Cancel
            </Button>
            <Button type="submit" variant="primary" size="xs" loading={submitting}>
              Send Invite
            </Button>
          </div>
        </form>
      )}

      {loading ? (
        <div className="space-y-2">
          {[1, 2, 3, 4].map(i => (
            <Skeleton key={i} className="h-12 w-full rounded-lg" />
          ))}
        </div>
      ) : (
        <div className="border border-slate-200 rounded-lg overflow-hidden">
          <table className="w-full text-left">
            <thead className="bg-slate-50 text-slate-500 font-mono text-[10px] uppercase border-b border-slate-200">
              <tr>
                <th className="py-2.5 px-4">Member</th>
                <th className="py-2.5 px-3">Role</th>
                <th className="py-2.5 px-3">Status</th>
                <th className="py-2.5 px-4 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 text-slate-700">
              {members.map(member => {
                const isSelf = currentUser?.id === member.id;
                const memberStatus = member.status || (member.isActive ? 'ACTIVE' : 'INACTIVE');
                const isPendingOrExpired = memberStatus === 'PENDING' || memberStatus === 'EXPIRED';
                const invitedDate = formatDate(member.invitedAt || member.createdAt);

                const statusStyles =
                  memberStatus === 'ACTIVE'
                    ? { text: 'text-emerald-700', dot: 'bg-emerald-500' }
                    : memberStatus === 'PENDING'
                    ? { text: 'text-amber-700', dot: 'bg-amber-500' }
                    : memberStatus === 'EXPIRED'
                    ? { text: 'text-rose-700', dot: 'bg-rose-500' }
                    : { text: 'text-slate-500', dot: 'bg-slate-400' };

                return (
                  <tr key={member.id} className="hover:bg-slate-50">
                    <td className="py-3 px-4">
                      <div className="font-semibold text-slate-900">
                        {member.name} {isSelf && <span className="text-[10px] font-mono text-brand-600">(you)</span>}
                      </div>
                      <div className="text-[11px] text-slate-400 font-mono">{member.email}</div>
                      {isPendingOrExpired && invitedDate && (
                        <div className="text-[10px] text-slate-400 mt-0.5">
                          Invited {invitedDate}
                        </div>
                      )}
                    </td>
                    <td className="py-3 px-3 font-mono text-[11px] font-medium text-slate-800">
                      <select
                        value={member.role}
                        disabled={!isAdmin || memberStatus === 'EXPIRED'}
                        onChange={e => handleRoleChange(member.id, e.target.value as UserRole)}
                        className="bg-white border border-slate-200 rounded px-2 py-1 text-xs focus:outline-none disabled:opacity-60"
                      >
                        {ROLE_OPTIONS.map(opt => (
                          <option key={opt.value} value={opt.value}>
                            {opt.label}
                          </option>
                        ))}
                      </select>
                    </td>
                    <td className="py-3 px-3">
                      <span className={`inline-flex items-center gap-1.5 text-[11px] font-mono font-medium ${statusStyles.text}`}>
                        <span className={`w-1.5 h-1.5 rounded-full ${statusStyles.dot}`} />
                        {memberStatus}
                      </span>
                    </td>
                    <td className="py-3 px-4 text-right">
                      <div className="inline-flex items-center justify-end gap-1.5">
                        {isLive && isPendingOrExpired && (
                          <Button
                            variant="outline"
                            size="xs"
                            disabled={!isAdmin || resendingId === member.id}
                            loading={resendingId === member.id}
                            onClick={() => handleResend(member)}
                            icon={<Mail size={12} />}
                          >
                            Resend
                          </Button>
                        )}
                        <Button
                          variant="ghost"
                          size="xs"
                          disabled={!isAdmin || isSelf}
                          onClick={() => handleRemove(member.id)}
                          icon={<Trash2 size={12} />}
                          className="text-rose-600 hover:bg-rose-50"
                        >
                          {isPendingOrExpired ? 'Revoke' : 'Remove'}
                        </Button>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
};
