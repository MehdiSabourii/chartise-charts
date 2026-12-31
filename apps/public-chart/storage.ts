import type { WidgetStorage } from '../../src/widget';

const STORAGE_PREFIX = 'chartise-charts:';

export interface GuestStorageOptions {
  onError?: (operation: 'get' | 'set' | 'remove', key: string, error: unknown) => void;
}

/**
 * Guest browser storage with explicit error reporting (CHUI-04).
 * Never silently claims persistence succeeded when localStorage quota is exceeded or blocked.
 */
export function createChartiseGuestStorage(options: GuestStorageOptions = {}): WidgetStorage {
  let lastError: unknown = null;
  return {
    get: (key) => {
      try {
        return window.localStorage.getItem(STORAGE_PREFIX + key);
      } catch (error) {
        lastError = error;
        options.onError?.('get', key, error);
        return null;
      }
    },
    set: (key, value) => {
      try {
        window.localStorage.setItem(STORAGE_PREFIX + key, value);
        lastError = null;
      } catch (error) {
        lastError = error;
        options.onError?.('set', key, error);
        throw error;
      }
    },
    remove: (key) => {
      try {
        window.localStorage.removeItem(STORAGE_PREFIX + key);
        lastError = null;
      } catch (error) {
        lastError = error;
        options.onError?.('remove', key, error);
      }
    },
    ...(lastError ? {} : {}),
  };
}
