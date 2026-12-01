import { PermissionsAndroid, Platform } from 'react-native';
import Geolocation from '@react-native-community/geolocation';

export async function requestLocationPermission(): Promise<boolean> {
  if (Platform.OS !== 'android') return true;
  try {
    const granted = await PermissionsAndroid.requestMultiple([
      PermissionsAndroid.PERMISSIONS.ACCESS_FINE_LOCATION,
      PermissionsAndroid.PERMISSIONS.ACCESS_COARSE_LOCATION,
    ]);
    return (
      granted['android.permission.ACCESS_FINE_LOCATION'] === PermissionsAndroid.RESULTS.GRANTED ||
      granted['android.permission.ACCESS_COARSE_LOCATION'] === PermissionsAndroid.RESULTS.GRANTED
    );
  } catch (err) {
    return false;
  }
}

export interface Coordinates {
  latitude: number;
  longitude: number;
}

export function getCurrentCoordinates(): Promise<Coordinates | null> {
  return new Promise(async (resolve) => {
    const hasPermission = await requestLocationPermission();
    if (!hasPermission) {
      resolve(null);
      return;
    }

    Geolocation.getCurrentPosition(
      (pos) => {
        resolve({
          latitude: pos.coords.latitude,
          longitude: pos.coords.longitude,
        });
      },
      () => {
        // Fallback to low-accuracy network provider
        Geolocation.getCurrentPosition(
          (pos) => {
            resolve({
              latitude: pos.coords.latitude,
              longitude: pos.coords.longitude,
            });
          },
          () => {
            resolve(null);
          },
          { enableHighAccuracy: false, timeout: 15000, maximumAge: 60000 }
        );
      },
      { enableHighAccuracy: true, timeout: 8000, maximumAge: 10000 }
    );
  });
}

interface NominatimReverseResponse {
  display_name?: string;
}

interface PhotonReverseResponse {
  features?: Array<{
    properties?: {
      name?: string;
      street?: string;
      district?: string;
      city?: string;
      county?: string;
      state?: string;
    };
  }>;
}

async function fetchJsonWithTimeout<T>(
  url: string,
  headers: Record<string, string>,
  timeoutMs: number
): Promise<T | null> {
  let timeoutId: ReturnType<typeof setTimeout> | null = null;
  const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;

  try {
    const fetchPromise = fetch(url, {
      headers,
      ...(controller ? { signal: controller.signal } : {}),
    }).then(async (res) => {
      if (!res.ok) return null;
      return (await res.json()) as T;
    });

    const timeoutPromise = new Promise<null>((resolve) => {
      timeoutId = setTimeout(() => {
        try {
          controller?.abort();
        } catch {
          // ignore abort errors
        }
        resolve(null);
      }, timeoutMs);
    });

    return await Promise.race([fetchPromise, timeoutPromise]);
  } catch {
    return null;
  } finally {
    if (timeoutId) {
      clearTimeout(timeoutId);
    }
  }
}

export async function reverseGeocode(lat: number, lng: number): Promise<{ name: string; fullAddress: string }> {
  // 1. Primary provider: Nominatim (hard 3.5s timeout)
  const nominatim = await fetchJsonWithTimeout<NominatimReverseResponse>(
    `https://nominatim.openstreetmap.org/reverse?format=json&lat=${lat}&lon=${lng}`,
    {
      'User-Agent': 'PARA-App-Mobile/1.0',
      'Accept-Language': 'en-US,en;q=0.9',
    },
    3500
  );

  if (nominatim?.display_name) {
    const parts = nominatim.display_name.split(',');
    const placeName = parts[0]?.trim() || 'Pinned Location';
    return {
      name: placeName,
      fullAddress: nominatim.display_name,
    };
  }

  // 2. Fallback provider: Photon reverse geocoder (when Nominatim rate-limits 429/403 or times out)
  const photon = await fetchJsonWithTimeout<PhotonReverseResponse>(
    `https://photon.komoot.io/reverse?lat=${lat}&lon=${lng}`,
    {
      'Accept': 'application/json',
    },
    3500
  );

  const props = photon?.features?.[0]?.properties;
  if (props) {
    const primaryName = props.name || props.street || props.district || props.city || 'Pinned Location';
    const addressParts = [
      props.name,
      props.street,
      props.district,
      props.city,
      props.county,
      props.state,
    ].filter((part, idx, arr): part is string => Boolean(part && part.trim() && arr.indexOf(part) === idx));

    if (addressParts.length > 0) {
      return {
        name: primaryName,
        fullAddress: addressParts.join(', '),
      };
    }
  }

  return {
    name: 'Current Location',
    fullAddress: `${lat.toFixed(5)}, ${lng.toFixed(5)}`,
  };
}
