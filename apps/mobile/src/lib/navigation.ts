export function goBack(router: {
  canGoBack: () => boolean;
  back: () => void;
  replace: (href: '/') => void;
}): void {
  if (router.canGoBack()) router.back();
  else router.replace('/');
}
