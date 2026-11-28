import { memo, useCallback, useMemo, useState } from "react";
import { Plus, Trash2, MessageSquare, Search, Pencil, Check, X, Pin } from "lucide-react";
import { cn } from "@/lib/utils";
import { FavoriteStar } from "./FavoriteStar";
import {
  groupConversations,
  searchConversations,
  type ConversationRow,
} from "@/lib/conversation-grouping";

interface ChatSidebarProps {
  currentId: string | null;
  onSelect: (id: string) => void;
  onNew: () => void;
  onDelete: (id: string) => void;
  onRename: (id: string, title: string) => void;
  onPin: (id: string, pinned: boolean) => void;
  onFavorite: (id: string, favorite: boolean) => void;
  conversations: ConversationRow[];
}

export function ChatSidebar({
  currentId,
  onSelect,
  onNew,
  onDelete,
  onRename,
  onPin,
  onFavorite,
  conversations,
}: ChatSidebarProps) {
  const [search, setSearch] = useState("");
  const [editingId, setEditingId] = useState<string | null>(null);
  const [draft, setDraft] = useState("");

  const groups = useMemo(() => {
    const matched = searchConversations(conversations, search);
    return groupConversations(matched);
  }, [conversations, search]);

  const hasResults = groups.length > 0;

  const startEdit = useCallback((c: ConversationRow) => {
    setEditingId(c.id);
    setDraft(c.title);
  }, []);
  const commitEdit = useCallback(() => {
    setEditingId((id) => {
      if (id && draft.trim()) onRename(id, draft.trim());
      return null;
    });
  }, [draft, onRename]);
  const cancelEdit = useCallback(() => setEditingId(null), []);
  const handleSelect = useCallback((id: string) => onSelect(id), [onSelect]);
  const handleDelete = useCallback((id: string) => onDelete(id), [onDelete]);
  const handlePin = useCallback((id: string, pinned: boolean) => onPin(id, pinned), [onPin]);
  const handleFavorite = useCallback(
    (id: string, favorite: boolean) => onFavorite(id, favorite),
    [onFavorite],
  );

  return (
    <div className="flex h-full flex-col gap-3 p-3 bg-slate-950/80 backdrop-blur-xl">
      <button
        onClick={onNew}
        className="flex items-center justify-center gap-2 rounded-2xl bg-gradient-to-r from-sky-500 to-blue-600 px-4 py-2.5 text-xs font-semibold text-white shadow-[0_0_15px_rgba(14,165,255,0.3)] transition-all hover:shadow-[0_0_22px_rgba(14,165,255,0.5)] active:scale-95"
      >
        <Plus className="h-4 w-4" />
        New Chat
      </button>

      <div className="relative">
        <Search className="absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
        <input
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Search chats…"
          className="w-full rounded-xl border border-sky-500/20 bg-slate-900/60 py-2 pl-9 pr-3 text-xs text-white placeholder:text-slate-400 outline-none focus:border-sky-400 focus:ring-1 focus:ring-sky-400/40"
        />
      </div>

      <div className="custom-scrollbar flex-1 space-y-3 overflow-y-auto pr-1">
        {!hasResults ? (
          <p className="py-8 text-center text-xs text-slate-400">
            {search ? "No matches" : "No conversations yet"}
          </p>
        ) : (
          groups.map((group) => (
            <section key={group.id} className="flex flex-col gap-1">
              <h3 className="px-2 pb-1 pt-1 text-[10px] font-mono uppercase tracking-widest text-sky-400/70">
                {group.label}
              </h3>
              <div className="space-y-1">
                {group.conversations.map((conv) => (
                  <ConversationItem
                    key={conv.id}
                    conv={conv}
                    isCurrent={currentId === conv.id}
                    isEditing={editingId === conv.id}
                    draft={draft}
                    setDraft={setDraft}
                    onSelect={handleSelect}
                    onStartEdit={startEdit}
                    onCommitEdit={commitEdit}
                    onCancelEdit={cancelEdit}
                    onDelete={handleDelete}
                    onPin={handlePin}
                    onFavorite={handleFavorite}
                  />
                ))}
              </div>
            </section>
          ))
        )}
      </div>
    </div>
  );
}

