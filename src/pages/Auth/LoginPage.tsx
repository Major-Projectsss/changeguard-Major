import React, { useState } from 'react';
import { useNavigate, useLocation } from 'react-router-dom';
import { Shield, Lock, Mail, ArrowRight, AlertCircle, Sparkles, CheckCircle2 } from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { Button } from '../../components/common/Button';
import { setDataSourceMode } from '../../utils/dataSource';

export const LoginPage: React.FC = () => {
  const navigate = useNavigate();
  const location = useLocation();
  const { login, error, clearError, isLoading } = useAuth();

  const [email, setEmail] = useState('admin@acme.corp');
  const [password, setPassword] = useState('password123');

  const from = (location.state as any)?.from?.pathname || '/dashboard';

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    clearError();
    try {
      await login(email, password);
      navigate(from, { replace: true });
    } catch {
      // Error is set in AuthContext
    }
  };

  const handleQuickFill = (fillEmail: string) => {
    setEmail(fillEmail);
    setPassword('password123');
    clearError();
  };

  const handleSwitchToDemo = () => {
    setDataSourceMode('demo');
    navigate('/dashboard', { replace: true });
  };

  return (
    <div className="min-h-screen bg-[#F8F9FB] flex flex-col justify-center items-center p-4 text-[#101828]">
      <div className="w-full max-w-md space-y-6">
        {/* Brand Header */}
        <div className="text-center space-y-2">
          <div className="inline-flex items-center justify-center w-12 h-12 rounded-xl bg-blue-600 text-white shadow-md shadow-blue-500/20 mb-1">
            <Shield size={24} className="stroke-[2.5]" />
          </div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900">Sign in to ChangeGuard</h1>
          <p className="text-xs text-slate-500 max-w-xs mx-auto">
            Autonomous deployment safety, risk intelligence, and progressive canary control plane.
          </p>
        </div>

        {/* Login Card */}
        <div className="bg-white border border-slate-200/90 rounded-2xl p-6 sm:p-8 shadow-card space-y-5">
          {error && (
            <div className="p-3.5 bg-rose-50 border border-rose-200 rounded-xl flex items-start gap-2.5 text-xs text-rose-700 animate-fadeIn">
              <AlertCircle size={16} className="shrink-0 mt-0.5 text-rose-600" />
              <div className="flex-1 font-medium">{error}</div>
            </div>
          )}

          <form onSubmit={handleSubmit} className="space-y-4 text-xs">
            <div>
              <label className="font-semibold text-slate-700 block mb-1.5">Work Email</label>
              <div className="relative">
                <div className="absolute inset-y-0 left-0 pl-3 flex items-center pointer-events-none text-slate-400">
                  <Mail size={15} />
                </div>
                <input
                  type="email"
                  required
                  value={email}
                  onChange={e => setEmail(e.target.value)}
                  placeholder="name@company.corp"
                  className="w-full bg-white border border-slate-300 rounded-lg pl-9 pr-3 py-2 text-xs text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-brand-500/20 focus:border-brand-600 transition-all"
                />
              </div>
            </div>

            <div>
              <div className="flex items-center justify-between mb-1.5">
                <label className="font-semibold text-slate-700 block">Password</label>
                <span className="text-[11px] text-slate-400">Default: password123</span>
              </div>
              <div className="relative">
                <div className="absolute inset-y-0 left-0 pl-3 flex items-center pointer-events-none text-slate-400">
                  <Lock size={15} />
                </div>
                <input
                  type="password"
                  required
                  value={password}
                  onChange={e => setPassword(e.target.value)}
                  placeholder="••••••••••••"
                  className="w-full bg-white border border-slate-300 rounded-lg pl-9 pr-3 py-2 text-xs text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-brand-500/20 focus:border-brand-600 transition-all font-mono"
                />
              </div>
            </div>

            <Button
              type="submit"
              variant="primary"
              size="md"
              className="w-full justify-center text-xs py-2.5 font-semibold"
              disabled={isLoading}
              icon={<ArrowRight size={14} />}
              iconPosition="right"
            >
              {isLoading ? 'Authenticating with Control Plane...' : 'Sign In to Control Plane'}
            </Button>
          </form>

          {/* Quick-Fill Presets for Development Testing */}
          <div className="pt-2 border-t border-slate-100">
            <span className="text-[11px] font-semibold text-slate-500 block mb-2 font-mono">
              Test Accounts (Auto-fill credentials):
            </span>
            <div className="grid grid-cols-2 gap-1.5 text-[11px]">
              <button
                type="button"
                onClick={() => handleQuickFill('admin@acme.corp')}
                className="text-left px-2.5 py-1.5 bg-slate-50 hover:bg-slate-100 border border-slate-200 rounded-lg text-slate-700 transition-colors"
              >
                <strong className="block text-slate-900 font-medium">Sarah Connor</strong>
                <span className="text-brand-600 font-mono text-[10px]">ADMIN</span>
              </button>
              <button
                type="button"
                onClick={() => handleQuickFill('platform@acme.corp')}
                className="text-left px-2.5 py-1.5 bg-slate-50 hover:bg-slate-100 border border-slate-200 rounded-lg text-slate-700 transition-colors"
              >
                <strong className="block text-slate-900 font-medium">Alex Mercer</strong>
                <span className="text-indigo-600 font-mono text-[10px]">PLATFORM ENG</span>
              </button>
              <button
                type="button"
                onClick={() => handleQuickFill('sre@acme.corp')}
                className="text-left px-2.5 py-1.5 bg-slate-50 hover:bg-slate-100 border border-slate-200 rounded-lg text-slate-700 transition-colors"
              >
                <strong className="block text-slate-900 font-medium">Riley Vance</strong>
                <span className="text-amber-600 font-mono text-[10px]">SRE</span>
              </button>
              <button
                type="button"
                onClick={() => handleQuickFill('developer@acme.corp')}
                className="text-left px-2.5 py-1.5 bg-slate-50 hover:bg-slate-100 border border-slate-200 rounded-lg text-slate-700 transition-colors"
              >
                <strong className="block text-slate-900 font-medium">Dev Dave</strong>
                <span className="text-slate-500 font-mono text-[10px]">DEVELOPER</span>
              </button>
            </div>
          </div>
        </div>

        {/* Offline Demo Switcher */}
        <div className="text-center">
          <button
            type="button"
            onClick={handleSwitchToDemo}
            className="text-xs text-slate-500 hover:text-brand-600 inline-flex items-center gap-1.5 transition-colors underline-offset-4 hover:underline"
          >
            <Sparkles size={13} className="text-amber-500" />
            <span>Presenting offline? Launch Presentation Demo Mode</span>
          </button>
        </div>
      </div>
    </div>
  );
};
