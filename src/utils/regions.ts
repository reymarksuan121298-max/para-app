export interface PhilippineRegion {
  id: string;
  code: string;
  name: string;
  shortName: string;
  island: 'Mindanao' | 'Visayas' | 'Luzon';
  centerLat: number;
  centerLng: number;
  viewbox: string; // minLon,maxLat,maxLon,minLat for Nominatim
  bounds: {
    minLat: number;
    maxLat: number;
    minLon: number;
    maxLon: number;
  };
  keyHubs: string[];
}

export interface RegionHub {
  name: string;
  description: string;
  lat: number;
  lng: number;
  popular?: boolean;
}

export const REGION_12: PhilippineRegion = {
  id: 'region-12',
  code: 'R12',
  name: 'Region XII — SOCCSKSARGEN',
  shortName: 'Region XII (SOCCSKSARGEN)',
  island: 'Mindanao',
  centerLat: 6.9604,
  centerLng: 125.0886,
  viewbox: '124.0,7.8,125.6,5.5',
  bounds: { minLat: 5.5, maxLat: 7.8, minLon: 124.0, maxLon: 125.6 },
  keyHubs: [
    'Makilala',
    'Kidapawan',
    'General Santos',
    'Koronadal',
    'Tacurong',
    'Midsayap',
    'Malungon',
    'Polomolok',
    'Tulunan',
    'M\'lang',
    'President Quirino',
    'Surallah',
  ],
};

export const REGION_12_HUBS: RegionHub[] = [
  { name: 'Makilala Poblacion', description: 'Municipal Hall & Public Market', lat: 6.9604, lng: 125.0886, popular: true },
  { name: 'Kidapawan City', description: 'City Overland Terminal & Plaza', lat: 7.0089, lng: 125.0894, popular: true },
  { name: 'Koronadal City', description: 'South Cotabato Provincial Capitol', lat: 6.5034, lng: 124.8486, popular: true },
  { name: 'General Santos City', description: 'Bulaong Terminal & City Heights', lat: 6.1164, lng: 125.1716, popular: true },
  { name: 'Tacurong City', description: 'Sultan Kudarat Public Terminal', lat: 6.6917, lng: 124.6750, popular: true },
  { name: 'Polomolok', description: 'Poblacion Commercial Center', lat: 6.2212, lng: 125.0683, popular: false },
  { name: 'Midsayap', description: 'Public Market & Terminal', lat: 7.1917, lng: 124.5333, popular: false },
  { name: 'Malungon', description: 'Municipal Grounds & Crossing', lat: 6.5500, lng: 125.2667, popular: false },
];

export const PHILIPPINE_REGIONS: PhilippineRegion[] = [REGION_12];

export const DEFAULT_REGION = REGION_12;

export function getRegionById(id?: string): PhilippineRegion {
  return REGION_12;
}

export function isInsideRegion12(lat: number, lon: number): boolean {
  return (
    lat >= REGION_12.bounds.minLat &&
    lat <= REGION_12.bounds.maxLat &&
    lon >= REGION_12.bounds.minLon &&
    lon <= REGION_12.bounds.maxLon
  );
}

export function isPointInsideRegion(lat: number, lon: number, region?: PhilippineRegion): boolean {
  return isInsideRegion12(lat, lon);
}
