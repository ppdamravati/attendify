import { useEffect, useMemo, useRef } from 'react';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import { Crosshair, Loader2, MapPin } from 'lucide-react';

interface StudentPresenceMapProps {
  campusName: string;
  campusLatitude: number;
  campusLongitude: number;
  radiusMeters: number;
  maxAccuracyMeters: number;
  studentLocation: { lat: number; lng: number; accuracyMeters: number } | null;
  locating?: boolean;
  onLocateMe: () => void;
}

function haversineMetersClient(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const R = 6_371_000;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) * Math.sin(dLng / 2);
  return Math.round(R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a)));
}

export function StudentPresenceMap({
  campusName,
  campusLatitude,
  campusLongitude,
  radiusMeters,
  maxAccuracyMeters,
  studentLocation,
  locating = false,
  onLocateMe,
}: StudentPresenceMapProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<L.Map | null>(null);
  const campusLayerRef = useRef<L.LayerGroup | null>(null);
  const studentLayerRef = useRef<L.LayerGroup | null>(null);

  const metrics = useMemo(() => {
    if (!studentLocation) return null;
    const distanceMeters = haversineMetersClient(
      studentLocation.lat,
      studentLocation.lng,
      campusLatitude,
      campusLongitude
    );
    const inside = distanceMeters <= radiusMeters;
    const accuracyOk = studentLocation.accuracyMeters <= maxAccuracyMeters;
    return { distanceMeters, inside, accuracyOk };
  }, [campusLatitude, campusLongitude, maxAccuracyMeters, radiusMeters, studentLocation]);

  useEffect(() => {
    if (!containerRef.current || mapRef.current) return;

    const map = L.map(containerRef.current, {
      center: [campusLatitude, campusLongitude],
      zoom: radiusMeters > 400 ? 15 : 17,
      zoomControl: true,
      scrollWheelZoom: false,
    });

    L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
      attribution: '&copy; OpenStreetMap contributors',
      maxZoom: 19,
    }).addTo(map);

    campusLayerRef.current = L.layerGroup().addTo(map);
    studentLayerRef.current = L.layerGroup().addTo(map);
    mapRef.current = map;

    return () => {
      map.remove();
      mapRef.current = null;
      campusLayerRef.current = null;
      studentLayerRef.current = null;
    };
    // Initialize map instance once
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const map = mapRef.current;
    const campusLayer = campusLayerRef.current;
    const studentLayer = studentLayerRef.current;
    if (!map || !campusLayer || !studentLayer) return;

    campusLayer.clearLayers();
    studentLayer.clearLayers();

    const campusPos: [number, number] = [campusLatitude, campusLongitude];
    const safeRadius = Math.max(20, radiusMeters || 100);

    const campusCircle = L.circle(campusPos, {
      radius: safeRadius,
      color: '#4F46E5',
      weight: 2,
      fillColor: '#4F46E5',
      fillOpacity: 0.14,
    }).addTo(campusLayer);

    L.circleMarker(campusPos, {
      radius: 7,
      color: '#FFFFFF',
      weight: 2,
      fillColor: '#4F46E5',
      fillOpacity: 1,
    })
      .bindTooltip(`${campusName} (${safeRadius}m zone)`, { direction: 'top', offset: [0, -8] })
      .addTo(campusLayer);

    if (studentLocation && metrics) {
      const stuPos: [number, number] = [studentLocation.lat, studentLocation.lng];
      const ok = metrics.inside && metrics.accuracyOk;
      const color = ok ? '#059669' : '#DC2626';

      L.circle(stuPos, {
        radius: Math.min(2000, Math.max(5, studentLocation.accuracyMeters)),
        color,
        weight: 1,
        dashArray: '3 3',
        fillColor: color,
        fillOpacity: 0.08,
      }).addTo(studentLayer);

      L.circleMarker(stuPos, {
        radius: 8,
        color: '#FFFFFF',
        weight: 2.5,
        fillColor: color,
        fillOpacity: 1,
      })
        .bindTooltip(
          `You (${metrics.distanceMeters}m away · ±${studentLocation.accuracyMeters}m)`,
          { permanent: true, direction: 'top', offset: [0, -10] }
        )
        .addTo(studentLayer);

      L.polyline([campusPos, stuPos], {
        color,
        weight: 2,
        dashArray: '5 4',
      }).addTo(studentLayer);

      const bounds = campusCircle.getBounds().extend(stuPos);
      map.fitBounds(bounds, { padding: [36, 36], maxZoom: 18, animate: true });
    } else {
      map.setView(campusPos, safeRadius > 400 ? 15 : 17, { animate: true });
    }
  }, [campusLatitude, campusLongitude, campusName, metrics, radiusMeters, studentLocation]);

  return (
    <div className="rounded-xl border border-[#E2E8F0] dark:border-[#3F3F46] overflow-hidden bg-white dark:bg-zinc-900" data-testid="student-presence-map">
      <div className="px-3 py-2 border-b border-[#E2E8F0] dark:border-[#3F3F46] flex flex-wrap items-center justify-between gap-2 text-xs">
        <div className="flex items-center gap-1.5 font-semibold">
          <MapPin className="w-3.5 h-3.5 text-[#4F46E5]" />
          <span>Campus Boundary &amp; Your Location</span>
        </div>
        <button
          type="button"
          disabled={locating}
          onClick={onLocateMe}
          className="btn-secondary text-[11px] py-1 px-2.5 min-h-[30px]"
        >
          {locating ? <Loader2 className="w-3 h-3 animate-spin" /> : <Crosshair className="w-3 h-3 text-[#4F46E5]" />}
          {locating ? 'Locating...' : studentLocation ? 'Refresh My GPS' : 'Show Where I Am'}
        </button>
      </div>

      <div ref={containerRef} className="w-full h-48 sm:h-56 z-0" aria-label="Student Campus Presence Map" />

      <div className="px-3 py-2 border-t border-[#E2E8F0] dark:border-[#3F3F46] flex flex-wrap items-center justify-between gap-2 text-[11px]">
        {metrics && studentLocation ? (
          <span
            className={`font-semibold ${
              metrics.inside && metrics.accuracyOk ? 'text-[#059669]' : 'text-[#DC2626]'
            }`}
          >
            {metrics.inside && metrics.accuracyOk
              ? `Inside ${campusName} zone (${metrics.distanceMeters}m from center · ±${studentLocation.accuracyMeters}m accuracy)`
              : !metrics.inside
              ? `Outside ${campusName} zone (${metrics.distanceMeters}m away, allowed ${radiusMeters}m)`
              : `GPS accuracy too wide (±${studentLocation.accuracyMeters}m, max ${maxAccuracyMeters}m)`}
          </span>
        ) : (
          <span className="text-[#64748B] dark:text-[#A1A1AA]">
            Blue ring shows allowed {radiusMeters}m boundary. Tap &ldquo;Show Where I Am&rdquo; or &ldquo;Verify Campus &amp; Scan QR&rdquo; to plot your GPS position.
          </span>
        )}
        <span className="text-[10px] text-[#64748B] dark:text-[#A1A1AA]">Private to your device</span>
      </div>
    </div>
  );
}
