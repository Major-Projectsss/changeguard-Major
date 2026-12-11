
import React from 'react';
import {
  RiskLevel,
  ShieldCheck,
  AlertTriangle,
  AlertOctagon,
  ShieldAlert,
} from 'lucide-react';
import { cn } from '../../utils/cn';

interface RiskBadgeProps {
  level: RiskLevel;
  score?: number;
  size?: 'sm' | 'md' | 'lg';
  showScore?: boolean;
  className?: string;
}

const RISK_CONFIG = {
  LOW: {
    label: 'LOW RISK',
    icon: ShieldCheck,
    classes: 'bg-emerald-50 text-emerald-800 border-emerald-200',
    iconColor: 'text-emerald-600',
  },
  MEDIUM: {
    label: 'MEDIUM RISK',
    icon: AlertTriangle,
    classes: 'bg-amber-50 text-amber-800 border-amber-200',
    iconColor: 'text-amber-600',
  },
  HIGH: {
    label: 'HIGH RISK',
    icon: ShieldAlert,
    classes: 'bg-orange-50 text-orange-900 border-orange-300 font-semibold',
    iconColor: 'text-orange-600',
  },
  CRITICAL: {
    label: 'CRITICAL RISK',
    icon: AlertOctagon,
    classes: 'bg-rose-50 text-rose-900 border-rose-300 font-bold animate-pulse',
    iconColor: 'text-rose-600',
  },
} as const;

const SIZE_CLASSES = {
  sm: 'text-[11px] px-2 py-0.5 gap-1.5',
  md: 'text-xs px-2.5 py-1 gap-1.5',
  lg: 'text-sm px-3 py-1.5 gap-2',
};

const ICON_SIZES = {
  sm: 12,
  md: 14,
  lg: 16,
};

export const RiskBadge: React.FC<RiskBadgeProps> = ({
  level,
  score,
  size = 'sm',
  showScore = false,
  className,
}) => {
  const normalizedLevel = String(level ?? '')
    .trim()
    .toUpperCase();

  const config =
    RISK_CONFIG[normalizedLevel as keyof typeof RISK_CONFIG] ??
    RISK_CONFIG.LOW;

  const Icon = config.icon;

  const safeSize = SIZE_CLASSES[size] ? size : 'sm';

  return (
    <span
      className={cn(
        'inline-flex items-center rounded-full border tracking-wide uppercase',
        config.classes,
        SIZE_CLASSES[safeSize],
        className
      )}
    >
      <Icon
        size={ICON_SIZES[safeSize]}
        className={cn('shrink-0', config.iconColor)}
      />

      <span>{config.label}</span>

      {showScore && score !== undefined && (
        <span className="font-mono text-[10px] opacity-80 border-l border-current pl-1.5 ml-0.5">
          {score}/100
        </span>
      )}
    </span>
  );
};