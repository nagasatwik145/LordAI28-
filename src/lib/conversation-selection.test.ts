import { describe, expect, it } from "vitest";
import {
  countDeletedConversations,
  getVisibleSelectionIds,
  prepareBulkConversationDelete,
  setVisibleConversationSelection,
  toggleConversationSelection,
  validateBulkConversationIds,
} from "./conversation-selection";

const firstId = "11111111-1111-4111-8111-111111111111";
const secondId = "22222222-2222-4222-8222-222222222222";

describe("conversation selection", () => {
  it("selects and deselects an individual conversation", () => {
    expect(toggleConversationSelection([], firstId)).toEqual([firstId]);
    expect(toggleConversationSelection([firstId, secondId], firstId)).toEqual([secondId]);
  });

  it("supports selecting all visible rows and clearing selection", () => {
    const all = setVisibleConversationSelection([firstId], [firstId, secondId], true);
    expect(all).toEqual([firstId, secondId]);
    expect(setVisibleConversationSelection(all, [firstId, secondId], false)).toEqual([]);
    expect(getVisibleSelectionIds([firstId, secondId], [])).toEqual([]);
  });

  it("deduplicates and validates bulk deletion IDs", () => {
    expect(validateBulkConversationIds([firstId, firstId, secondId])).toEqual([firstId, secondId]);
    expect(() => validateBulkConversationIds(["not-an-id"])).toThrow("valid conversations");
    expect(() => validateBulkConversationIds([])).toThrow("valid conversations");
  });

  it("keeps optimistic chats local and counts concurrently deleted rows as already gone", () => {
    const temporaryId = "temp-33333333-3333-4333-8333-333333333333";
    expect(prepareBulkConversationDelete([firstId, temporaryId, firstId])).toEqual({
      ids: [firstId, temporaryId],
      databaseIds: [firstId],
      optimisticIds: [temporaryId],
    });
    expect(prepareBulkConversationDelete([temporaryId]).databaseIds).toEqual([]);
    expect(countDeletedConversations([firstId, secondId, temporaryId], [firstId])).toBe(2);
  });
});
