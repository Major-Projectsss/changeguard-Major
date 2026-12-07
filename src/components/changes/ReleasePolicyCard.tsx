import React, { useState } from 'react';
import { ShieldCheck, Check, Edit3, UserCheck, Ban, ArrowRight, Activity, Clock, ShieldAlert } from 'lucide-react';
import { ReleasePolicyRecommendation } from '../../types/change';
import { Button } from '../common/Button';
import { ConfirmDialog } from '../common/ConfirmDialog';
import { cn } from '../../utils/cn';

interface ReleasePolicyCardProps {
  policy: ReleasePolicyRecommendation;
  onApprove: () => void | Promise<any>;
  onReject?: () => void | Promise<any>;
  status: string;
  canApprove?: boolean;
  permissionNotice?: string;
  isApproving?: boolean;
}

export const ReleasePolicyCard: React.FC<ReleasePolicyCardProps> = ({
  policy,
  onApprove,
  onReject,
  status,
  canApprove = true,
  permissionNotice,
  isApproving = false,
}) => {
  const [showBlockDialog, setShowBlockDialog] = useState(false);
  const [showModifyModal, setShowModifyModal] = useState(false);
  const isApproved = status === 'APPROVED';
  const isRejected = status === 'REJECTED' || status === 'POLICY_BLOCKED';
  const isAwaitingSecond = status === 'AWAITING_SECOND_APPROVAL';

  return (
    <>
      <div className="bg-white border border-slate-200/80 rounded-card p-5 shadow-card space-y-5">
        <div className="flex items-center justify-between border-b border-slate-100 pb-3">
          <div className="flex items-center gap-2">
            <ShieldCheck size={16} className="text-brand-600" />
            <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-900 font-mono">
              Recommended Release Policy & Guardrails
            </h3>
          </div>
          <span className="text-xs font-mono font-semibold px-2 py-0.5 bg-blue-50 text-brand-700 border border-blue-200 rounded">
            {policy.strategy} STRATEGY
          </span>
        </div>

        {/* Staged Traffic Progression visual */}
        <div className="space-y-2">
          <span className="text-xs font-semibold text-slate-800 block">
            Automated Staged Traffic Progression
          </span>
          <div className="flex items-center gap-2 overflow-x-auto p-3 bg-slate-50 border border-slate-200/60 rounded-lg">
            {policy.stages.map((stage, idx) => (
              <React.Fragment key={stage}>
                <div className="px-3 py-1.5 bg-white border border-slate-200 rounded text-xs font-mono font-bold text-slate-900 shadow-2xs">
                  {stage}%
                </div>
                {idx < policy.stages.length - 1 && (
                  <span className="text-slate-400 font-mono text-xs">→</span>
                )}
              </React.Fragment>
            ))}
            <div className="ml-auto flex items-center gap-1.5 text-xs text-slate-500 font-mono">
              <Clock size={12} />
              <span>{policy.verificationWindowMinutes}m verification/stage</span>
            </div>
          </div>
        </div>

        {/* Required Signals Gate */}
        <div className="space-y-2">
          <span className="text-xs font-semibold text-slate-800 block">
            Required Health Signals for Automatic Advancement
          </span>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            {policy.requiredSignals.map((sig, idx) => (
              <div
                key={idx}
                className="p-2.5 bg-white border border-slate-200 rounded-lg flex items-center justify-between text-xs"
              >
                <div className="flex items-center gap-2">
                  <Activity size={13} className="text-brand-600" />
                  <span className="font-medium text-slate-800">{sig.name}</span>
                </div>
                <div className="font-mono text-[11px] font-semibold text-slate-700">
                  {sig.operator} {sig.threshold}
                </div>
              </div>
            ))}
          </div>
        </div>

        {/* Human Approval Warning Note */}
        {policy.humanApprovalRequired && (
          <div className="p-3 bg-amber-50/70 border border-amber-200 rounded-lg text-xs text-amber-900 flex items-start gap-2">
            <UserCheck size={15} className="text-amber-600 shrink-0 mt-0.5" />
            <div>
              <span className="font-semibold block">Human Sign-off Required:</span>
              <span>{policy.approvalReason}</span>
            </div>
          </div>
        )}

        {/* Dual Approval Stage Notice */}
        {isAwaitingSecond && (
          <div className="p-3 bg-blue-50 border border-blue-200 rounded-lg text-xs text-blue-900 flex items-start gap-2">
            <ShieldAlert size={15} className="text-blue-600 shrink-0 mt-0.5" />
            <div>
              <span className="font-semibold block">Stage 1 Approved — Awaiting Governance Sign-off:</span>
              <span>This high-risk change (score &ge; 90) requires secondary approval from an independent SRE or Admin.</span>
            </div>
          </div>
        )}

        {/* RBAC notice if user lacks role */}
        {!canApprove && !isApproved && (
          <div className="p-2.5 bg-slate-50 border border-slate-200 rounded text-[11px] text-slate-600 font-mono">
            {permissionNotice || 'Sign-off requires ADMIN, PLATFORM_ENGINEER, or APPROVER role.'}
          </div>
        )}

        {/* Actions Row */}
        <div className="pt-2 border-t border-slate-100 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            {!isApproved && !isRejected ? (
              <Button
                variant="primary"
                size="sm"
                icon={<Check size={14} />}
                onClick={onApprove}
                disabled={!canApprove || isApproving}
              >
                {isApproving
                  ? 'Approving...'
                  : isAwaitingSecond
                  ? 'Sign-off Second Approval'
                  : 'Approve Release Policy'}
              </Button>
            ) : isApproved ? (
              <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-emerald-700 bg-emerald-50 px-3 py-1.5 rounded-md border border-emerald-200 font-mono">
                <Check size={13} />
                Policy Approved for Rollout
              </span>
            ) : (
              <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-rose-700 bg-rose-50 px-3 py-1.5 rounded-md border border-rose-200 font-mono">
                <Ban size={13} />
                Change Blocked / Rejected
              </span>
            )}

            <Button
              variant="secondary"
              size="sm"
              icon={<Edit3 size={13} />}
              onClick={() => setShowModifyModal(true)}
            >
              Modify Policy
            </Button>
          </div>

          {!isRejected && (
            <Button
              variant="ghost"
              size="sm"
              icon={<Ban size={13} className="text-rose-600" />}
              className="text-rose-700 hover:bg-rose-50"
              onClick={() => setShowBlockDialog(true)}
              disabled={!canApprove}
            >
              Block Change
            </Button>
          )}
        </div>
      </div>

      {/* Block Change Confirm Dialog */}
      <ConfirmDialog
        isOpen={showBlockDialog}
        onClose={() => setShowBlockDialog(false)}
        onConfirm={async () => {
          setShowBlockDialog(false);
          if (onReject) {
            await onReject();
          }
        }}
        title="Block change from production release?"
        description="Blocking this change marks it as REJECTED, preventing progressive delivery controllers from deploying this revision to production."
        confirmLabel="Block Change"
        variant="danger"
      />

      {/* Modify Policy Navigation Info */}
      <ConfirmDialog
        isOpen={showModifyModal}
        onClose={() => setShowModifyModal(false)}
        onConfirm={() => {
          setShowModifyModal(false);
          window.location.assign('/policies');
        }}
        title="Customize Organization Release Policies"
        description="Per-change policy overrides are managed through Organization Release Policies. Open the Policy Editor to inspect or update active rollout rules."
        confirmLabel="Open Policies"
        variant="primary"
      />
    </>
  );
};
