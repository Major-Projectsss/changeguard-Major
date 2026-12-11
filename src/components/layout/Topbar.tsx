import React, { useState, useRef, useEffect } from 'react';
import { Menu, Search, Command, LogOut, User as UserIcon, Shield, ChevronDown } from 'lucide-react';
import { Breadcrumbs } from './Breadcrumbs';
import { NotificationCenter } from './NotificationCenter';
import { useAuth } from '../../context/AuthContext';
import { useBackendReadiness } from '../../hooks/useBackendReadiness';
import { useSettings } from '../../hooks/useSettings';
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
  const { user, logout } = useAuth();
  const { ready, error: readyError, loading: readyLoading } = useBackendReadiness();
  const { settings } = useSettings();
  const navigate = useNavigate();

  const [userMenuOpen, setUserMenuOpen] = useState(false);
  const userMenuRef = useRef<HTMLDivElement>(null);

  const displayedEnvironment = settings?.general?.defaultEnvironment || null;

  const isBackendHealthy = !readyError && ready?.database === 'mongodb_connected';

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

      {/* Right side: Global Search, API status, Environment, Notifications, Profile */}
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

        <span className={cn('inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-mono font-medium border', readyError ? 'bg-rose-50 text-rose-800 border-rose-200' : isBackendHealthy ? 'bg-emerald-50 text-emerald-800 border-emerald-200' : 'bg-amber-50 text-amber-800 border-amber-200')} title={readyError?.message || (isBackendHealthy ? 'API and MongoDB connected' : readyLoading ? 'Checking API and MongoDB' : 'API or MongoDB unavailable')}>
          <span className={cn('w-2 h-2 rounded-full', readyError ? 'bg-rose-500' : isBackendHealthy ? 'bg-emerald-500' : 'bg-amber-500')} />
          <span className="hidden sm:inline">{readyError ? 'API Offline' : isBackendHealthy ? 'MongoDB Connected' : readyLoading ? 'Checking API' : 'Storage Unavailable'}</span>
        </span>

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

              <div className="px-4 py-2 text-[10px] text-slate-400 font-mono">{readyLoading ? 'Checking API and storage...' : readyError ? 'API unavailable' : isBackendHealthy ? 'API and MongoDB connected' : 'Storage unavailable'}</div>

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
