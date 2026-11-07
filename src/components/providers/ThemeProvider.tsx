'use client';

import { createContext, useContext, useEffect, useState, useSyncExternalStore } from 'react';

type Theme = 'light' | 'dark' | 'system';

interface ThemeContextType {
  theme: Theme;
  resolvedTheme: 'light' | 'dark';
  setTheme: (theme: Theme) => void;
  cookieConsent: boolean;
  setCookieConsent: (consent: boolean) => void;
}

const ThemeContext = createContext<ThemeContextType | undefined>(undefined);

// Cookie utilities
function getCookie(name: string): string | null {
  if (typeof document === 'undefined') return null;
  const match = document.cookie.match(new RegExp('(^| )' + name + '=([^;]+)'));
  return match ? decodeURIComponent(match[2]) : null;
}

function setCookie(name: string, value: string, days: number = 365) {
  if (typeof document === 'undefined') return;
  const expires = new Date(Date.now() + days * 864e5).toUTCString();
  document.cookie = `${name}=${encodeURIComponent(value)}; expires=${expires}; path=/; SameSite=Lax`;
}

function deleteCookie(name: string) {
  if (typeof document === 'undefined') return;
  document.cookie = `${name}=; expires=Thu, 01 Jan 1970 00:00:00 GMT; path=/`;
}

// True only on the client, after hydration. The server snapshot is false, so the
// first client render matches the server HTML and the real values follow.
const noopSubscribe = () => () => {};
function useHydrated(): boolean {
  return useSyncExternalStore(noopSubscribe, () => true, () => false);
}

const DARK_QUERY = '(prefers-color-scheme: dark)';
function subscribeSystemDark(onChange: () => void) {
  const mq = window.matchMedia(DARK_QUERY);
  mq.addEventListener('change', onChange);
  return () => mq.removeEventListener('change', onChange);
}

function initialConsent(): boolean {
  return getCookie('ecod_cookie_consent') === 'true';
}

function initialTheme(): Theme {
  // Theme preference is only honoured when consent was given
  if (!initialConsent()) return 'system';
  const saved = getCookie('ecod_theme');
  return saved === 'light' || saved === 'dark' || saved === 'system' ? saved : 'system';
}

export function ThemeProvider({ children }: { children: React.ReactNode }) {
  // Lazy initialisers read cookies on the client; on the server getCookie returns
  // null. Nothing renders from them until `mounted`, so there is no hydration mismatch.
  const [theme, setThemeState] = useState<Theme>(initialTheme);
  const [cookieConsent, setCookieConsentState] = useState(initialConsent);
  const mounted = useHydrated();
  const systemDark = useSyncExternalStore(
    subscribeSystemDark,
    () => window.matchMedia(DARK_QUERY).matches,
    () => false,
  );
  const resolvedTheme: 'light' | 'dark' =
    theme === 'system' ? (systemDark ? 'dark' : 'light') : theme;

  // Apply theme class to document
  useEffect(() => {
    if (!mounted) return;

    const root = document.documentElement;
    root.classList.remove('light', 'dark');
    root.classList.add(resolvedTheme);
  }, [resolvedTheme, mounted]);

  const setTheme = (newTheme: Theme) => {
    setThemeState(newTheme);

    // Only save to cookie if consent given
    if (cookieConsent) {
      setCookie('ecod_theme', newTheme);
    }
  };

  const setCookieConsent = (consent: boolean) => {
    setCookieConsentState(consent);
    setCookie('ecod_cookie_consent', consent ? 'true' : 'false');

    if (consent) {
      // Save current theme preference
      setCookie('ecod_theme', theme);
    } else {
      // Delete preference cookie
      deleteCookie('ecod_theme');
    }
  };

  // Prevent flash of unstyled content
  if (!mounted) {
    return (
      <ThemeContext.Provider
        value={{
          theme: 'system',
          resolvedTheme: 'light',
          setTheme: () => {},
          cookieConsent: false,
          setCookieConsent: () => {},
        }}
      >
        {children}
      </ThemeContext.Provider>
    );
  }

  return (
    <ThemeContext.Provider
      value={{
        theme,
        resolvedTheme,
        setTheme,
        cookieConsent,
        setCookieConsent,
      }}
    >
      {children}
    </ThemeContext.Provider>
  );
}

export function useTheme() {
  const context = useContext(ThemeContext);
  if (context === undefined) {
    throw new Error('useTheme must be used within a ThemeProvider');
  }
  return context;
}
