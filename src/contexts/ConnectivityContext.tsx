import React, { createContext, useContext, useEffect, useState } from 'react';
import { isSupabaseConfigured } from '../lib/supabase';
import { resolveApiUrl, subscribeNativeNetwork } from '../lib/native';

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
    if (!navigator.onLine) {
      setIsDatabaseReachable(false);
      return false;
    }
    try {
      const res = await fetch(resolveApiUrl('/api/health'), { method: 'GET', cache: 'no-store' });
      let ok = res.ok;
      if (res.ok) {
        const json = (await res.json()) as { config?: { supabaseConfigured?: boolean } };
        if (json?.config && typeof json.config.supabaseConfigured === 'boolean') {
          ok = json.config.supabaseConfigured || isSupabaseConfigured;
        }
      }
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
    const unsubscribeNative = subscribeNativeNetwork((connected) => {
      if (connected) {
        onOnline();
      } else {
        onOffline();
      }
    });

    if (isSupabaseConfigured && navigator.onLine) {
      void verifyConnection();
    }

    return () => {
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
      unsubscribeNative();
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
