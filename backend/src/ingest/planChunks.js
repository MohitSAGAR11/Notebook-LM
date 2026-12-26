/**
 * Match a document's new chunks to its stored ones by hash, one for one, so
 * repeated passages keep as many rows as they have copies. Stored rows that are
 * reused keep their ids, and with them the conflicts that point at them.
 * @param {{ id: string, hash: string }[]} stored in document order
 * @param {{ text: string, heading: string | null, page: number | null, hash: string }[]} chunks
 */
export function planChunks(stored, chunks) {
  const available = Map.groupBy(stored, (row) => row.hash);
  const placed = chunks.map((chunk, index) => ({ ...chunk, index, id: available.get(chunk.hash)?.shift()?.id }));
  return {
    kept: placed.filter((chunk) => chunk.id),
    added: placed.filter((chunk) => !chunk.id),
    removedIds: [...available.values()].flat().map((row) => row.id),
  };
}
