/** A stored aggregate with the names versions 1 to 4 gave a table's ID and revision, when a table was a Table Session. */
export function withLegacyTableNames<T extends { tableId: string; tableRevision: number }>({ tableId, tableRevision, ...rest }: T) {
  return { ...rest, tableSessionId: tableId, sessionRevision: tableRevision };
}
/** SQL for the `aggregate` column rewritten as `version` (at most 4) named it, for an external persistence fixture. */
export const aggregateAsVersion = (version: 2 | 3 | 4) => `((aggregate - 'tableId' - 'tableRevision') || jsonb_build_object('schemaVersion', ${version}, 'tableSessionId', aggregate->'tableId', 'sessionRevision', aggregate->'tableRevision'))`;
