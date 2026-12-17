import { useEffect, useRef, useState } from 'react';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import { Crosshair, Loader2, MapPin, Search } from 'lucide-react';

export interface MapZoneItem {
  id: string;
  name: string;
  latitude: number;
  longitude: number;
  radius_meters: number;
  is_default: boolean;
}

export interface MapTestPoint {
  latitude: number;
  longitude: number;
  inside: boolean;
  accuracyOk: boolean;
  distanceMeters: number;
}

interface CampusGeofenceMapProps {
  campusName: string;
  latitude: number | null;
  longitude: number | null;
  radiusMeters: number;
  geofencingEnabled: boolean;
  zones?: MapZoneItem[];
  testPoint?: MapTestPoint | null;
  onSelectCoordinates: (lat: number, lng: number) => void;
  onUseCurrentLocation?: () => void;
  detectingLocation?: boolean;
}

const DEFAULT_CENTER: [number, number] = [20.925763, 77.747407];

export function CampusGeofenceMap({
  campusName,
  latitude,
  longitude,
  radiusMeters,
  geofencingEnabled,
  zones = [],
  testPoint = null,
  onSelectCoordinates,
  onUseCurrentLocation,
  detectingLocation = false,
}: CampusGeofenceMapProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<L.Map | null>(null);
  const mainMarkerRef = useRef<L.Marker | null>(null);
  const mainCircleRef = useRef<L.Circle | null>(null);
  const zonesLayerRef = useRef<L.LayerGroup | null>(null);
  const testLayerRef = useRef<L.LayerGroup | null>(null);
  const onSelectRef = useRef(onSelectCoordinates);
  onSelectRef.current = onSelectCoordinates;

  const [searchQuery, setSearchQuery] = useState('');
  const [searching, setSearching] = useState(false);
  const [searchError, setSearchError] = useState<string | null>(null);

  const hasCoords =
    typeof latitude === 'number' &&
    typeof longitude === 'number' &&
    Number.isFinite(latitude) &&
    Number.isFinite(longitude);

  // Initialize Leaflet map once
  useEffect(() => {
    if (!containerRef.current || mapRef.current) return;

    const initialCenter: [number, number] = hasCoords
      ? [latitude as number, longitude as number]
      : DEFAULT_CENTER;

    const map = L.map(containerRef.current, {
      center: initialCenter,
      zoom: hasCoords ? 17 : 14,
      zoomControl: true,
      scrollWheelZoom: true,
    });

    L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
      attribution: '&copy; OpenStreetMap contributors',
      maxZoom: 19,
    }).addTo(map);

    const zonesLayer = L.layerGroup().addTo(map);
    const testLayer = L.layerGroup().addTo(map);
    zonesLayerRef.current = zonesLayer;
    testLayerRef.current = testLayer;

    map.on('click', (ev: L.LeafletMouseEvent) => {
      const lat = Number(ev.latlng.lat.toFixed(6));
      const lng = Number(ev.latlng.lng.toFixed(6));
      onSelectRef.current(lat, lng);
    });

    mapRef.current = map;

    return () => {
      map.remove();
      mapRef.current = null;
      mainMarkerRef.current = null;
      mainCircleRef.current = null;
      zonesLayerRef.current = null;
      testLayerRef.current = null;
    };
    // Intentionally initialize once
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Update main campus pin, draggable marker, and geofence radius circle cleanly
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;

    if (!hasCoords) {
      if (mainMarkerRef.current) {
        mainMarkerRef.current.remove();
        mainMarkerRef.current = null;
      }
      if (mainCircleRef.current) {
        mainCircleRef.current.remove();
        mainCircleRef.current = null;
      }
      return;
    }

    const center: [number, number] = [latitude as number, longitude as number];
    const safeRadius = Math.max(20, Math.min(5000, radiusMeters || 100));

    const pinIcon = L.divIcon({
      className: 'attendify-campus-pin',
      html: `<div style="width:26px;height:26px;border-radius:9999px;background:#4F46E5;border:3px solid #FFFFFF;box-shadow:0 3px 10px rgba(15,23,42,0.35);display:flex;align-items:center;justify-content:center;"><div style="width:8px;height:8px;border-radius:9999px;background:#FFFFFF;"></div></div>`,
      iconSize: [26, 26],
      iconAnchor: [13, 13],
    });

    if (!mainMarkerRef.current) {
      const marker = L.marker(center, { icon: pinIcon, draggable: true }).addTo(map);
      marker.on('dragend', () => {
        const pos = marker.getLatLng();
        onSelectRef.current(Number(pos.lat.toFixed(6)), Number(pos.lng.toFixed(6)));
      });
      mainMarkerRef.current = marker;
    } else {
      mainMarkerRef.current.setLatLng(center);
      mainMarkerRef.current.setIcon(pinIcon);
    }
    mainMarkerRef.current.bindTooltip(
      `${campusName || 'Main Campus'} (${safeRadius}m radius)`,
      { direction: 'top', offset: [0, -14] }
    );

    const circleColor = geofencingEnabled ? '#4F46E5' : '#64748B';
    if (!mainCircleRef.current) {
      mainCircleRef.current = L.circle(center, {
        radius: safeRadius,
        color: circleColor,
        weight: 2,
        fillColor: circleColor,
        fillOpacity: geofencingEnabled ? 0.14 : 0.06,
      }).addTo(map);
    } else {
      mainCircleRef.current.setLatLng(center);
      mainCircleRef.current.setRadius(safeRadius);
      mainCircleRef.current.setStyle({
        color: circleColor,
        fillColor: circleColor,
        fillOpacity: geofencingEnabled ? 0.14 : 0.06,
      });
    }

    map.setView(center, Math.max(map.getZoom(), safeRadius > 400 ? 15 : 17), { animate: true });
  }, [campusName, geofencingEnabled, hasCoords, latitude, longitude, radiusMeters]);

  // Render additional department/campus zones on the map
  useEffect(() => {
    const layer = zonesLayerRef.current;
    if (!layer) return;
    layer.clearLayers();
    for (const z of zones) {
      if (z.is_default) continue;
      L.circle([z.latitude, z.longitude], {
        radius: z.radius_meters,
        color: '#059669',
        weight: 1.5,
        dashArray: '4 4',
        fillColor: '#059669',
        fillOpacity: 0.08,
      })
        .bindTooltip(`${z.name} (${z.radius_meters}m)`)
        .addTo(layer);
    }
  }, [zones]);

  // Render Admin's tested current GPS point + line to campus center if available
  useEffect(() => {
    const layer = testLayerRef.current;
    const map = mapRef.current;
    if (!layer || !map) return;
    layer.clearLayers();
    if (!testPoint) return;

    const pt: [number, number] = [testPoint.latitude, testPoint.longitude];
    const color = testPoint.inside && testPoint.accuracyOk ? '#059669' : '#DC2626';
    L.circleMarker(pt, {
      radius: 8,
      color: '#FFFFFF',
      weight: 2,
      fillColor: color,
      fillOpacity: 1,
    })
      .bindTooltip(
        `${testPoint.inside ? 'Inside Boundary' : 'Outside Boundary'} (${testPoint.distanceMeters}m)`,
        { permanent: true, direction: 'right', offset: [10, 0] }
      )
      .addTo(layer);

    if (hasCoords) {
      L.polyline([[latitude as number, longitude as number], pt], {
        color,
        weight: 2,
        dashArray: '5 4',
      }).addTo(layer);
    }
  }, [hasCoords, latitude, longitude, testPoint]);

  const handlePlaceSearch = async () => {
    const q = searchQuery.trim();
    if (q.length < 2) return;
    setSearching(true);
    setSearchError(null);
    try {
      const res = await fetch(
        `https://nominatim.openstreetmap.org/search?format=jsonv2&limit=1&q=${encodeURIComponent(q)}`,
        { headers: { Accept: 'application/json' } }
      );
      if (!res.ok) {
        setSearchError('Map search unavailable right now. Click anywhere on the map to drop the campus pin.');
        return;
      }
      const hits = (await res.json()) as Array<{ lat: string; lon: string; display_name?: string }>;
      if (!hits || hits.length === 0) {
        setSearchError('Location not found. Try city/college name or click directly on the map.');
        return;
      }
      const lat = Number(Number(hits[0].lat).toFixed(6));
      const lng = Number(Number(hits[0].lon).toFixed(6));
      onSelectCoordinates(lat, lng);
      mapRef.current?.setView([lat, lng], 17, { animate: true });
    } catch {
      setSearchError('Unable to reach OpenStreetMap search. Click directly on the map to set the pin.');
    } finally {
      setSearching(false);
    }
  };

  return (
    <div className="space-y-2.5" data-testid="campus-geofence-map">
      {/* Map Search + Quick GPS Bar */}
      <div className="flex flex-wrap items-center gap-2">
        <div className="relative flex-1 min-w-[200px]">
          <Search className="w-3.5 h-3.5 text-[#64748B] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                void handlePlaceSearch();
              }
            }}
            placeholder="Search college, area, or city on map (e.g. Pune, Amravati)..."
            className="input-field pl-8 py-1.5 text-xs min-h-[38px]"
          />
        </div>
        <button
          type="button"
          disabled={searching || searchQuery.trim().length < 2}
          onClick={() => void handlePlaceSearch()}
          className="btn-secondary text-xs py-1.5 px-3 min-h-[38px]"
        >
          {searching ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <MapPin className="w-3.5 h-3.5 text-[#4F46E5]" />}
          Find on Map
        </button>
        {onUseCurrentLocation && (
          <button
            type="button"
            disabled={detectingLocation}
            onClick={onUseCurrentLocation}
            className="btn-secondary text-xs py-1.5 px-3 min-h-[38px]"
          >
            <Crosshair className="w-3.5 h-3.5 text-[#4F46E5]" />
            {detectingLocation ? 'Detecting...' : 'Locate Me'}
          </button>
        )}
      </div>

      {searchError && (
        <p className="text-[11px] text-[#D97706]">{searchError}</p>
      )}

      {/* Real Interactive OpenStreetMap Canvas */}
      <div className="relative rounded-xl overflow-hidden border border-[#E2E8F0] dark:border-[#3F3F46] shadow-sm bg-slate-100 dark:bg-zinc-900">
        <div
          ref={containerRef}
          className="w-full h-72 sm:h-80 z-0"
          aria-label="Interactive Campus Geofence Map"
        />
        <div className="px-3 py-1.5 bg-white/95 dark:bg-zinc-900/95 border-t border-[#E2E8F0] dark:border-[#3F3F46] flex flex-wrap items-center justify-between gap-2 text-[11px] text-[#64748B] dark:text-[#A1A1AA]">
          <span>Click anywhere on the map or drag the blue pin to set exact campus location.</span>
          {hasCoords && (
            <span className="font-mono font-semibold text-[#0F172A] dark:text-[#FAFAFA]">
              {(latitude as number).toFixed(5)}, {(longitude as number).toFixed(5)} &middot; {radiusMeters}m ring
            </span>
          )}
        </div>
      </div>
    </div>
  );
}
