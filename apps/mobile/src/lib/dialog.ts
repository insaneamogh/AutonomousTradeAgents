/**
 * Confirmation and notice dialogs for both platforms. react-native's
 * `Alert.alert` does nothing on web, so a confirmation built on it silently
 * never runs there; the browser's own dialogs are used instead.
 */
import { Alert, Platform } from 'react-native';

export interface ConfirmOptions {
  title: string;
  message: string;
  /** Label of the action button. */
  confirmLabel: string;
  /** Label of the back-out button. */
  cancelLabel?: string;
  destructive?: boolean;
}

export function confirmAction(options: ConfirmOptions): Promise<boolean> {
  const { title, message, confirmLabel, cancelLabel = 'Cancel', destructive = false } = options;
  if (Platform.OS === 'web') {
    return Promise.resolve(globalThis.window?.confirm(`${title}\n\n${message}`) ?? false);
  }
  return new Promise((resolve) => {
    Alert.alert(
      title,
      message,
      [
        { text: cancelLabel, style: 'cancel', onPress: () => resolve(false) },
        { text: confirmLabel, style: destructive ? 'destructive' : 'default', onPress: () => resolve(true) },
      ],
      { cancelable: true, onDismiss: () => resolve(false) },
    );
  });
}

export function notify(title: string, message: string): void {
  if (Platform.OS === 'web') globalThis.window?.alert(`${title}\n\n${message}`);
  else Alert.alert(title, message);
}
