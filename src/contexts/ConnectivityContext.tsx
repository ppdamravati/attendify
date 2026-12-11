import React, { createContext, useContext, useEffect, useState } from 'react';
import { isSupabaseConfigured, supabase } from '../lib/supabase';

interface ConnectivityContextValue {
  isOnline: boolean;
  isDatabaseReachable: boolean;
  isConfigured: boolean;
  lastCheckedAt: string | null;
  verifyConnection: () => Promise<boolean>;
}

const ConnectivityContext = createContext<ConnectivityContextValue | undefined>(undefined);

export function ConnectivityProvider({ children }: { children: React.ReactNode }) {
  const [isOnline, setIsOnline] = useState<boolean>(() =>
    typeof navigator !== 'undefined' ? navigator.onLine : true
  );
  const [isDatabaseReachable, setIsDatabaseReachable] = useState<boolean>(isSupabaseConfigured);
  const [lastCheckedAt, setLastCheckedAt] = useState<string | null>(null);

  const verifyConnection = async (): Promise<boolean> => {
    if (!isSupabaseConfigured || !navigator.onLine) {
      setIsDatabaseReachable(false);
      return false;
    }
    try {
      const { error } = await supabase.from('institution_settings').select('id').limit(1);
      const ok = !error;
      setIsDatabaseReachable(ok);
      setLastCheckedAt(new Date().toISOString());
      return ok;
    } catch {
      setIsDatabaseReachable(false);
      return false;
    }
  };

  useEffect(() => {
    const onOnline = () => {
      setIsOnline(true);
      void verifyConnection();
    };
    const onOffline = () => {
      setIsOnline(false);
      setIsDatabaseReachable(false);
    };

    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);

    if (isSupabaseConfigured && navigator.onLine) {
      void verifyConnection();
    }

    return () => {
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
    };
  }, []);

  return (
    <ConnectivityContext.Provider
      value={{
        isOnline,
        isDatabaseReachable,
        isConfigured: isSupabaseConfigured,
        lastCheckedAt,
        verifyConnection,
      }}
    >
      {children}
    </ConnectivityContext.Provider>
  );
}

export function useConnectivity() {
  const ctx = useContext(ConnectivityContext);
  if (!ctx) throw new Error('useConnectivity must be used inside ConnectivityProvider');
  return ctx;
}
