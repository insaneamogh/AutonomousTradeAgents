import { useEffect, useState } from 'react';
import {
  ScrollView,
  ActivityIndicator,
  KeyboardAvoidingView,
  Platform,
  Text,
  TextInput,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useLocalSearchParams, router } from 'expo-router';

import { Button, Card, cn } from '@app/ui';

import { authErrorMessage, request } from '@/lib/api';
import { useAuthStore } from '@/stores/authStore';

interface IssuedTokensResponse {
  userId: string;
  email: string;
  accessToken: string;
  refreshToken: string;
  accessExpiresInSeconds: number;
  refreshExpiresInSeconds: number;
}

// A one-time link can mount twice during navigation. Share the whole exchange.
let pending: { token: string; result: Promise<void> } | undefined;

export default function VerifyScreen() {
  const query = useLocalSearchParams<{ email?: string; token?: string }>();
  const [params] = useState(() => {
    if (Platform.OS !== 'web' || typeof window === 'undefined') return query;
    const hash = new URLSearchParams(window.location.hash.slice(1));
    return { email: hash.get('email') || query.email, token: hash.get('token') || query.token };
  });
  const signIn = useAuthStore((s) => s.signIn);

  // 'auto' = we arrived with a token (deep link / dev button) and auto-submit.
  // 'manual' = no token in params, show the paste form.
  const hasAutoToken = Boolean(params.email && params.token);

  const [status, setStatus] = useState<'verifying' | 'manual' | 'error' | 'done'>(() =>
    hasAutoToken ? 'verifying' : 'manual',
  );
  const [error, setError] = useState<string | null>(null);
  const [email, setEmail] = useState(params.email ?? '');
  const [token, setToken] = useState('');
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    if (!hasAutoToken) return;
    if (Platform.OS === 'web') {
      window.history.replaceState(window.history.state, '', window.location.pathname);
    }
    void verify(params.email as string, params.token as string);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [params.email, params.token]);

  async function verify(emailArg: string, tokenArg: string) {
    setSubmitting(true);
    setError(null);
    try {
      const code = tokenArg.trim();
      if (pending?.token !== code) {
        const result = request<IssuedTokensResponse>('/api/v1/auth/verify', {
          method: 'POST',
          body: { email: emailArg.trim(), token: code },
          skipAuth: true,
        })
          .then(signIn)
          .finally(() => {
            if (pending?.token === code) pending = undefined;
          });
        pending = { token: code, result };
      }
      await pending.result;
    } catch (err) {
      setStatus('manual'); // fall back to the form so the user can retry
      setError(
        authErrorMessage(err, "Couldn't reach the agent server. Check the API URL + try again."),
      );
    } finally {
      setSubmitting(false);
    }
  }

  function onManualSubmit() {
    setError(null);
    if (!email.includes('@')) {
      setError('Enter the email you requested the link for.');
      return;
    }
    if (token.trim().length < 8) {
      setError('Paste the full sign-in code.');
      return;
    }
    void verify(email, token);
  }

  return (
    <SafeAreaView edges={['top', 'bottom']} className="flex-1 bg-bg-canvas dark:bg-bg-canvas-dark">
      <KeyboardAvoidingView
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
        className="flex-1"
      >
        <ScrollView
          keyboardShouldPersistTaps="handled"
          contentContainerClassName="w-full max-w-[520px] self-center grow justify-center px-5 py-8 gap-6"
        >
          {status === 'verifying' ? (
            <Card variant="default" className="items-center gap-4 px-8 py-10">
              <ActivityIndicator size="large" />
              <Text className="font-sans text-[15px] font-semibold text-text-primary dark:text-text-primary-dark">
                Signing you in…
              </Text>
              <Text className="text-center text-[14px] leading-[21px] text-text-secondary dark:text-text-secondary-dark">
                Validating your sign-in code with the agent server.
              </Text>
            </Card>
          ) : null}

          {status === 'manual' ? (
            <>
              <View className="gap-2">
                <Text className="font-serif text-[32px] text-text-primary dark:text-text-primary-dark">
                  Enter your sign-in code
                </Text>
                <Text className="font-sans text-[14px] leading-[20px] text-text-secondary dark:text-text-secondary-dark">
                  Enter your account email and the one-time code. Codes expire after 15 minutes.
                </Text>
              </View>

              <Card variant="default" className="gap-4">
                <View className="gap-2">
                  <Text className="font-sans text-[13px] font-semibold text-text-secondary dark:text-text-secondary-dark">
                    Email
                  </Text>
                  <TextInput
                    value={email}
                    onChangeText={(t) => {
                      setEmail(t);
                      setError(null);
                    }}
                    placeholder="you@example.com"
                    placeholderTextColor="#9CA3AF"
                    autoCapitalize="none"
                    autoCorrect={false}
                    keyboardType="email-address"
                    textContentType="emailAddress"
                    accessibilityLabel="Email"
                    editable={!submitting}
                    className={cn(
                      'h-11 rounded-md border px-3 text-[15px]',
                      'border-border-strong dark:border-border-strong-dark',
                      'bg-bg-surface-elevated dark:bg-bg-surface-elevated-dark',
                      'text-text-primary dark:text-text-primary-dark',
                    )}
                  />
                </View>

                <View className="gap-2">
                  <Text className="font-sans text-[13px] font-semibold text-text-secondary dark:text-text-secondary-dark">
                    Sign-in code
                  </Text>
                  <TextInput
                    value={token}
                    onChangeText={(t) => {
                      setToken(t);
                      setError(null);
                    }}
                    placeholder="Paste code here"
                    placeholderTextColor="#9CA3AF"
                    autoCapitalize="none"
                    autoCorrect={false}
                    multiline
                    accessibilityLabel="Sign-in code"
                    editable={!submitting}
                    className={cn(
                      'min-h-11 rounded-md border px-3 py-2.5 text-[14px]',
                      'border-border-strong dark:border-border-strong-dark',
                      'bg-bg-surface-elevated dark:bg-bg-surface-elevated-dark',
                      'text-text-primary dark:text-text-primary-dark',
                    )}
                  />
                </View>

                <Button
                  label={submitting ? 'Verifying…' : 'Verify + sign in'}
                  onPress={onManualSubmit}
                  loading={submitting}
                  disabled={submitting}
                  fullWidth
                  accessibilityLabel="Verify and sign in"
                  testID="verify-manual-submit"
                />

                {error ? (
                  <Text className="font-sans text-[14px] leading-[21px] text-danger dark:text-danger-dark">
                    {error}
                  </Text>
                ) : null}
              </Card>

              <Button
                label="Back to login"
                variant="tertiary"
                onPress={() => router.replace('/auth/login')}
                testID="verify-back-to-login"
              />
            </>
          ) : null}
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}
