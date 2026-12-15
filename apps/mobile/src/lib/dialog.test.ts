import { Alert, Platform } from 'react-native';

import { confirmAction } from './dialog';

const options = { title: 'Close all?', message: 'Every position.', confirmLabel: 'Close all', destructive: true };

describe('confirmAction', () => {
  const nativeOS = Platform.OS;
  afterEach(() => {
    Platform.OS = nativeOS;
    jest.restoreAllMocks();
    delete (globalThis as { window?: unknown }).window;
  });

  it('uses the browser dialog on web, where Alert.alert does nothing', async () => {
    Platform.OS = 'web';
    const confirm = jest.fn(() => true);
    (globalThis as { window?: unknown }).window = { confirm };
    const alert = jest.spyOn(Alert, 'alert');

    await expect(confirmAction(options)).resolves.toBe(true);
    expect(confirm).toHaveBeenCalledWith('Close all?\n\nEvery position.');
    expect(alert).not.toHaveBeenCalled();
  });

  it('resolves false when the browser dialog is dismissed', async () => {
    Platform.OS = 'web';
    (globalThis as { window?: unknown }).window = { confirm: () => false };
    await expect(confirmAction(options)).resolves.toBe(false);
  });

  it('resolves with the button pressed on native', async () => {
    Platform.OS = 'ios';
    const alert = jest.spyOn(Alert, 'alert').mockImplementation((_t, _m, buttons) => {
      buttons?.find((b) => b.text === 'Close all')?.onPress?.();
    });
    await expect(confirmAction(options)).resolves.toBe(true);
    expect(alert.mock.calls[0][2]?.find((b) => b.text === 'Close all')?.style).toBe('destructive');

    alert.mockImplementation((_t, _m, buttons) => {
      buttons?.find((b) => b.text === 'Cancel')?.onPress?.();
    });
    await expect(confirmAction(options)).resolves.toBe(false);
  });
});
