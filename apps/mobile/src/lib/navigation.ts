import type { Router } from 'expo-router';

/**
 * Back that cannot strand anyone. After a web reload or a deep link there is
 * no history to pop, and `router.back()` would do nothing (or leave the app).
 */
export function goBack(router: Router): void {
  if (router.canGoBack()) router.back();
  else router.replace('/');
}
