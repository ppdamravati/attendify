import React from 'react';
import { Link } from 'react-router-dom';
import { AlertTriangle, ArrowLeft, Lock, RefreshCw, SearchX, WifiOff } from 'lucide-react';
import { CHUNK_RELOAD_GUARD_KEY, clearCachesAndReloadApp, isChunkLoadFailure } from '../../utils/security';
import { captureClientException } from '../../lib/sentry';
import { rollbackUnconfirmedOtaOnCrash } from '../../lib/otaUpdater';
import { BrandLogo } from './BrandLogo';

export function NotFoundPage() {
  return (
    <div className="min-h-screen flex items-center justify-center p-6 bg-[#F8FAFC] dark:bg-[#09090B]">
      <div className="card-surface max-w-md w-full p-8 text-center space-y-5">
        <div className="flex justify-center">
          <BrandLogo />
        </div>
        <div className="w-14 h-14 mx-auto rounded-xl bg-indigo-50 dark:bg-indigo-950/60 text-[#4F46E5] dark:text-[#818CF8] flex items-center justify-center">
          <SearchX className="w-7 h-7" />
        </div>
        <div className="space-y-2">
          <p className="text-xs font-bold uppercase tracking-widest text-[#4F46E5] dark:text-[#818CF8]">404 Error</p>
          <h1 className="text-2xl font-bold">Page not found</h1>
          <p className="text-sm text-[#64748B] dark:text-[#A1A1AA]">
            The page you requested does not exist or has been moved.
          </p>
        </div>
        <div className="flex flex-wrap justify-center gap-3">
          <Link to="/" className="btn-secondary">
            <ArrowLeft className="w-4 h-4" />
            Home
          </Link>
          <Link to="/login" className="btn-primary">
            Sign In
          </Link>
        </div>
      </div>
    </div>
  );
}

export function ForbiddenPage() {
  return (
    <div className="min-h-screen flex items-center justify-center p-6 bg-[#F8FAFC] dark:bg-[#09090B]">
      <div className="card-surface max-w-md w-full p-8 text-center space-y-5">
        <div className="w-14 h-14 mx-auto rounded-xl bg-red-50 dark:bg-red-950/50 text-[#DC2626] flex items-center justify-center">
          <Lock className="w-7 h-7" />
        </div>
        <div className="space-y-2">
          <p className="text-xs font-bold uppercase tracking-widest text-[#DC2626]">403 Unauthorized</p>
          <h1 className="text-2xl font-bold">Access Restricted</h1>
          <p className="text-sm text-[#64748B] dark:text-[#A1A1AA]">
            Your account does not have permission to view this resource.
          </p>
        </div>
        <Link to="/" className="btn-primary inline-flex">
          Return to Home
        </Link>
      </div>
    </div>
  );
}

export function OfflineFallbackBanner({ onRetry }: { onRetry?: () => void }) {
  return (
    <div className="card-surface p-8 text-center max-w-md mx-auto space-y-4">
      <div className="w-12 h-12 mx-auto rounded-xl bg-amber-50 dark:bg-amber-950/50 text-[#D97706] flex items-center justify-center">
        <WifiOff className="w-6 h-6" />
      </div>
      <h2 className="text-lg font-bold">No Internet Connection</h2>
      <p className="text-sm text-[#64748B] dark:text-[#A1A1AA]">
        Attendify requires a live database connection to protect attendance record accuracy and prevent duplicates.
      </p>
      {onRetry && (
        <button type="button" onClick={onRetry} className="btn-primary">
          <RefreshCw className="w-4 h-4" />
          Retry Connection
        </button>
      )}
    </div>
  );
}

interface ErrorBoundaryState {
  hasError: boolean;
  errorMessage: string;
}

export class AppErrorBoundary extends React.Component<{ children: React.ReactNode }, ErrorBoundaryState> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = { hasError: false, errorMessage: '' };
  }

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return { hasError: true, errorMessage: error.message || 'An unexpected error occurred.' };
  }

  componentDidCatch(error: Error): void {
    const msg = error?.message || '';
    void rollbackUnconfirmedOtaOnCrash(msg);
    if (typeof window !== 'undefined' && isChunkLoadFailure(msg) && !sessionStorage.getItem(CHUNK_RELOAD_GUARD_KEY)) {
      sessionStorage.setItem(CHUNK_RELOAD_GUARD_KEY, '1');
      clearCachesAndReloadApp();
      return;
    }
    captureClientException(error, { boundary: 'AppErrorBoundary' });
  }

  render() {
    if (this.state.hasError) {
      const chunkMismatch = isChunkLoadFailure(this.state.errorMessage);
      return (
        <div className="min-h-screen flex items-center justify-center p-6 bg-[#F8FAFC] dark:bg-[#09090B]">
          <div className="card-surface max-w-md w-full p-8 text-center space-y-4">
            <div className="w-14 h-14 mx-auto rounded-xl bg-red-50 dark:bg-red-950/50 text-[#DC2626] flex items-center justify-center">
              <AlertTriangle className="w-7 h-7" />
            </div>
            <p className="text-xs font-bold uppercase tracking-widest text-[#DC2626]">
              {chunkMismatch ? 'Application Updated' : '500 Application Error'}
            </p>
            <h1 className="text-xl font-bold">
              {chunkMismatch ? 'A newer version of Attendify is available' : 'Something went wrong'}
            </h1>
            <p className="text-sm text-[#64748B] dark:text-[#A1A1AA]">
              {chunkMismatch
                ? 'Your cached browser files were out of date after a recent update. Click below to load the latest version.'
                : this.state.errorMessage}
            </p>
            <div className="flex flex-wrap justify-center gap-2">
              <button
                type="button"
                onClick={() => {
                  this.setState({ hasError: false, errorMessage: '' });
                }}
                className="btn-secondary inline-flex"
              >
                Try Again
              </button>
              <button
                type="button"
                onClick={() => {
                  sessionStorage.removeItem(CHUNK_RELOAD_GUARD_KEY);
                  clearCachesAndReloadApp();
                }}
                className="btn-primary inline-flex"
              >
                <RefreshCw className="w-4 h-4" />
                Reload Application
              </button>
              <Link to="/login" className="btn-secondary inline-flex">
                Sign In
              </Link>
            </div>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}
