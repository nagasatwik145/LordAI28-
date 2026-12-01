/** Helpers for keeping bulk chat actions limited to rows the user can see. */
export function toggleConversationSelection(selectedIds: string[], id: string): string[] {
  return selectedIds.includes(id)
    ? selectedIds.filter((selected) => selected !== id)
    : [...selectedIds, id];
}

export function getVisibleSelectionIds(selectedIds: string[], visibleIds: string[]): string[] {
  const visible = new Set(visibleIds);
  return [...new Set(selectedIds)].filter((id) => visible.has(id));
}

export function setVisibleConversationSelection(
  selectedIds: string[],
  visibleIds: string[],
  selected: boolean,
): string[] {
  const visible = new Set(visibleIds);
  const unchanged = selectedIds.filter((id) => !visible.has(id));
  return selected ? [...new Set([...unchanged, ...visibleIds])] : unchanged;
}

export function validateBulkConversationIds(ids: string[]): string[] {
  const unique = [...new Set(ids)];
  if (
    unique.length === 0 ||
    unique.some(
      (id) =>
        !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(id),
    )
  ) {
    throw new Error("Select one or more valid conversations to delete.");
  }
  return unique;
}

export function prepareBulkConversationDelete(ids: string[]): {
  ids: string[];
  databaseIds: string[];
  optimisticIds: string[];
} {
  const unique = [...new Set(ids)];
  if (unique.length === 0) throw new Error("Select one or more valid conversations to delete.");
  const optimisticIds = unique.filter((id) => id.startsWith("temp-"));
  const databaseIds = unique.filter((id) => !id.startsWith("temp-"));
  if (optimisticIds.some((id) => !/^temp-[0-9a-f-]{36}$/i.test(id))) {
    throw new Error("Select one or more valid conversations to delete.");
  }
  return {
    ids: unique,
    databaseIds: databaseIds.length ? validateBulkConversationIds(databaseIds) : [],
    optimisticIds,
  };
}

export function countDeletedConversations(
  requestedIds: string[],
  deletedDatabaseIds: string[],
): number {
  const requested = new Set(requestedIds);
  return (
    new Set(deletedDatabaseIds.filter((id) => requested.has(id))).size +
    requestedIds.filter((id) => id.startsWith("temp-")).length
  );
}
