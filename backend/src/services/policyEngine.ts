import crypto from 'node:crypto';
import {
  Policy,
  PolicyAction,
  PolicyDecision,
  PolicyEvaluationRecord,
  PolicyRule,
} from '../types/shared.js';

export interface EvaluationContext {
  risk_score?: number;
  risk_level?: string;
  error_rate?: number;
  p95_latency?: number;
  has_db_migration?: boolean;
  is_security_sensitive?: boolean;
  critical_service_impact?: boolean;
  blast_radius_score?: number;
  change_size_lines?: number;
  freeze_window_active?: boolean;
  container_restart_count?: number;
  test_coverage?: number;
  has_test_files?: boolean;
  environment?: string;
  service_tier?: string;
  [key: string]: any;
}

export interface RuleEvaluationResult {
  ruleId: string;
  conditionName: string;
  matched: boolean;
  field: string;
  actualValue: any;
  operator: string;
  thresholdValue: any;
  action: PolicyAction;
  actionDescription: string;
}

export interface PolicyEvaluationOutput {
  policyId: string;
  policyName: string;
  enforcementMode: 'ENFORCING' | 'DRY_RUN';
  matchedRules: RuleEvaluationResult[];
  unmatchedRules: RuleEvaluationResult[];
  actions: PolicyAction[];
  decision: PolicyDecision;
  wouldDecision: PolicyDecision;
  requiredApprovals: number;
  isApprovalRequired: boolean;
  isCanaryRequired: boolean;
  isBlocked: boolean;
  isPauseTriggered: boolean;
  isRollbackTriggered: boolean;
  summary: string;
}

export class PolicyEngine {
  public static evaluateRule(rule: PolicyRule, context: EvaluationContext): RuleEvaluationResult {
    const actual = context[rule.field];
    const threshold = rule.thresholdValue;
    let matched = false;

    if (actual !== undefined && actual !== null) {
      const numActual = typeof actual === 'number' ? actual : parseFloat(String(actual));
      const numThreshold = typeof threshold === 'number' ? threshold : parseFloat(String(threshold));

      switch (rule.operator) {
        case '>':
          matched = !isNaN(numActual) && !isNaN(numThreshold) && numActual > numThreshold;
          break;
        case '>=':
          matched = !isNaN(numActual) && !isNaN(numThreshold) && numActual >= numThreshold;
          break;
        case '<':
          matched = !isNaN(numActual) && !isNaN(numThreshold) && numActual < numThreshold;
          break;
        case '<=':
          matched = !isNaN(numActual) && !isNaN(numThreshold) && numActual <= numThreshold;
          break;
        case '==':
          if (typeof actual === 'boolean' || String(threshold) === 'true' || String(threshold) === 'false') {
            matched = String(actual).toLowerCase() === String(threshold).toLowerCase();
          } else {
            matched = String(actual).toLowerCase() === String(threshold).toLowerCase();
          }
          break;
        case 'contains':
          matched = String(actual).toLowerCase().includes(String(threshold).toLowerCase());
          break;
      }
    }

    return {
      ruleId: rule.id,
      conditionName: rule.conditionName,
      matched: rule.enabled && matched,
      field: rule.field,
      actualValue: actual,
      operator: rule.operator,
      thresholdValue: threshold,
      action: rule.action,
      actionDescription: rule.actionDescription,
    };
  }

