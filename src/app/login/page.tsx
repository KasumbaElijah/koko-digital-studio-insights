'use client';

import React, { useState, Suspense } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import axios from 'axios';
import {
  Lock,
  ShieldCheck,
  Eye,
  EyeOff,
  AlertCircle,
  ArrowRight,
  KeyRound,
  ArrowLeft,
  CheckCircle2,
} from 'lucide-react';

function LoginContent() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const nextPath = searchParams.get('next') || '/';

  const [mode, setMode] = useState<'login' | 'reset'>('login');
  const [identifier, setIdentifier] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);

  // Forgot / Reset Password fields
  const [resetCode, setResetCode] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showNewPassword, setShowNewPassword] = useState(false);

  const [isSubmitting, setIsSubmitting] = useState(false);
  const [error, setError] = useState('');
  const [successMsg, setSuccessMsg] = useState('');

  const switchMode = (nextMode: 'login' | 'reset') => {
    setMode(nextMode);
    setError('');
    setSuccessMsg('');
  };

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!identifier.trim() || !password) {
      setError('Please enter your team email/username and password.');
      return;
    }

    setIsSubmitting(true);
    setError('');
    setSuccessMsg('');
    try {
      const res = await axios.post('/api/auth/session', {
        identifier: identifier.trim(),
        password,
      });

      if (res.data?.success && res.data?.authenticated) {
        // Prevent open redirects by allowing only internal relative paths
        const safeNext = nextPath.startsWith('/') && !nextPath.startsWith('//') ? nextPath : '/';
        router.push(safeNext);
        router.refresh();
      } else {
        setError(res.data?.error || 'Login failed.');
      }
    } catch (err: any) {
      setError(
        err.response?.data?.error ||
          'Invalid email/username or password. Public sign-ups are disabled.'
      );
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleResetPassword = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setSuccessMsg('');

    if (!identifier.trim() || !resetCode.trim() || !newPassword) {
      setError('Please enter your email, reset code (or recovery secret), and new password.');
      return;
    }

    if (newPassword.length < 6) {
      setError('New password must be at least 6 characters.');
      return;
    }

    if (newPassword !== confirmPassword) {
      setError('New password and confirmation do not match.');
      return;
    }

    setIsSubmitting(true);
    try {
      const res = await axios.post('/api/auth/reset-password', {
        mode: 'RESET',
        identifier: identifier.trim(),
        resetCode: resetCode.trim(),
        newPassword,
      });

      if (res.data?.success && res.data?.authenticated) {
        setSuccessMsg('Password reset successfully! Signing you in...');
        const safeNext = nextPath.startsWith('/') && !nextPath.startsWith('//') ? nextPath : '/';
        router.push(safeNext);
        router.refresh();
      } else {
        setError(res.data?.error || 'Password reset failed.');
      }
    } catch (err: any) {
      setError(
        err.response?.data?.error ||
          'Invalid reset code or recovery secret. Please check and try again.'
      );
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div className="min-h-[78vh] flex items-center justify-center px-4 py-10">
      <div className="max-w-md w-full bg-black text-white rounded-3xl border border-neutral-800 p-7 sm:p-9 shadow-2xl relative overflow-hidden">
        <div className="absolute top-0 left-0 right-0 h-1 bg-gradient-to-r from-amber-400 via-emerald-400 to-purple-500" />

        <div className="text-center space-y-2 mb-7">
          <div className="w-12 h-12 bg-white text-black font-black text-sm flex items-center justify-center rounded-2xl mx-auto shadow-md tracking-tighter">
            KOKO
          </div>
          <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-emerald-500/15 border border-emerald-500/30 text-emerald-300 text-[11px] font-bold uppercase tracking-wider">
            {mode === 'login' ? (
              <>
                <Lock className="w-3 h-3" /> Invite-Only Team Portal
              </>
            ) : (
              <>
                <KeyRound className="w-3 h-3" /> Secure Password Reset
              </>
            )}
          </div>
          <h1 className="text-2xl font-black tracking-tight font-heading">
            {mode === 'login' ? 'Koko Digital Studio Insights' : 'Reset Your Password'}
          </h1>
          <p className="text-xs text-neutral-400">
            {mode === 'login'
              ? 'Sign in with your Management or Account Manager credentials. Public registration is disabled.'
              : 'Use a 15-minute reset code from Management, or your Vercel Recovery Secret (Admins).'}
          </p>
        </div>

        {error && (
          <div className="mb-5 p-3.5 rounded-2xl bg-rose-950/80 border border-rose-500/40 text-rose-200 text-xs font-semibold flex items-start gap-2.5">
            <AlertCircle className="w-4 h-4 text-rose-400 shrink-0 mt-0.5" />
            <span>{error}</span>
          </div>
        )}

        {successMsg && (
          <div className="mb-5 p-3.5 rounded-2xl bg-emerald-950/80 border border-emerald-500/40 text-emerald-200 text-xs font-semibold flex items-start gap-2.5">
            <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
            <span>{successMsg}</span>
          </div>
        )}

        {mode === 'login' ? (
          <form onSubmit={handleLogin} className="space-y-4">
            <div>
              <label className="block text-[11px] font-bold uppercase tracking-wider text-neutral-400 mb-1.5">
                Team Email or Username
              </label>
              <input
                type="text"
                required
                autoComplete="username"
                value={identifier}
                onChange={(e) => setIdentifier(e.target.value)}
                placeholder="elijah@kokodigital.com"
                className="w-full bg-neutral-900 border border-neutral-800 focus:border-emerald-500 rounded-xl px-4 py-3 text-xs font-semibold text-white placeholder-neutral-500 outline-none transition-all"
              />
            </div>

            <div>
              <div className="flex items-center justify-between mb-1.5">
                <label className="block text-[11px] font-bold uppercase tracking-wider text-neutral-400">
                  Password
                </label>
                <button
                  type="button"
                  onClick={() => switchMode('reset')}
                  className="text-[11px] font-bold text-emerald-400 hover:text-emerald-300 transition-colors cursor-pointer"
                >
                  Forgot password?
                </button>
              </div>
              <div className="relative">
                <input
                  type={showPassword ? 'text' : 'password'}
                  required
                  autoComplete="current-password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="Enter your team password"
                  className="w-full bg-neutral-900 border border-neutral-800 focus:border-emerald-500 rounded-xl px-4 py-3 pr-10 text-xs font-semibold text-white placeholder-neutral-500 outline-none transition-all"
                />
                <button
                  type="button"
                  onClick={() => setShowPassword(!showPassword)}
                  className="absolute right-3 top-3 text-neutral-500 hover:text-neutral-300 cursor-pointer"
                  aria-label={showPassword ? 'Hide password' : 'Show password'}
                >
                  {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </button>
              </div>
            </div>

            <button
              type="submit"
              disabled={isSubmitting}
              className="w-full py-3.5 bg-emerald-500 hover:bg-emerald-400 text-black font-extrabold text-xs uppercase tracking-wider rounded-xl shadow-lg transition-all flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50 mt-2"
            >
              {isSubmitting ? 'Signing In...' : 'Sign In to Workspace'}
              <ArrowRight className="w-4 h-4" />
            </button>
          </form>
        ) : (
          <form onSubmit={handleResetPassword} className="space-y-4">
            <div>
              <label className="block text-[11px] font-bold uppercase tracking-wider text-neutral-400 mb-1.5">
                Team Email or Username
              </label>
              <input
                type="text"
                required
                autoComplete="username"
                value={identifier}
                onChange={(e) => setIdentifier(e.target.value)}
                placeholder="elijah@kokodigital.com"
                className="w-full bg-neutral-900 border border-neutral-800 focus:border-emerald-500 rounded-xl px-4 py-3 text-xs font-semibold text-white placeholder-neutral-500 outline-none transition-all"
              />
            </div>

            <div>
              <label className="block text-[11px] font-bold uppercase tracking-wider text-neutral-400 mb-1.5">
                Reset Code or Admin Recovery Secret
              </label>
              <input
                type="text"
                required
                value={resetCode}
                onChange={(e) => setResetCode(e.target.value)}
                placeholder="e.g. A7K2-9P4Q or Vercel CRON_SECRET"
                className="w-full bg-neutral-900 border border-neutral-800 focus:border-emerald-500 rounded-xl px-4 py-3 text-xs font-mono font-semibold text-white placeholder-neutral-500 outline-none transition-all"
              />
              <p className="text-[10px] text-neutral-500 mt-1.5 leading-relaxed">
                Account Managers: ask Management for a 15-min reset code in Settings. Admins: use your Vercel <span className="text-neutral-300 font-mono">CRON_SECRET</span> or <span className="text-neutral-300 font-mono">AUTH_SESSION_SECRET</span>.
              </p>
            </div>

            <div>
              <label className="block text-[11px] font-bold uppercase tracking-wider text-neutral-400 mb-1.5">
                New Password (min. 6 characters)
              </label>
              <div className="relative">
                <input
                  type={showNewPassword ? 'text' : 'password'}
                  required
                  minLength={6}
                  autoComplete="new-password"
                  value={newPassword}
                  onChange={(e) => setNewPassword(e.target.value)}
                  placeholder="Choose a strong new password"
                  className="w-full bg-neutral-900 border border-neutral-800 focus:border-emerald-500 rounded-xl px-4 py-3 pr-10 text-xs font-semibold text-white placeholder-neutral-500 outline-none transition-all"
                />
                <button
                  type="button"
                  onClick={() => setShowNewPassword(!showNewPassword)}
                  className="absolute right-3 top-3 text-neutral-500 hover:text-neutral-300 cursor-pointer"
                  aria-label={showNewPassword ? 'Hide password' : 'Show password'}
                >
                  {showNewPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </button>
              </div>
            </div>

            <div>
              <label className="block text-[11px] font-bold uppercase tracking-wider text-neutral-400 mb-1.5">
                Confirm New Password
              </label>
              <input
                type={showNewPassword ? 'text' : 'password'}
                required
                minLength={6}
                autoComplete="new-password"
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
                placeholder="Re-enter your new password"
                className="w-full bg-neutral-900 border border-neutral-800 focus:border-emerald-500 rounded-xl px-4 py-3 text-xs font-semibold text-white placeholder-neutral-500 outline-none transition-all"
              />
            </div>

            <button
              type="submit"
              disabled={isSubmitting}
              className="w-full py-3.5 bg-emerald-500 hover:bg-emerald-400 text-black font-extrabold text-xs uppercase tracking-wider rounded-xl shadow-lg transition-all flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50 mt-2"
            >
              {isSubmitting ? 'Updating Password...' : 'Reset Password & Sign In'}
              <ArrowRight className="w-4 h-4" />
            </button>

            <button
              type="button"
              onClick={() => switchMode('login')}
              className="w-full py-2.5 text-xs font-bold text-neutral-400 hover:text-white transition-colors flex items-center justify-center gap-1.5 cursor-pointer"
            >
              <ArrowLeft className="w-3.5 h-3.5" /> Back to Sign In
            </button>
          </form>
        )}

        <div className="mt-7 pt-5 border-t border-neutral-800/90 flex items-center justify-between text-[11px] text-neutral-400">
          <span className="flex items-center gap-1.5 font-semibold">
            <ShieldCheck className="w-4 h-4 text-emerald-400 shrink-0" />
            Protected by HMAC HttpOnly Session
          </span>
          <span className="text-[10px] text-neutral-500 font-semibold">
            Need access? Ask Management
          </span>
        </div>
      </div>
    </div>
  );
}

export default function LoginPage() {
  return (
    <Suspense fallback={<div className="p-12 text-center text-xs text-gray-500">Loading login...</div>}>
      <LoginContent />
    </Suspense>
  );
}
