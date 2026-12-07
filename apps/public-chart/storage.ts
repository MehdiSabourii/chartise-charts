import type { WidgetStorage } from '../../src/widget';

const STORAGE_PREFIX = 'chartise-charts:';

export function createChartiseGuestStorage(): WidgetStorage {
  return {
    get: (key) => {
      try {
        return window.localStorage.getItem(STORAGE_PREFIX + key);
      } catch {
        return null;
      }
    },
    set: (key, value) => {
      try {
        window.localStorage.setItem(STORAGE_PREFIX + key, value);
      } catch {
        // Ignore storage quota errors
      }
    },
    remove: (key) => {
      try {
        window.localStorage.removeItem(STORAGE_PREFIX + key);
      } catch {
        // Ignore storage errors
      }
    }
  };
}
