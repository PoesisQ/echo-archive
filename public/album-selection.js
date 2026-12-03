export const albumSelectionSizes = Object.freeze([10, 15, 20]);

export function normalizeAlbumSelections(value, items) {
  const selections = {};
  if (!value || typeof value !== 'object' || Array.isArray(value)) return selections;

  const knownIds = new Set((items ?? []).map((item) => item?.id).filter((id) => typeof id === 'string' && id));
  for (const size of albumSelectionSizes) {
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

export function albumItemsAtLimit(data, limit) {
  const items = data?.items ?? [];
  if (!albumSelectionSizes.includes(limit) || items.length <= limit) return items.slice(0, limit);

  const selection = normalizeAlbumSelections(data.albumSelections, items)[limit];
  if (!selection) return items.slice(0, limit);

  const byId = new Map(items.map((item) => [item.id, item]));
  return selection.map((id) => byId.get(id));
}