  public static evaluatePolicy(
    policy: {
      id: string;
      name: string;
      enforcementMode: 'ENFORCING' | 'DRY_RUN';
      rules: PolicyRule[];
    },
    context: EvaluationContext
  ): PolicyEvaluationOutput {
    const matchedRules: RuleEvaluationResult[] = [];
    const unmatchedRules: RuleEvaluationResult[] = [];
    const actionSet = new Set<PolicyAction>();

    for (const rule of policy.rules) {
      const res = this.evaluateRule(rule, context);
      if (res.matched) {
        matchedRules.push(res);
        actionSet.add(rule.action);
      } else {
        unmatchedRules.push(res);
      }
    }

    const actions = Array.from(actionSet);
    const isDryRun = policy.enforcementMode === 'DRY_RUN';

    const isApprovalRequired = actions.includes('REQUIRE_HUMAN_APPROVAL');
    const isCanaryRequired = actions.includes('REQUIRE_CANARY');
    const isBlocked = actions.includes('BLOCK_MERGE');
    const isPauseTriggered = actions.includes('PAUSE_ROLLOUT');
    const isRollbackTriggered = actions.includes('ROLLBACK_DEPLOYMENT');
    const isOffPeakRestricted = actions.includes('RESTRICT_OFF_PEAK_ONLY');

    let wouldDecision: PolicyDecision = 'PROMOTE';
    if (isBlocked || isRollbackTriggered) {
      wouldDecision = 'BLOCK';
    } else if (isPauseTriggered || isApprovalRequired || isOffPeakRestricted) {
      wouldDecision = 'PAUSE';
    }

    const decision: PolicyDecision = isDryRun ? 'PROMOTE' : wouldDecision;
    const riskScore = typeof context.risk_score === 'number' ? context.risk_score : 0;
    const requiredApprovals =
      !isDryRun && (isApprovalRequired || isBlocked || riskScore >= 90)
        ? riskScore >= 90
          ? 2
          : 1
        : 0;

    const summary = matchedRules.length > 0
      ? `Policy '${policy.name}' (${policy.enforcementMode}): matched ${matchedRules.length} rule(s) -> decision ${decision}${isDryRun && wouldDecision !== 'PROMOTE' ? ` (DRY_RUN: would ${wouldDecision})` : ''} requiring actions: [${actions.join(', ')}]`
      : `Policy '${policy.name}' (${policy.enforcementMode}): all safety conditions satisfied -> decision PROMOTE.`;

    return {
      policyId: policy.id,
      policyName: policy.name,
      enforcementMode: policy.enforcementMode,
      matchedRules,
      unmatchedRules,
      actions: isDryRun ? [] : actions, // In DRY_RUN mode, no blocking actions are enforced
      decision,
      wouldDecision,
      requiredApprovals,
      isApprovalRequired: !isDryRun && isApprovalRequired,
      isCanaryRequired: !isDryRun && isCanaryRequired,
      isBlocked: !isDryRun && isBlocked,
      isPauseTriggered: !isDryRun && isPauseTriggered,
      isRollbackTriggered: !isDryRun && isRollbackTriggered,
      summary,
    };
  }

