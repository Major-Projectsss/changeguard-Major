import React, { useEffect, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import {
  Shield,
  Lock,
  AlertCircle,
  CheckCircle2,
  ArrowRight,
  Loader2,
} from 'lucide-react';
import { teamService, ValidateInvitationResult } from '../services/team.service';
import { ApiError } from '../services/apiClient';
import { Button } from '../components/common/Button';

export const AcceptInvitation: React.FC = () => {
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();
  const token = (searchParams.get('token') || '').trim();

  const [validating, setValidating] = useState<boolean>(true);
  const [validation, setValidation] = useState<ValidateInvitationResult | null>(null);
  const [validationError, setValidationError] = useState<string | null>(null);

  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [accepted, setAccepted] = useState(false);

  useEffect(() => {
    let active = true;

    if (!token) {
      setValidating(false);
      setValidation({
        valid: false,
        status: 'INVALID',
        message: 'Invitation token is missing from the link.',
      });
      return;
    }

    setValidating(true);
    setValidationError(null);

    teamService
      .validateInvitation(token)
      .then((res) => {
        if (!active) return;
        setValidation(res);
      })
      .catch((err: unknown) => {
        if (!active) return;
        const message =
          err instanceof ApiError
            ? err.message
            : err instanceof Error
            ? err.message
            : 'Unable to validate invitation link.';
        setValidationError(message);
      })
      .finally(() => {
        if (active) setValidating(false);
      });

    return () => {
      active = false;
    };
  }, [token]);

  useEffect(() => {
    if (!accepted) return;
    const timer = setTimeout(() => {
      navigate('/login', { replace: true });
    }, 2000);
    return () => clearTimeout(timer);
  }, [accepted, navigate]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitError(null);

    if (password !== confirmPassword) {
      setSubmitError('Password and confirm password do not match.');
      return;
    }

    try {
      setSubmitting(true);
      await teamService.acceptInvitation({
        token,
        password,
        confirmPassword,
      });
      setAccepted(true);
    } catch (err: unknown) {
      if (err instanceof ApiError && Array.isArray(err.details) && err.details.length > 0) {
        setSubmitError(`${err.message}: ${err.details.join(', ')}`);
      } else {
        setSubmitError(
          err instanceof Error ? err.message : 'Failed to accept invitation.'
        );
      }
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen bg-[#F8F9FB] flex flex-col justify-center items-center p-4 text-[#101828]">
      <div className="w-full max-w-md space-y-6">
        <div className="text-center space-y-2">
          <div className="inline-flex items-center justify-center w-12 h-12 rounded-xl bg-blue-600 text-white shadow-md shadow-blue-500/20 mb-1">
            <Shield size={24} className="stroke-[2.5]" />
          </div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900">
            Accept ChangeGuard Invitation
          </h1>
          <p className="text-xs text-slate-500 max-w-xs mx-auto">
            Set a secure password to activate your workspace account.
          </p>
        </div>

        <div className="bg-white border border-slate-200/90 rounded-2xl p-6 sm:p-8 shadow-card space-y-5">
          {validating ? (
            <div className="py-8 flex flex-col items-center gap-3 text-xs text-slate-500">
              <Loader2 size={22} className="animate-spin text-blue-600" />
              <span>Validating your invitation link...</span>
            </div>
          ) : accepted ? (
            <div className="space-y-4 text-center py-2">
              <div className="inline-flex items-center justify-center w-11 h-11 rounded-full bg-emerald-50 text-emerald-600">
                <CheckCircle2 size={22} />
              </div>
              <div className="space-y-1">
                <h2 className="text-sm font-bold text-slate-900">Account Activated</h2>
                <p className="text-xs text-slate-600">
                  Your password has been set and your account is ready. Redirecting you to sign in...
                </p>
              </div>
              <Button
                type="button"
                variant="primary"
                size="md"
                className="w-full justify-center text-xs py-2.5 font-semibold"
                onClick={() => navigate('/login', { replace: true })}
                icon={<ArrowRight size={14} />}
                iconPosition="right"
              >
                Continue to Sign In
              </Button>
            </div>
          ) : validationError || !validation?.valid ? (
            <div className="space-y-4">
              <div className="p-3.5 bg-rose-50 border border-rose-200 rounded-xl flex items-start gap-2.5 text-xs text-rose-700">
                <AlertCircle size={16} className="shrink-0 mt-0.5 text-rose-600" />
                <div className="flex-1 space-y-1">
                  <p className="font-semibold text-rose-900">
                    {validation?.status === 'EXPIRED'
                      ? 'Invitation Expired'
                      : validation?.status === 'ACCEPTED'
                      ? 'Invitation Already Accepted'
                      : validation?.status === 'REVOKED'
                      ? 'Invitation Revoked'
                      : validation?.status === 'UNUSABLE'
                      ? 'Invitation Unavailable'
                      : 'Invalid Invitation'}
                  </p>
                  <p>{validationError || validation?.message || 'This invitation cannot be used.'}</p>
                </div>
              </div>
              <div className="text-center">
                <Link
                  to="/login"
                  className="text-xs font-semibold text-blue-600 hover:text-blue-700 hover:underline"
                >
                  Return to Sign In
                </Link>
              </div>
            </div>
          ) : (
            <>
              {validation.invitation && (
                <div className="p-3.5 bg-slate-50 border border-slate-200 rounded-xl space-y-1 text-xs">
                  <div className="font-semibold text-slate-900">
                    {validation.invitation.organizationName}
                  </div>
                  <div className="text-slate-600">
                    Invitee: <span className="font-medium text-slate-800">{validation.invitation.name}</span>{' '}
                    (<span className="font-mono">{validation.invitation.email}</span>)
                  </div>
                  <div className="text-slate-600">
                    Assigned Role:{' '}
                    <span className="font-mono font-semibold text-slate-800">
                      {validation.invitation.role}
                    </span>
                  </div>
                </div>
              )}

              {submitError && (
                <div className="p-3.5 bg-rose-50 border border-rose-200 rounded-xl flex items-start gap-2.5 text-xs text-rose-700">
                  <AlertCircle size={16} className="shrink-0 mt-0.5 text-rose-600" />
                  <div className="flex-1 font-medium">{submitError}</div>
                </div>
              )}

              <form onSubmit={handleSubmit} className="space-y-4 text-xs">
                <div>
                  <label className="font-semibold text-slate-700 block mb-1.5">
                    Create Password
                  </label>
                  <div className="relative">
                    <div className="absolute inset-y-0 left-0 pl-3 flex items-center pointer-events-none text-slate-400">
                      <Lock size={15} />
                    </div>
                    <input
                      type="password"
                      required
                      minLength={8}
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      placeholder="••••••••••••"
                      className="w-full bg-white border border-slate-300 rounded-lg pl-9 pr-3 py-2 text-xs text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-brand-500/20 focus:border-brand-600 transition-all font-mono"
                    />
                  </div>
                  <p className="mt-1.5 text-[11px] text-slate-500">
                    Use at least 8 characters with uppercase, lowercase, a number, and a special character.
                  </p>
                </div>

                <div>
                  <label className="font-semibold text-slate-700 block mb-1.5">
                    Confirm Password
                  </label>
                  <div className="relative">
                    <div className="absolute inset-y-0 left-0 pl-3 flex items-center pointer-events-none text-slate-400">
                      <Lock size={15} />
                    </div>
                    <input
                      type="password"
                      required
                      minLength={8}
                      value={confirmPassword}
                      onChange={(e) => setConfirmPassword(e.target.value)}
                      placeholder="••••••••••••"
                      className="w-full bg-white border border-slate-300 rounded-lg pl-9 pr-3 py-2 text-xs text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-brand-500/20 focus:border-brand-600 transition-all font-mono"
                    />
                  </div>
                </div>

                <Button
                  type="submit"
                  variant="primary"
                  size="md"
                  loading={submitting}
                  className="w-full justify-center text-xs py-2.5 font-semibold"
                  icon={<ArrowRight size={14} />}
                  iconPosition="right"
                >
                  {submitting ? 'Activating Account...' : 'Activate Account & Set Password'}
                </Button>
              </form>
            </>
          )}
        </div>
      </div>
    </div>
  );
};
