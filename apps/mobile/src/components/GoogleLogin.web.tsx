import { useEffect, useRef, useState } from 'react';
import { Text, View } from 'react-native';
import { Button } from '@app/ui';
import { request } from '@/lib/api';
import { useAuthStore } from '@/stores/authStore';

interface GoogleIdentity {
  initialize(options: {
    client_id: string;
    callback: (result: { credential: string }) => Promise<void>;
  }): void;
  renderButton(element: HTMLElement, options: Record<string, string>): void;
}

let loading: Promise<GoogleIdentity> | undefined;

function loadGoogle() {
  if (!loading) {
    loading = new Promise<GoogleIdentity>((resolve, reject) => {
      const script = document.createElement('script');
      const fail = () => {
        script.remove();
        loading = undefined;
        reject(new Error('Google unavailable'));
      };
      const timer = window.setTimeout(fail, 12000);
      script.src = 'https://accounts.google.com/gsi/client';
      script.async = true;
      script.onload = () => {
        window.clearTimeout(timer);
        const api = (window as Window & { google?: { accounts?: { id?: GoogleIdentity } } }).google
          ?.accounts?.id;
        if (api) resolve(api);
        else fail();
      };
      script.onerror = () => {
        window.clearTimeout(timer);
        fail();
      };
      document.head.appendChild(script);
    });
  }
  return loading;
}

export function GoogleLogin({ clientId }: { clientId?: string | undefined }) {
  const host = useRef<HTMLDivElement>(null);
  const signIn = useAuthStore((s) => s.signIn);
  const [attempt, retry] = useState(0);
  const [state, setState] = useState<'loading' | 'ready' | 'checking' | 'failed' | 'rejected'>(
    'loading',
  );
  useEffect(() => {
    const target = host.current;
    if (!target || !clientId) return;
    let active = true;
    let busy = false;
    setState('loading');
    void loadGoogle()
      .then((api) => {
        if (!active) return;
        api.initialize({
          client_id: clientId,
          callback: async ({ credential }) => {
            if (!active || busy) return;
            busy = true;
            setState('checking');
            try {
              const issued = await request<Parameters<typeof signIn>[0]>('/api/v1/auth/google', {
                method: 'POST',
                skipAuth: true,
                body: { idToken: credential },
              });
              if (active) await signIn(issued);
            } catch {
              if (active) setState('rejected');
            } finally {
              busy = false;
            }
          },
        });
        api.renderButton(target, {
          type: 'standard',
          size: 'large',
          text: 'continue_with',
          shape: 'pill',
          theme: 'outline',
        });
        setState('ready');
      })
      .catch(() => {
        if (active) setState('failed');
      });
    return () => {
      active = false;
      target.replaceChildren();
    };
  }, [clientId, attempt, signIn]);
  return (
    <View className="gap-3 items-center">
      <div ref={host} data-testid="login-google" />
      {state !== 'ready' && (
        <Text
          accessibilityLiveRegion="polite"
          className="font-sans text-[15px] text-text-secondary dark:text-text-secondary-dark"
        >
          {
            {
              loading: 'Loading Google…',
              checking: 'Signing in…',
              failed: 'Google couldn’t load. Check your connection or content blocker.',
              rejected: 'Google sign-in failed. Please choose your account again.',
            }[state]
          }
        </Text>
      )}
      {state === 'failed' && <Button label="Retry Google" onPress={() => retry((n) => n + 1)} />}
    </View>
  );
}
