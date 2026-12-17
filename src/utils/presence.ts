export function extractPresenceTokenClient(rawInput: string): string {
  const trimmed = rawInput.trim();
  if (!trimmed) return '';
  if (trimmed.includes('pg=') || trimmed.includes('token=')) {
    try {
      const parsed = new URL(
        trimmed.startsWith('http') ? trimmed : `https://attendify.local/?${trimmed.split('?').pop()}`
      );
      const pg = parsed.searchParams.get('pg') || parsed.searchParams.get('token');
      if (pg) return pg.trim();
    } catch {
      const m = trimmed.match(/[?&]?(?:pg|token)=([^&#\s]+)/i);
      if (m?.[1]) return decodeURIComponent(m[1]).trim();
    }
  }
  return trimmed;
}
