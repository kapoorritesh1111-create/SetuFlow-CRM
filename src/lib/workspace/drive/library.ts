const isDriveUuid = (id: unknown): id is string => typeof id === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id);

export const DRIVE_LIBRARY_PAGE_SIZE = 24;
export const DRIVE_LIBRARY_MAX_PAGE = 500;
export const DRIVE_LIBRARY_MAX_QUERY = 100;
export const DRIVE_LIBRARY_SORTS = ['newest', 'oldest', 'name'] as const;
export type DriveLibrarySort = typeof DRIVE_LIBRARY_SORTS[number];
export type DriveLibraryQuery = { query: string; sort: DriveLibrarySort; page: number; folderId?: string | null; trash?: true };
export type DriveLibraryFile = { id: string; filename: string; size_bytes: number };
export type DriveLibraryPage = { files: DriveLibraryFile[]; hasMore: boolean };
export const DEFAULT_DRIVE_LIBRARY_QUERY: DriveLibraryQuery = { query: '', sort: 'newest', page: 1 };

export function parseDriveLibraryQuery(input: unknown): DriveLibraryQuery | null {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return null;
  if (Object.keys(input).some(key => !['query', 'sort', 'page', 'folderId', 'trash'].includes(key))) return null;
  const { query, sort, page, folderId, trash } = input as Partial<DriveLibraryQuery>;
  if (typeof query !== 'string' || query.length > DRIVE_LIBRARY_MAX_QUERY || /[\x00-\x1f\x7f]/.test(query)
    || typeof page !== 'number' || !Number.isInteger(page) || page < 1 || page > DRIVE_LIBRARY_MAX_PAGE
    || !sort || !DRIVE_LIBRARY_SORTS.includes(sort)
    || (trash !== undefined && (trash !== true || folderId !== undefined))
    || (folderId !== undefined && folderId !== null && !isDriveUuid(folderId))) return null;
  return { query: query.trim(), sort, page, ...(trash ? { trash } : {}), ...(folderId === undefined ? {} : { folderId }) };
}

export function driveLibraryRange(page: number) {
  const from = (page - 1) * DRIVE_LIBRARY_PAGE_SIZE;
  // PostgREST's end is inclusive; the final row signals another page.
  return { from, to: from + DRIVE_LIBRARY_PAGE_SIZE };
}

export function driveLibraryFilenamePattern(query: string) {
  // Postgres ARE director: treat the entire remaining pattern as literal text.
  // PostgREST's imatch operator maps it to case-insensitive PostgreSQL ~*.
  return '***=' + query;
}
