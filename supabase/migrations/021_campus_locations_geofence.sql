-- Attendify 021: Campus & Department Geofence Locations Registry
-- Additive migration adding multi-campus & department-scoped geofence locations
-- while preserving existing institution_settings defaults and all records.

CREATE TABLE IF NOT EXISTS public.campus_locations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL,
  department_id uuid REFERENCES public.departments(id) ON DELETE SET NULL,
  latitude double precision NOT NULL CHECK (latitude BETWEEN -90 AND 90),
  longitude double precision NOT NULL CHECK (longitude BETWEEN -180 AND 180),
  radius_meters integer NOT NULL DEFAULT 100 CHECK (radius_meters BETWEEN 20 AND 5000),
  max_accuracy_meters integer NOT NULL DEFAULT 100 CHECK (max_accuracy_meters BETWEEN 10 AND 1000),
  is_default boolean NOT NULL DEFAULT false,
  is_active boolean NOT NULL DEFAULT true,
  created_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT timezone('utc', now()),
  updated_at timestamptz NOT NULL DEFAULT timezone('utc', now())
);

CREATE INDEX IF NOT EXISTS idx_campus_locations_active
  ON public.campus_locations (is_active, is_default, department_id);

DROP TRIGGER IF EXISTS trg_campus_locations_updated_at ON public.campus_locations;
CREATE TRIGGER trg_campus_locations_updated_at
  BEFORE UPDATE ON public.campus_locations
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

ALTER TABLE public.campus_locations ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Active staff read campus locations" ON public.campus_locations;
CREATE POLICY "Active staff read campus locations"
  ON public.campus_locations
  FOR SELECT
  USING (
    public.is_admin()
    OR EXISTS (
      SELECT 1 FROM public.profiles p
      WHERE p.id = auth.uid() AND p.role IN ('teacher', 'hod', 'admin') AND p.status = 'active'
    )
  );

DROP POLICY IF EXISTS "Admins manage campus locations" ON public.campus_locations;
CREATE POLICY "Admins manage campus locations"
  ON public.campus_locations
  FOR ALL
  USING (public.is_admin())
  WITH CHECK (public.is_admin());

ALTER TABLE public.qr_attendance_tokens
  ADD COLUMN IF NOT EXISTS campus_location_id uuid REFERENCES public.campus_locations(id) ON DELETE SET NULL;

INSERT INTO public.campus_locations (name, latitude, longitude, radius_meters, max_accuracy_meters, is_default, is_active)
SELECT
  COALESCE(NULLIF(trim(campus_name), ''), 'Main Campus'),
  campus_latitude,
  campus_longitude,
  COALESCE(campus_radius_meters, 100),
  COALESCE(max_location_accuracy_meters, 100),
  true,
  true
FROM public.institution_settings
WHERE campus_latitude IS NOT NULL
  AND campus_longitude IS NOT NULL
  AND NOT EXISTS (SELECT 1 FROM public.campus_locations);

GRANT ALL PRIVILEGES ON public.campus_locations TO service_role;
