import React, { useState } from 'react';
import { ArrowUpRight, Pause, Play, RotateCcw, AlertTriangle, ShieldCheck, XCircle } from 'lucide-react';
import { Button } from '../common/Button';
import { ConfirmDialog } from '../common/ConfirmDialog';
import { Deployment } from '../../types/deployment';
import { useAuth } from '../../context/AuthContext';
import { isLiveMode } from '../../utils/dataSource';

interface DeploymentActionsProps {
  deployment: Deployment;
  onPromote: () => void | Promise<any>;
  onPause: (reason?: string) => void | Promise<any>;
  onRollback: (reason?: string) => void | Promise<any>;
  onAbort?: () => void | Promise<any>;
}

export const DeploymentActions: React.FC<DeploymentActionsProps> = ({
  deployment,
  onPromote,
  onPause,
  onRollback,
  onAbort,
}) => {
  const { user, hasRole } = useAuth();
  const isLive = isLiveMode();

  // Backend RBAC: privileged = ADMIN, PLATFORM_ENGINEER, SRE
  const isPrivileged = !isLive || hasRole(['ADMIN', 'PLATFORM_ENGINEER', 'SRE']);
  const deliveryProviderAvailable = deployment.providerStatus === 'LIVE_VERIFIED' && Boolean(deployment.rolloutName);
  const telemetryAvailable = deployment.telemetryStatus === 'LIVE_VERIFIED';

  const [showPauseDialog, setShowPauseDialog] = useState(false);
  const [showRollbackDialog, setShowRollbackDialog] = useState(false);
  const [showPromoteDialog, setShowPromoteDialog] = useState(false);
  const [showAbortDialog, setShowAbortDialog] = useState(false);

  const [pauseReason, setPauseReason] = useState('Telemetry threshold approaching limit.');
  const [rollbackReason, setRollbackReason] = useState('Error rate exceeded production threshold.');

  const isPaused = deployment.status === 'PAUSED';
  const isRolledBack = deployment.status === 'ROLLED_BACK';
  const isPromoted = deployment.status === 'PROMOTED' || deployment.currentTrafficPercentage === 100;

  return (
    <>
      <div className="bg-white border border-slate-200/80 rounded-card p-4 sm:p-5 shadow-card space-y-3">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between border-b border-slate-100 pb-3 gap-2">
          <span className="text-xs font-semibold uppercase tracking-wider text-slate-500 font-mono">
            Deployment Control Room Actions
          </span>
          <span className="text-[11px] font-mono text-slate-500">
            Operator: <strong className="text-slate-800">{user?.name || 'Unknown user'}</strong>{user?.role ? ` (${user.role})` : ''}
          </span>
        </div>

        {!isPrivileged && (
          <div className="p-2.5 bg-amber-50 border border-amber-200 rounded text-[11px] font-mono text-amber-900">
            Viewing in Read-Only mode: Your role ({user?.role}) does not have rollout control permissions. Requires ADMIN, PLATFORM_ENGINEER, or SRE.
          </div>
        )}
        {!deliveryProviderAvailable && <div className="p-2.5 bg-amber-50 border border-amber-200 rounded text-[11px] font-mono text-amber-900">
          Rollout controls are unavailable: no live, verified Argo Rollout is associated with this deployment.
        </div>}

        <div className="flex flex-wrap items-center gap-2.5">
          {/* Promote Action */}
          <Button
            variant="primary"
            size="sm"
            icon={<ArrowUpRight size={14} />}
            disabled={!deliveryProviderAvailable || !telemetryAvailable || !isPrivileged || isRolledBack || isPromoted}
            onClick={() => setShowPromoteDialog(true)}
            title={!telemetryAvailable ? 'Live Prometheus telemetry is required for health-dependent promotion' : !isPrivileged ? 'Requires ADMIN, PLATFORM_ENGINEER, or SRE' : undefined}
          >
            {isPaused ? 'Resume & Promote Stage' : 'Promote Next Stage'}
          </Button>

          {/* Pause Action */}
          {!isPaused ? (
            <Button
              variant="secondary"
              size="sm"
              icon={<Pause size={14} />}
              disabled={!deliveryProviderAvailable || !isPrivileged || isRolledBack || isPromoted}
              onClick={() => setShowPauseDialog(true)}
              title={!isPrivileged ? 'Requires ADMIN, PLATFORM_ENGINEER, or SRE' : undefined}
            >
              Pause Rollout
            </Button>
          ) : (
            <Button
              variant="secondary"
              size="sm"
              icon={<Play size={14} />}
              disabled={!deliveryProviderAvailable || !isPrivileged || isRolledBack || isPromoted}
              onClick={onPromote}
              title={!isPrivileged ? 'Requires ADMIN, PLATFORM_ENGINEER, or SRE' : undefined}
            >
              Resume Progression
            </Button>
          )}

          {/* Rollback Action */}
          <Button
            variant="danger"
            size="sm"
            icon={<RotateCcw size={14} />}
            disabled={!deliveryProviderAvailable || !deployment.previousImage || !isPrivileged || isRolledBack}
            onClick={() => setShowRollbackDialog(true)}
            title={!isPrivileged ? 'Requires ADMIN, PLATFORM_ENGINEER, or SRE' : undefined}
          >
            Execute Rollback
          </Button>

          {/* Abort Action */}
          <Button
            variant="ghost"
            size="sm"
            icon={<XCircle size={14} />}
            disabled={!deliveryProviderAvailable || !isPrivileged || isRolledBack || isPromoted}
            onClick={() => setShowAbortDialog(true)}
            className="text-slate-600 hover:text-slate-900 ml-auto"
            title={!isPrivileged ? 'Requires ADMIN, PLATFORM_ENGINEER, or SRE' : undefined}
          >
            Abort
          </Button>
        </div>
      </div>

      {/* Pause Confirmation Dialog */}
      <ConfirmDialog
        isOpen={showPauseDialog}
        onClose={() => setShowPauseDialog(false)}
        onConfirm={() => {
          onPause(pauseReason);
          setShowPauseDialog(false);
        }}
        title={`Pause ${deployment.serviceName} (${deployment.version}) rollout?`}
        description={
          <div className="space-y-3">
            <p>
              Holding traffic at current stage ({deployment.currentTrafficPercentage}%). Progression will be halted immediately.
            </p>
            <div>
              <label className="text-[11px] font-semibold text-slate-700 block mb-1">
                Pause Reason:
              </label>
              <input
                type="text"
                value={pauseReason}
                onChange={e => setPauseReason(e.target.value)}
                className="w-full bg-white border border-slate-300 rounded px-2.5 py-1.5 text-xs text-slate-900"
              />
            </div>
          </div>
        }
        confirmLabel="Pause Deployment"
        variant="warning"
      />

      {/* Rollback Confirmation Dialog */}
      <ConfirmDialog
        isOpen={showRollbackDialog}
        onClose={() => setShowRollbackDialog(false)}
        onConfirm={() => {
          onRollback(rollbackReason);
          setShowRollbackDialog(false);
        }}
        title={`Rollback ${deployment.serviceName} to ${deployment.previousVersion}?`}
        description={
          <div className="space-y-3">
            <div className="p-2.5 bg-rose-50 border border-rose-200 rounded text-xs text-rose-900 space-y-1">
              <div className="flex justify-between font-mono">
                <span>Current revision:</span>
                <span className="font-bold">{deployment.version}</span>
              </div>
              <div className="flex justify-between font-mono">
                <span>Target rollback revision:</span>
                <span className="font-bold text-emerald-700">{deployment.previousVersion} (Known Good)</span>
              </div>
            </div>
            <div>
              <label className="text-[11px] font-semibold text-slate-700 block mb-1">
                Rollback Reason:
              </label>
              <input
                type="text"
                value={rollbackReason}
                onChange={e => setRollbackReason(e.target.value)}
                className="w-full bg-white border border-slate-300 rounded px-2.5 py-1.5 text-xs text-slate-900"
              />
            </div>
          </div>
        }
        confirmLabel="Rollback Deployment"
        variant="danger"
      />

      {/* Promote Confirmation Dialog */}
      <ConfirmDialog
        isOpen={showPromoteDialog}
        onClose={() => setShowPromoteDialog(false)}
        onConfirm={() => {
          onPromote();
          setShowPromoteDialog(false);
        }}
        title={`Promote ${deployment.serviceName} traffic to next canary stage?`}
        description="Verification signals have passed. Promoting will increase live user traffic exposure to the next configured policy stage."
        confirmLabel="Advance Canary Stage"
        variant="primary"
      />

      {/* Abort Confirmation Dialog */}
      <ConfirmDialog
        isOpen={showAbortDialog}
        onClose={() => setShowAbortDialog(false)}
        onConfirm={() => {
          onAbort?.();
          setShowAbortDialog(false);
        }}
        title="Abort and discard this rollout?"
        description="Argo Rollouts will abort the active update and return the workload to its stable ReplicaSet. Traffic routing depends on the configured router."
        confirmLabel="Abort Rollout"
        variant="danger"
      />
    </>
  );
};
