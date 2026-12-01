import { describe, it, expect, jest, beforeEach, afterEach } from '@jest/globals';

jest.mock('react-native', () => ({
  PermissionsAndroid: {
    requestMultiple: jest.fn(),
    PERMISSIONS: {
      ACCESS_FINE_LOCATION: 'fine',
      ACCESS_COARSE_LOCATION: 'coarse',
    },
    RESULTS: { GRANTED: 'granted' },
  },
  Platform: { OS: 'android' },
}));

jest.mock('@react-native-community/geolocation', () => ({
  getCurrentPosition: jest.fn(),
}));

import { reverseGeocode } from '../location';

describe('reverseGeocode', () => {
  const originalFetch = global.fetch;

  beforeEach(() => {
    jest.clearAllMocks();
  });

  afterEach(() => {
    global.fetch = originalFetch;
  });

  it('returns parsed Nominatim address when primary provider succeeds', async () => {
    global.fetch = jest.fn(async () => ({
      ok: true,
      json: async () => ({
        display_name: 'Makilala Public Market, Poblacion, Makilala, Cotabato, Philippines',
      }),
    })) as unknown as typeof fetch;

    const result = await reverseGeocode(6.9604, 125.0886);
    expect(result.name).toBe('Makilala Public Market');
    expect(result.fullAddress).toContain('Makilala');
  });

  it('falls back to Photon when Nominatim returns HTTP 429 rate-limit', async () => {
    const fetchMock = jest
      .fn<() => Promise<{ ok: boolean; json: () => Promise<unknown> }>>()
      .mockResolvedValueOnce({
        ok: false,
        json: async () => ({}),
      })
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({
          features: [
            {
              properties: {
                name: 'Poblacion Terminal',
                street: 'Davao-Cotabato Road',
                city: 'Makilala',
                state: 'Cotabato',
              },
            },
          ],
        }),
      });

    global.fetch = fetchMock as unknown as typeof fetch;

    const result = await reverseGeocode(6.9604, 125.0886);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(result.name).toBe('Poblacion Terminal');
    expect(result.fullAddress).toBe('Poblacion Terminal, Davao-Cotabato Road, Makilala, Cotabato');
  });

  it('falls back cleanly to coordinates when both providers fail', async () => {
    global.fetch = jest.fn(async () => {
      throw new Error('Network offline');
    }) as unknown as typeof fetch;

    const result = await reverseGeocode(6.96041, 125.08862);
    expect(result.name).toBe('Current Location');
    expect(result.fullAddress).toBe('6.96041, 125.08862');
  });
});
