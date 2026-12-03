export const musicSelectionSizes = Object.freeze([10, 15, 20]);

export function musicSelectionField(board) {
  if (board === 'albums') return 'albumSelections';
  if (board === 'artists') return 'artistSelections';
  return null;
}

export function normalizeMusicSelections(value, items) {
  const selections = {};
  if (!value || typeof value !== 'object' || Array.isArray(value)) return selections;

  const knownIds = new Set((items ?? []).map((item) => item?.id).filter((id) => typeof id === 'string' && id));
  for (const size of musicSelectionSizes) {
    const ids = Object.hasOwn(value, size) ? value[size] : undefined;
    if (!Array.isArray(ids)) continue;

    const selected = new Set();
    for (const id of ids) {
      if (!knownIds.has(id)) continue;
      selected.add(id);
      if (selected.size >= size) break;
    }
    selections[size] = [...selected];
  }
  return selections;
}

export function musicItemsAtLimit(data, limit, board) {
  const items = data?.items ?? [];
  const field = musicSelectionField(board);
  if (!field) return items.slice();
  if (!musicSelectionSizes.includes(limit) || items.length <= limit) return items.slice(0, limit);

  const selection = normalizeMusicSelections(data[field], items)[limit];
  if (!selection) return items.slice(0, limit);

  const byId = new Map(items.map((item) => [item.id, item]));
  return selection.map((id) => byId.get(id));
}

export { musicSelectionSizes as albumSelectionSizes, normalizeMusicSelections as normalizeAlbumSelections };

export function albumItemsAtLimit(data, limit) {
  return musicItemsAtLimit(data, limit, 'albums');
}
