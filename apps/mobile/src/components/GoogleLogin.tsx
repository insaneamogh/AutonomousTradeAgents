import { useState } from 'react';
import { Text, View } from 'react-native';
import { GoogleSignInButton } from '@/components/GoogleSignInButton';
import { useGoogleSignIn } from '@/hooks/useGoogleSignIn';

export function GoogleLogin(_props: { clientId?: string | undefined }) {
  const { isConfigured, signInAsync: googleSignInAsync } = useGoogleSignIn();
  const [googleSubmitting, setGoogleSubmitting] = useState(false);
  const [googleError, setGoogleError] = useState<string | null>(null);

  async function onGooglePress() {
    setGoogleError(null);
    setGoogleSubmitting(true);
    try {
      await googleSignInAsync();
      // On success, signInAsync() has already called authStore.signIn();
      // the root layout's AuthRouteGuard reacts to status='authenticated'
      // and redirects out of /auth on its own — no explicit push needed.
    } catch (err) {
      setGoogleError(err instanceof Error ? err.message : 'Google sign-in failed.');
    } finally {
      setGoogleSubmitting(false);
    }
  }

  return isConfigured ? (
    <View className="gap-2">
      <GoogleSignInButton
        onPress={onGooglePress}
        loading={googleSubmitting}
        testID="login-google"
      />
      {googleError ? (
        <Text className="font-sans text-[14px] leading-[21px] text-danger dark:text-danger-dark">
          {googleError}
        </Text>
      ) : null}
    </View>
  ) : null;
}
