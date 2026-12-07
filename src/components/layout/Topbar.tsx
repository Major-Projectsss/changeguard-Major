import React, { useState, useRef, useEffect } from 'react';
import {
  Menu,
  Search,
  Command,
  Play,
  RefreshCw,
  Flame,
  Radio,
  LogOut,
  User as UserIcon,
  Shield,
  Check,
  ChevronDown,
} from 'lucide-react';
import { Breadcrumbs } from './Breadcrumbs';
import { NotificationCenter } from './NotificationCenter';
import { useSimulation } from '../../context/SimulationContext';
import { useAuth } from '../../context/AuthContext';
import { useBackendReadiness } from '../../hooks/useBackendReadiness';
import { useSettings } from '../../hooks/useSettings';
import { isLiveMode, setDataSourceMode } from '../../utils/dataSource';
import { Button } from '../common/Button';
import { cn } from '../../utils/cn';
import { Link, useNavigate } from 'react-router-dom';

interface TopbarProps {
  onMobileMenuToggle: () => void;
  onOpenCommandPalette: () => void;
}

export const Topbar: React.FC<TopbarProps> = ({
  onMobileMenuToggle,
  onOpenCommandPalette,
}) => {
  const {
    currentEnvironment,
    isSimulatingFailure,
    simulateFailure,
    resetSimulationDemo,
  } = useSimulation();

  const { user, logout } = useAuth();
  const { ready, error: readyError, loading: readyLoading } = useBackendReadiness();
  const { settings } = useSettings();
  const navigate = useNavigate();

  const [isLive, setIsLive] = useState(isLiveMode());
  const [userMenuOpen, setUserMenuOpen] = useState(false);
  const userMenuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const syncMode = () => setIsLive(isLiveMode());
    window.addEventListener('cg:data-source-change', syncMode);
    return () => window.removeEventListener('cg:data-source-change', syncMode);
  }, []);

  const displayedEnvironment = isLive
    ? settings?.general?.defaultEnvironment || null
    : currentEnvironment;

  const isBackendHealthy = !readyError && ready?.database === 'mongodb_connected';
  const isBackendMemoryFallback = !readyError && ready?.database === 'memory_fallback_active';

  // Close dropdown on outside click
  useEffect(() => {
    const handleClickOutside = (e: MouseEvent) => {
      if (userMenuRef.current && !userMenuRef.current.contains(e.target as Node)) {
        setUserMenuOpen(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  const handleToggleMode = (live: boolean) => {
    setDataSourceMode(live ? 'live' : 'demo');
    setIsLive(live);
    setUserMenuOpen(false);
  };

  const handleLogout = () => {
    setUserMenuOpen(false);
    logout();
    navigate('/login');
  };

  // Compute initials
  const initials = user?.name
    ? user.name
      .split(' ')
      .map(n => n[0])
      .slice(0, 2)
      .join('')
      .toUpperCase()
    : 'CG';

  return (
    <header className="h-14 bg-white border-b border-slate-200 px-4 sm:px-6 flex items-center justify-between sticky top-0 z-30 select-none">
      {/* Left side: Hamburger (mobile) + Breadcrumbs */}
      <div className="flex items-center gap-3 min-w-0">
        <button
          onClick={onMobileMenuToggle}
          className="lg:hidden p-1.5 text-slate-500 hover:text-slate-800 hover:bg-slate-100 rounded-md transition-colors"
          title="Toggle Navigation"
        >
          <Menu size={18} />
        </button>
        <Breadcrumbs />
      </div>

      {/* Right side: Global Search, Live/Demo Pill, Quick Simulation Demo Controls, Env indicator, Notifications, Profile */}
      <div className="flex items-center gap-2 sm:gap-3">
        {/* Command Palette / Search Trigger Button */}
        <button
          onClick={onOpenCommandPalette}
          className="hidden sm:flex items-center gap-2 px-3 py-1.5 bg-slate-100/80 hover:bg-slate-100 border border-slate-200/80 rounded-md text-xs text-slate-500 transition-colors cursor-pointer group"
          title="Search or execute commands (Ctrl+K / Cmd+K)"
        >
          <Search size={13} className="text-slate-400 group-hover:text-slate-600" />
          <span className="hidden md:inline">Quick search or commands...</span>
          <span className="md:hidden">Search...</span>
          <kbd className="inline-flex items-center gap-0.5 px-1.5 py-0.2 bg-white border border-slate-200 rounded text-[10px] font-mono text-slate-400 shadow-2xs">
            <Command size={10} />K
          </kbd>
        </button>

        {/* Live / Demo Mode Badge Toggle */}
        <button
          onClick={() => handleToggleMode(!isLive)}
          className={cn(
            'inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-mono font-medium border transition-colors cursor-pointer',
            isLive
              ? readyError
                ? 'bg-rose-50 text-rose-800 border-rose-200 hover:bg-rose-100'
                : isBackendMemoryFallback
                  ? 'bg-amber-50 text-amber-800 border-amber-200 hover:bg-amber-100'
                  : 'bg-emerald-50 text-emerald-800 border-emerald-200 hover:bg-emerald-100'
              : 'bg-amber-50 text-amber-800 border-amber-200 hover:bg-amber-100'
          )}
          title={
            isLive
              ? readyError
                ? `Live API Mode (Backend unavailable: ${readyError.message}). Click to switch.`
                : isBackendHealthy
                  ? 'Live API Mode (Backend & MongoDB connected). Click to switch.'
                  : isBackendMemoryFallback
                    ? 'Live API Mode (Backend running in memory fallback). Click to switch.'
                    : 'Live API Mode. Click to switch.'
              : 'In-Memory Demo Simulation Mode. Click to switch.'
          }
        >
          <span
            className={cn(
              'w-2 h-2 rounded-full',
              isLive
                ? readyError
                  ? 'bg-rose-500'
                  : isBackendMemoryFallback
                    ? 'bg-amber-500'
                    : 'bg-emerald-500 animate-pulse'
                : 'bg-amber-500'
            )}
          />
          <span className="hidden sm:inline">
            {isLive
              ? readyError
                ? 'Live API (Offline)'
                : isBackendMemoryFallback
                  ? 'Live API (Mem)'
                  : 'Live API'
              : 'Demo Mode'}
          </span>
        </button>

        {/* Demo Scenario Controller Button in Topbar (strictly Demo Mode only) */}
        {!isLive && (
          <div className="flex items-center gap-1.5">
            {!isSimulatingFailure ? (
              <Button
                variant="outline"
                size="xs"
                onClick={() => simulateFailure('dep-checkout-284')}
                className="text-amber-700 bg-amber-50/70 border-amber-300 hover:bg-amber-100 font-mono text-[11px]"
                icon={<Flame size={12} className="text-amber-600" />}
              >
                Simulate Failure
              </Button>
            ) : (
              <Button
                variant="outline"
                size="xs"
                onClick={resetSimulationDemo}
                className="text-slate-700 bg-slate-100 border-slate-300 hover:bg-slate-200 font-mono text-[11px]"
                icon={<RefreshCw size={12} className="text-slate-500" />}
              >
                Reset Demo
              </Button>
            )}
          </div>
        )}

        {/* Environment Indicator */}
        {displayedEnvironment && (
          <div className="hidden md:flex items-center gap-1.5 px-2.5 py-1 bg-slate-50 border border-slate-200 rounded-full text-[11px] font-mono text-slate-600">
            <span
              className={cn(
                'w-1.5 h-1.5 rounded-full',
                displayedEnvironment.toUpperCase() === 'PRODUCTION'
                  ? 'bg-emerald-500'
                  : displayedEnvironment.toUpperCase() === 'STAGING'
                    ? 'bg-amber-500'
                    : 'bg-blue-500'
              )}
            />
            <span>{displayedEnvironment}</span>
          </div>
        )}

        <div className="h-4 w-px bg-slate-200 hidden sm:block" />

        {/* Notifications */}
        <NotificationCenter />

        {/* User Profile Dropdown */}
        <div className="relative" ref={userMenuRef}>
          <button
            onClick={() => setUserMenuOpen(!userMenuOpen)}
            className="flex items-center gap-1.5 p-1 rounded-full hover:bg-slate-100 transition-colors focus:outline-none cursor-pointer"
            title={`${user?.name || 'User'} (${user?.role || 'DEVELOPER'})`}
          >
            <div className="w-7 h-7 rounded-full bg-slate-900 text-white flex items-center justify-center text-xs font-semibold shadow-xs">
              {initials}
            </div>
            <ChevronDown size={12} className="text-slate-400 hidden sm:block" />
          </button>

          {/* User Popover Menu */}
          {userMenuOpen && (
            <div className="absolute right-0 mt-2 w-64 bg-white border border-slate-200 rounded-lg shadow-lg z-50 py-2 divide-y divide-slate-100 animate-in fade-in slide-in-from-top-1 duration-150">
              {/* User Identity Header */}
              <div className="px-4 py-2.5">
                <div className="font-semibold text-xs text-slate-900 truncate">
                  {user?.name || 'Unknown user'}
                </div>
                <div className="text-[11px] text-slate-500 truncate font-mono">
                  {user?.email || 'No email available'}
                </div>
                {user?.role && (
                  <div className="mt-1.5 inline-flex items-center gap-1 px-2 py-0.5 rounded text-[10px] font-mono font-bold bg-slate-100 text-slate-700 border border-slate-200">
                    <Shield size={10} className="text-brand-600" />
                    {user.role}
                  </div>
                )}
              </div>

              {/* Data Source Mode Switcher */}
              <div className="px-4 py-2 text-xs space-y-1.5">
                <div className="text-[11px] font-semibold text-slate-500 uppercase tracking-wider font-mono">
                  Data Source Mode
                </div>
                <div className="grid grid-cols-2 gap-1.5 pt-1">
                  <button
                    onClick={() => handleToggleMode(true)}
                    className={cn(
                      'flex items-center justify-center gap-1.5 py-1 px-2 rounded text-[11px] font-medium border transition-colors cursor-pointer',
                      isLive
                        ? 'bg-emerald-50 text-emerald-800 border-emerald-300 font-semibold'
                        : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50'
                    )}
                  >
                    <span className="w-1.5 h-1.5 rounded-full bg-emerald-500" />
                    Live API
                  </button>
                  <button
                    onClick={() => handleToggleMode(false)}
                    className={cn(
                      'flex items-center justify-center gap-1.5 py-1 px-2 rounded text-[11px] font-medium border transition-colors cursor-pointer',
                      !isLive
                        ? 'bg-amber-50 text-amber-800 border-amber-300 font-semibold'
                        : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50'
                    )}
                  >
                    <span className="w-1.5 h-1.5 rounded-full bg-amber-500" />
                    Demo Mode
                  </button>
                </div>
                <p className="text-[10px] text-slate-400 font-mono">
                  {!isLive
                    ? 'Offline simulation context'
                    : readyLoading
                      ? 'Checking backend readiness...'
                      : readyError
                        ? 'Backend API unavailable'
                        : isBackendHealthy
                          ? 'Backend API & MongoDB connected'
                          : 'Backend API (memory fallback)'}
                </p>
              </div>

              {/* Navigation Links */}
              <div className="py-1">
                <Link
                  to="/settings/team"
                  onClick={() => setUserMenuOpen(false)}
                  className="flex items-center gap-2 px-4 py-2 text-xs text-slate-700 hover:bg-slate-50 transition-colors"
                >
                  <UserIcon size={14} className="text-slate-400" />
                  <span>Team & Permissions</span>
                </Link>
              </div>

              {/* Sign Out Action */}
              <div className="py-1">
                <button
                  onClick={handleLogout}
                  className="w-full flex items-center gap-2 px-4 py-2 text-xs text-rose-600 hover:bg-rose-50 transition-colors cursor-pointer text-left"
                >
                  <LogOut size={14} className="text-rose-500" />
                  <span>Sign Out</span>
                </button>
              </div>
            </div>
          )}
        </div>
      </div>
    </header>
  );
};