  public static evaluatePoliciesForChange(params: {
    organizationId: string;
    policies: Policy[];
    context: EvaluationContext;
    riskScoreThreshold: number;
    changeId?: string;
    repository?: string;
    prNumber?: number;
  }): {
    decision: PolicyDecision;
    reason: string;
    requiredApprovals: number;
    evaluations: PolicyEvaluationRecord[];
    evaluatedAt: string;
  } {
    const evaluatedAt = new Date().toISOString();
    const riskScore = typeof params.context.risk_score === 'number' ? params.context.risk_score : 0;
    const targetEnv = String(params.context.environment || 'PRODUCTION').toUpperCase();

    const activePolicies = params.policies.filter(
      (p) =>
        p.status === 'ACTIVE' &&
        (p.environment === 'ALL' || p.environment === targetEnv)
    );

    const evaluations: PolicyEvaluationRecord[] = [];
    let enforcedDecision: PolicyDecision = 'PROMOTE';
    let maxApprovals = riskScore >= 90 ? 2 : riskScore >= params.riskScoreThreshold ? 1 : 0;
    const reasons: string[] = [];

    for (const policy of activePolicies) {
      const output = this.evaluatePolicy(policy, params.context);
      const recordDecision: PolicyDecision =
        policy.enforcementMode === 'DRY_RUN' ? output.wouldDecision : output.decision;

      evaluations.push({
        id: `peval-${crypto.randomUUID().slice(0, 10)}`,
        organizationId: params.organizationId,
        policyId: policy.id,
        policyName: policy.name,
        policyVersion: policy.version,
        enforcementMode: policy.enforcementMode,
        changeId: params.changeId,
        repository: params.repository,
        prNumber: params.prNumber,
        decision: recordDecision,
        reason: output.summary,
        triggeredRules: output.matchedRules.map((r) => ({
          ruleId: r.ruleId,
          conditionName: r.conditionName,
          field: r.field,
          actualValue: r.actualValue,
          operator: r.operator,
          thresholdValue: r.thresholdValue,
          action: r.action,
          actionDescription: r.actionDescription,
        })),
        riskScore,
        requiredApprovals: output.requiredApprovals,
        requiredActions: output.matchedRules.map((r) => r.action),
        evaluatedAt,
      });

      reasons.push(output.summary);

      if (policy.enforcementMode === 'ENFORCING') {
        maxApprovals = Math.max(maxApprovals, output.requiredApprovals);
        if (output.decision === 'BLOCK') {
          enforcedDecision = 'BLOCK';
        } else if (output.decision === 'PAUSE' && enforcedDecision !== 'BLOCK') {
          enforcedDecision = 'PAUSE';
        }
      }
    }

    // Apply organization threshold baseline when no enforcing policy already blocked or paused high risk
    if (riskScore >= params.riskScoreThreshold && enforcedDecision === 'PROMOTE') {
      enforcedDecision = 'PAUSE';
      maxApprovals = Math.max(maxApprovals, riskScore >= 90 ? 2 : 1);
      const thresholdReason = `Risk score ${riskScore}/100 meets or exceeds organization threshold (${params.riskScoreThreshold}); human approval required before rollout.`;
      reasons.push(thresholdReason);

      evaluations.push({
        id: `peval-${crypto.randomUUID().slice(0, 10)}`,
        organizationId: params.organizationId,
        policyId: 'org-threshold-baseline',
        policyName: 'Organization Risk Threshold Baseline',
        policyVersion: 1,
        enforcementMode: 'ENFORCING',
        changeId: params.changeId,
        repository: params.repository,
        prNumber: params.prNumber,
        decision: 'PAUSE',
        reason: thresholdReason,
        triggeredRules: [
          {
            ruleId: 'org-risk-threshold',
            conditionName: 'Risk Score Threshold',
            field: 'risk_score',
            actualValue: riskScore,
            operator: '>=',
            thresholdValue: params.riskScoreThreshold,
            action: 'REQUIRE_HUMAN_APPROVAL',
            actionDescription: thresholdReason,
          },
        ],
        riskScore,
        requiredApprovals: maxApprovals,
        requiredActions: ['REQUIRE_HUMAN_APPROVAL', 'REQUIRE_CANARY'],
        evaluatedAt,
      });
    } else if (evaluations.length === 0) {
      const clearReason = `Risk score ${riskScore}/100 is below organization threshold (${params.riskScoreThreshold}) with no active policy violations -> PROMOTE.`;
      reasons.push(clearReason);
      evaluations.push({
        id: `peval-${crypto.randomUUID().slice(0, 10)}`,
        organizationId: params.organizationId,
        policyId: 'org-threshold-baseline',
        policyName: 'Organization Risk Threshold Baseline',
        policyVersion: 1,
        enforcementMode: 'ENFORCING',
        changeId: params.changeId,
        repository: params.repository,
        prNumber: params.prNumber,
        decision: 'PROMOTE',
        reason: clearReason,
        triggeredRules: [],
        riskScore,
        requiredApprovals: 0,
        requiredActions: [],
        evaluatedAt,
      });
    }

    return {
      decision: enforcedDecision,
      reason: reasons.join(' | '),
      requiredApprovals: maxApprovals,
      evaluations,
      evaluatedAt,
    };
  }
}