interface ConversationItemProps {
  conv: ConversationRow;
  isCurrent: boolean;
  isEditing: boolean;
  draft: string;
  setDraft: (v: string) => void;
  onSelect: (id: string) => void;
  onStartEdit: (c: ConversationRow) => void;
  onCommitEdit: () => void;
  onCancelEdit: () => void;
  onDelete: (id: string) => void;
  onPin: (id: string, pinned: boolean) => void;
  onFavorite: (id: string, favorite: boolean) => void;
}

export const ConversationItem = memo(function ConversationItem({
  conv,
  isCurrent,
  isEditing,
  draft,
  setDraft,
  onSelect,
  onStartEdit,
  onCommitEdit,
  onCancelEdit,
  onDelete,
  onPin,
  onFavorite,
}: ConversationItemProps) {
  const pinned = conv.pinned ?? false;
  const favorite = conv.favorite ?? false;

  return (
    <div
      className={cn(
        "group rounded-xl border px-3 py-2 text-xs transition-all duration-150",
        isCurrent
          ? "border-sky-500/40 bg-sky-500/15 text-sky-200 shadow-[0_0_12px_rgba(14,165,255,0.15)]"
          : "border-white/5 bg-slate-900/40 text-slate-300 hover:bg-slate-800/60 hover:text-white",
      )}
    >
      {isEditing ? (
        <div className="flex items-center gap-1.5">
          <input
            autoFocus
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") onCommitEdit();
              if (e.key === "Escape") onCancelEdit();
            }}
            className="flex-1 rounded-lg border border-sky-500/40 bg-slate-900 px-2 py-1 text-xs text-white outline-none focus:border-sky-400"
          />
          <button onClick={onCommitEdit} className="text-sky-400 hover:text-sky-300 p-1" aria-label="Save">
            <Check className="h-3.5 w-3.5" />
          </button>
          <button onClick={onCancelEdit} className="text-slate-400 hover:text-slate-200 p-1" aria-label="Cancel">
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      ) : (
        <div className="flex items-center justify-between gap-2">
          <button onClick={() => onSelect(conv.id)} className="min-w-0 flex-1 text-left">
            <div className="flex items-center gap-2">
              <MessageSquare className={cn("h-3.5 w-3.5 shrink-0", isCurrent ? "text-sky-400" : "text-slate-400")} />
              <p className="truncate font-medium">{conv.title || "Untitled Chat"}</p>
            </div>
          </button>
          <div className="flex shrink-0 gap-1 opacity-0 transition group-hover:opacity-100">
            <button
              onClick={() => onPin(conv.id, !pinned)}
              aria-label={pinned ? `Unpin ${conv.title}` : `Pin ${conv.title}`}
              className={cn(
                "p-1 transition",
                pinned ? "text-sky-400 opacity-100" : "text-slate-400 hover:text-sky-400",
              )}
            >
              <Pin className="h-3.5 w-3.5" />
            </button>
            <FavoriteStar
              active={favorite}
              onToggle={() => onFavorite(conv.id, !favorite)}
              title={conv.title}
            />
            <button
              onClick={() => onStartEdit(conv)}
              aria-label={`Rename ${conv.title}`}
              className="p-1 text-slate-400 hover:text-sky-400"
            >
              <Pencil className="h-3.5 w-3.5" />
            </button>
            <button
              onClick={() => onDelete(conv.id)}
              aria-label={`Delete ${conv.title}`}
              className="p-1 text-slate-400 hover:text-red-400"
            >
              <Trash2 className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>
      )}
    </div>
  );
});
