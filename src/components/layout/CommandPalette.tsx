
import React, { useState, useEffect, useRef, useMemo } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Search,
  GitPullRequest,
  Rocket,
  Layers,
  AlertTriangle,
  Scale,
  BarChart3,
  Settings,
  ArrowRight,
  Plug,
  ScrollText,
} from 'lucide-react';

import { useChanges } from '../../hooks/useChanges';
import { useDeployments } from '../../hooks/useDeployments';
import { useIncidents } from '../../hooks/useIncidents';
import { useServices } from '../../hooks/useServices';
import { cn } from '../../utils/cn';

interface CommandPaletteProps {
  isOpen: boolean;
  onClose: () => void;
}

interface CommandItem {
  id: string;
  category: string;
  title: string;
  subtitle?: string;
  icon: React.ElementType;
  action: () => void;
}

export const CommandPalette: React.FC<CommandPaletteProps> = ({
  isOpen,
  onClose,
}) => {
  const [query, setQuery] = useState('');
  const [selectedIndex, setSelectedIndex] = useState(0);

  const inputRef = useRef<HTMLInputElement>(null);
  const navigate = useNavigate();

  const { changes } = useChanges();
  const { deployments } = useDeployments();
  const { incidents } = useIncidents();
  const { services } = useServices();

  useEffect(() => {
    if (!isOpen) return;

    setQuery('');
    setSelectedIndex(0);

    const timeout = window.setTimeout(() => {
      inputRef.current?.focus();
    }, 50);

    return () => window.clearTimeout(timeout);
  }, [isOpen]);

  const navigateTo = (path: string) => {
    navigate(path);
    onClose();
  };

  const commands = useMemo<CommandItem[]>(() => {
    const entityCommands: CommandItem[] = [
      ...changes.map(change => ({
        id: `change-${change.id}`,
        category: 'Changes',
        title: `PR #${change.number}: ${change.title}`,
        subtitle: `${change.repository} • ${change.risk.level} RISK (${change.risk.score}/100)`,
        icon: GitPullRequest,
        action: () => navigateTo(`/changes/${change.id}`),
      })),

      ...deployments.map(deployment => ({
        id: `deployment-${deployment.id}`,
        category: 'Deployments',
        title: `${deployment.serviceName} (${deployment.version})`,
        subtitle: `${deployment.environment} • ${deployment.status} • ${deployment.currentTrafficPercentage == null ? 'traffic split unavailable' : `${deployment.currentTrafficPercentage}% traffic`}`,
        icon: Rocket,
        action: () => navigateTo(`/deployments/${deployment.id}`),
      })),

      ...incidents.map(incident => ({
        id: `incident-${incident.id}`,
        category: 'Incidents',
        title: `${incident.code}: ${incident.title}`,
        subtitle: `${incident.severity} • ${incident.status} • ${incident.affectedServices.join(', ')}`,
        icon: AlertTriangle,
        action: () => navigateTo(`/incidents/${incident.id}`),
      })),

      ...services.map(service => ({
        id: `service-${service.id}`,
        category: 'Services',
        title: service.name,
        subtitle: 'Open service details',
        icon: Layers,
        action: () => navigateTo(`/services/${service.id}`),
      })),
    ];

    const navigationCommands: CommandItem[] = [
      {
        id: 'nav-dashboard',
        category: 'Navigation',
        title: 'Go to Overview Dashboard',
        subtitle: 'Summary of active rollouts, risk calibration and production health',
        icon: BarChart3,
        action: () => navigateTo('/dashboard'),
      },
      {
        id: 'nav-changes',
        category: 'Navigation',
        title: 'View Changes',
        subtitle: 'Pull requests and commits',
        icon: GitPullRequest,
        action: () => navigateTo('/changes'),
      },
      {
        id: 'nav-deployments',
        category: 'Navigation',
        title: 'View Deployments',
        subtitle: 'Monitor rollouts and deployment status',
        icon: Rocket,
        action: () => navigateTo('/deployments'),
      },
      {
        id: 'nav-services',
        category: 'Navigation',
        title: 'View Services',
        subtitle: 'Browse registered services',
        icon: Layers,
        action: () => navigateTo('/services'),
      },
      {
        id: 'nav-incidents',
        category: 'Navigation',
        title: 'View Incidents',
        subtitle: 'Investigate production incidents',
        icon: AlertTriangle,
        action: () => navigateTo('/incidents'),
      },
      {
        id: 'nav-graph',
        category: 'Navigation',
        title: 'Open Impact Graph',
        subtitle: 'Interactive service topology and blast radius dependency chain',
        icon: Layers,
        action: () => navigateTo('/impact-graph'),
      },
      {
        id: 'nav-policies',
        category: 'Navigation',
        title: 'Manage Release Policies',
        subtitle: 'Production safety thresholds, canary rules, and automated rollback gates',
        icon: Scale,
        action: () => navigateTo('/policies'),
      },
      {
        id: 'nav-analytics',
        category: 'Navigation',
        title: 'View DORA & Risk Analytics',
        subtitle: 'Deployment frequency, MTTR, failure containment and calibration curves',
        icon: BarChart3,
        action: () => navigateTo('/analytics'),
      },
      {
        id: 'nav-integrations',
        category: 'Navigation',
        title: 'Manage Integrations',
        subtitle: 'Connected platforms and integrations',
        icon: Plug,
        action: () => navigateTo('/integrations'),
      },
      {
        id: 'nav-audit',
        category: 'Navigation',
        title: 'Open Audit Log',
        subtitle: 'Review platform activity and audit records',
        icon: ScrollText,
        action: () => navigateTo('/audit-log'),
      },
      {
        id: 'nav-settings',
        category: 'Navigation',
        title: 'Open Platform Settings',
        subtitle: 'Manage team, RBAC, security guardrails and environments',
        icon: Settings,
        action: () => navigateTo('/settings'),
      },
    ];

    return [...entityCommands, ...navigationCommands];
  }, [
    changes,
    deployments,
    incidents,
    services,
  ]);

  const filtered = useMemo(() => {
    const normalizedQuery = query.trim().toLowerCase();

    if (!normalizedQuery) return commands;

    return commands.filter(command =>
      command.title.toLowerCase().includes(normalizedQuery) ||
      command.subtitle?.toLowerCase().includes(normalizedQuery) ||
      command.category.toLowerCase().includes(normalizedQuery)
    );
  }, [commands, query]);

  useEffect(() => {
    setSelectedIndex(0);
  }, [query]);

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault();

      setSelectedIndex(prev =>
        prev < filtered.length - 1 ? prev + 1 : prev
      );
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();

      setSelectedIndex(prev =>
        prev > 0 ? prev - 1 : 0
      );
    } else if (e.key === 'Enter') {
      e.preventDefault();
      filtered[selectedIndex]?.action();
    } else if (e.key === 'Escape') {
      onClose();
    }
  };

  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center pt-20 p-4 bg-slate-900/40 backdrop-blur-[2px] animate-fadeIn">
      <button
        type="button"
        aria-label="Close command palette"
        className="fixed inset-0 cursor-default"
        onClick={onClose}
      />

      <div
        className="relative w-full max-w-2xl bg-white rounded-modal border border-slate-200 shadow-modal overflow-hidden z-10 flex flex-col"
        onClick={e => e.stopPropagation()}
      >
        <div className="flex items-center px-4 py-3.5 border-b border-slate-200 gap-3 bg-slate-50/50">
          <Search size={18} className="text-slate-400 shrink-0" />

          <input
            ref={inputRef}
            type="text"
            value={query}
            onChange={e => setQuery(e.target.value)}
            onKeyDown={handleKeyDown}
            placeholder="Search pages, changes, deployments, incidents or services..."
            className="w-full bg-transparent text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none"
          />

          <kbd className="hidden sm:inline-flex items-center px-2 py-0.5 text-[10px] font-mono text-slate-400 bg-slate-100 border border-slate-200 rounded">
            ESC
          </kbd>
        </div>

        <div className="max-h-[380px] overflow-y-auto p-2 divide-y divide-slate-100 no-scrollbar">
          {filtered.length === 0 ? (
            <div className="py-12 text-center text-xs text-slate-400">
              No matching commands or entities found for "{query}"
            </div>
          ) : (
            filtered.map((command, index) => {
              const Icon = command.icon;
              const isSelected = index === selectedIndex;

              return (
                <button
                  type="button"
                  key={command.id}
                  onClick={command.action}
                  onMouseEnter={() => setSelectedIndex(index)}
                  className={cn(
                    'w-full text-left flex items-center justify-between p-2.5 rounded-lg transition-colors text-xs',
                    isSelected
                      ? 'bg-blue-50/80 text-brand-900'
                      : 'hover:bg-slate-50 text-slate-700'
                  )}
                >
                  <div className="flex items-center gap-3 min-w-0">
                    <div
                      className={cn(
                        'p-2 rounded-md shrink-0 border',
                        isSelected
                          ? 'bg-white text-brand-600 border-blue-200 shadow-sm'
                          : 'bg-slate-100 text-slate-500 border-slate-200'
                      )}
                    >
                      <Icon size={14} />
                    </div>

                    <div className="min-w-0">
                      <div className="font-medium text-slate-900 truncate flex items-center gap-2">
                        <span>{command.title}</span>

                        <span className="text-[10px] text-slate-400 uppercase font-mono px-1.5 py-0.2 rounded bg-slate-100 border border-slate-200/60">
                          {command.category}
                        </span>
                      </div>

                      {command.subtitle && (
                        <p className="text-[11px] text-slate-500 truncate mt-0.5">
                          {command.subtitle}
                        </p>
                      )}
                    </div>
                  </div>

                  <ArrowRight
                    size={13}
                    className={cn(
                      'shrink-0 text-slate-400 ml-2',
                      isSelected && 'text-brand-600'
                    )}
                  />
                </button>
              );
            })
          )}
        </div>

        <div className="px-4 py-2.5 bg-slate-50 border-t border-slate-100 flex items-center justify-between text-[11px] text-slate-500 font-mono">
          <div className="flex items-center gap-3">
            <span>↑↓ Navigate</span>
            <span>↵ Select</span>
            <span>ESC Close</span>
          </div>

          <span className="text-[10px] text-slate-400">
            ChangeGuard Command Center
          </span>
        </div>
      </div>
    </div>
  );
};
