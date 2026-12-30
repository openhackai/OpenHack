export const SCANS_PER_PAGE = 50;

export function scanPage<T>(rows: T[], requested: string) {
  const pages = Math.max(1, Math.ceil(rows.length / SCANS_PER_PAGE));
  const parsed = Number(requested);
  const page = Number.isSafeInteger(parsed) && parsed > 0 ? Math.min(parsed, pages) : 1;
  const start = (page - 1) * SCANS_PER_PAGE;
  return {page, pages, rows: rows.slice(start, start + SCANS_PER_PAGE), from: rows.length ? start + 1 : 0, to: Math.min(start + SCANS_PER_PAGE, rows.length)};
}
