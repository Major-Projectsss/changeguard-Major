import React, { useState, useRef, useEffect, useMemo } from 'react';
import { Bell, ExternalLink, AlertTriangle, AlertOctagon, CheckCircle2, Info } from 'lucide-react';
import { Link } from 'react-router-dom';
import { useChanges } from '../../hooks/useChanges';
import { useDeployments } from '../../hooks/useDeployments';
import { useIncidents } from '../../hooks/useIncidents';
import { cn } from '../../utils/cn';

interface AppNotification {
  id: string;
  title: string;
  message: string;
  type: 'INFO' | 'SUCCESS' | 'WARNING' | 'DANGER';
  timestamp: string;
  link?: string;
  actionText?: string;
}

export const NotificationCenter: React.FC = () => {
  const [isOpen, setIsOpen] = useState(false);
  const { changes } = useChanges();
  const { deployments } = useDeployments();
  const { incidents } = useIncidents();
  const dropdownRef = useRef<HTMLDivElement>(null);

  const liveNotifications = useMemo<AppNotification[]>(() => {
    const items: AppNotification[] = [];

    for (const inc of incidents) {
      if (inc.status === 'TRIGGERED' || inc.status === 'INVESTIGATING') {
        const id = `live-inc-${inc.id}`;
        items.push({
          id,
          title: `${inc.severity} INCIDENT ${inc.status}`,
          message: `${inc.code}: ${inc.title}`,
          type: 'DANGER',
          timestamp: inc.startedAt || 'Active',
          link: `/incidents/${inc.id}`,
          actionText: 'Inspect Incident',
        });
      }
    }

    for (const dep of deployments) {
      if (dep.status === 'PAUSED' || dep.status === 'ROLLED_BACK') {
        const id = `live-dep-${dep.id}`;
        items.push({
          id,
          title: dep.status === 'ROLLED_BACK' ? 'DEPLOYMENT ROLLED BACK' : 'ROLLOUT PAUSED',
          message: `${dep.serviceName} (${dep.version}) is ${dep.status.toLowerCase().replace('_', ' ')}${dep.currentTrafficPercentage == null ? '' : ` at ${dep.currentTrafficPercentage}% traffic`}.`,
          type: dep.status === 'ROLLED_BACK' ? 'DANGER' : 'WARNING',
          timestamp: dep.startedAt || 'Recent',
          link: `/deployments/${dep.id}`,
          actionText: 'Open Control Room',
        });
      }
    }

    for (const chg of changes) {
      if (
        (chg.risk.level === 'HIGH' || chg.risk.level === 'CRITICAL') &&
        chg.status !== 'DEPLOYED' &&
        chg.status !== 'REJECTED'
      ) {
        const id = `live-chg-${chg.id}`;
        items.push({
          id,
          title: `${chg.risk.level} RISK CHANGE`,
          message: `PR #${chg.number} (${chg.title}) scored ${chg.risk.score}/100.`,
          type: 'WARNING',
          timestamp: chg.createdAt || 'Pending',
          link: `/changes/${chg.id}`,
          actionText: 'Review Change',
        });
      }
    }

    return items.slice(0, 15);
  }, [incidents, deployments, changes]);

  const notifications = liveNotifications;

  useEffect(() => {
    const handleClickOutside = (event: MouseEvent) => {
      if (dropdownRef.current && !dropdownRef.current.contains(event.target as Node)) {
        setIsOpen(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  const getNotificationIcon = (type: AppNotification['type']) => {
    switch (type) {
      case 'DANGER':
        return <AlertOctagon size={14} className="text-rose-600 shrink-0 mt-0.5" />;
      case 'WARNING':
        return <AlertTriangle size={14} className="text-amber-600 shrink-0 mt-0.5" />;
      case 'SUCCESS':
        return <CheckCircle2 size={14} className="text-emerald-600 shrink-0 mt-0.5" />;
      case 'INFO':
      default:
        return <Info size={14} className="text-blue-600 shrink-0 mt-0.5" />;
    }
  };

  return (
    <div className="relative" ref={dropdownRef}>
      <button
        onClick={() => setIsOpen(!isOpen)}
        className={cn(
          'relative p-2 text-slate-500 hover:text-slate-800 hover:bg-slate-100 rounded-md transition-colors',
          isOpen && 'bg-slate-100 text-slate-900'
        )}
        title="Notifications"
      >
        <Bell size={16} />
      </button>

      {isOpen && (
        <div className="absolute right-0 mt-2 w-80 sm:w-96 bg-white border border-slate-200 rounded-card shadow-dropdown z-50 overflow-hidden animate-fadeIn">
          {/* Header */}
          <div className="px-4 py-3 border-b border-slate-100 flex items-center justify-between bg-slate-50/70">
            <div className="flex items-center gap-2">
              <span className="text-xs font-semibold text-slate-900">Notifications</span>
            </div>
          </div>

          {/* List */}
          <div className="max-h-[360px] overflow-y-auto divide-y divide-slate-100">
            {notifications.length === 0 ? (
              <div className="py-8 text-center text-xs text-slate-400">No notifications</div>
            ) : (
              notifications.map(notif => (
                <div
                  key={notif.id}
                  className="p-3.5 flex gap-3 text-xs transition-colors hover:bg-slate-50/80"
                >
                  {getNotificationIcon(notif.type)}
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center justify-between gap-1 mb-0.5">
                      <span className="font-semibold text-slate-900 text-[11px] tracking-tight">
                        {notif.title}
                      </span>
                      <span className="text-[10px] text-slate-400 font-mono whitespace-nowrap">
                        {notif.timestamp}
                      </span>
                    </div>
                    <p className="text-slate-600 leading-relaxed text-[11px] mb-2">{notif.message}</p>
                    {notif.link && (
                      <Link
                        to={notif.link}
                        onClick={() => setIsOpen(false)}
                        className="inline-flex items-center gap-1 text-[11px] font-medium text-brand-600 hover:text-brand-800 hover:underline"
                      >
                        <span>{notif.actionText || 'View Details'}</span>
                        <ExternalLink size={10} />
                      </Link>
                    )}
                  </div>
                </div>
              ))
            )}
          </div>
        </div>
      )}
    </div>
  );
};
