import { DAYBOOK_CSS } from './theme';

/** Web-only. The shared root registers the same bundled fonts as native. */
export function installDaybook(): void {
  if (typeof document === 'undefined' || document.getElementById('daybook-styles')) return;
  const style = document.createElement('style');
  style.id = 'daybook-styles';
  style.textContent = DAYBOOK_CSS;
  document.head.appendChild(style);
}
