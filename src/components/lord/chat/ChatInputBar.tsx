import { useState, useRef, useEffect, type KeyboardEvent } from "react";
import { motion } from "framer-motion";
import { Send, Mic, Loader2, Plus, Square } from "lucide-react";
import { cn } from "@/lib/utils";

interface ChatInputBarProps {
  value: string;
  onChange: (value: string) => void;
  onSubmit: () => void;
  busy: boolean;
  onAttachClick?: () => void;
  onVoiceClick?: () => void;
  onStopClick?: () => void;
  placeholder?: string;
}

export function ChatInputBar({
  value,
  onChange,
  onSubmit,
  busy,
  onAttachClick,
  onVoiceClick,
  onStopClick,
  placeholder = "Ask LORD AI anything...",
}: ChatInputBarProps) {
  const taRef = useRef<HTMLTextAreaElement>(null);
  const [focused, setFocused] = useState(false);

  useEffect(() => {
    const ta = taRef.current;
    if (!ta) return;
    ta.style.height = "auto";
    const newHeight = Math.min(ta.scrollHeight, 180);
    ta.style.height = `${newHeight}px`;
  }, [value]);

  const handleKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      onSubmit();
    }
  };

  return (
    <div className="w-full">
      <div className="relative mx-auto max-w-3xl">
        <motion.div
          animate={focused ? { scale: 1.005 } : { scale: 1 }}
          transition={{ duration: 0.18, ease: "easeOut" }}
          className={cn(
            "relative rounded-3xl border transition-all duration-200 chat-glass-pill p-1.5",
            focused
              ? "border-sky-400/60 shadow-[0_0_24px_rgba(14,165,255,0.25)] ring-1 ring-sky-400/40"
              : "border-sky-500/20 hover:border-sky-500/35",
          )}
        >
          <div className="flex items-end gap-2 px-2 py-1">
            {onAttachClick && (
              <button
                type="button"
                onClick={onAttachClick}
                className="flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl border border-sky-500/20 bg-slate-900/60 text-sky-400 transition-all hover:bg-sky-500/15 hover:text-sky-200 active:scale-95"
                aria-label="Attach file"
              >
                <Plus className="h-5 w-5" />
              </button>
            )}

            <textarea
              ref={taRef}
              value={value}
              onChange={(e) => onChange(e.target.value)}
              onKeyDown={handleKeyDown}
              onFocus={() => setFocused(true)}
              onBlur={() => setFocused(false)}
              placeholder={placeholder}
              rows={1}
              className="max-h-[180px] min-h-[44px] min-w-0 flex-1 resize-none bg-transparent px-2 py-2.5 text-sm leading-relaxed text-white outline-none placeholder:text-slate-400"
            />

            <div className="flex items-center gap-1.5 shrink-0">
              {onVoiceClick && !busy && (
                <motion.button
                  type="button"
                  onClick={onVoiceClick}
                  className="flex h-10 w-10 items-center justify-center rounded-2xl border border-sky-500/20 bg-slate-900/60 text-sky-400 transition-all hover:bg-sky-500/15 hover:text-sky-200"
                  aria-label="Voice input"
                  whileHover={{ scale: 1.05 }}
                  whileTap={{ scale: 0.95 }}
                >
                  <Mic className="h-5 w-5" />
                </motion.button>
              )}

              {busy ? (
                <motion.button
                  type="button"
                  onClick={onStopClick ?? onSubmit}
                  className="flex h-10 w-10 items-center justify-center rounded-2xl bg-red-500/80 text-white shadow-[0_0_15px_rgba(239,68,68,0.5)] transition-all hover:bg-red-600"
                  aria-label="Stop generation"
                  whileHover={{ scale: 1.05 }}
                  whileTap={{ scale: 0.95 }}
                >
                  <Square className="h-4 w-4 fill-current" />
                </motion.button>
              ) : (
                <motion.button
                  type="button"
                  onClick={onSubmit}
                  disabled={!value.trim()}
                  className={cn(
                    "flex h-10 w-10 items-center justify-center rounded-2xl text-white transition-all",
                    !value.trim()
                      ? "cursor-not-allowed bg-slate-800/60 text-slate-500"
                      : "bg-gradient-to-r from-sky-500 to-blue-600 text-white shadow-[0_0_18px_rgba(14,165,255,0.4)] hover:shadow-[0_0_24px_rgba(14,165,255,0.6)] active:scale-95",
                  )}
                  aria-label="Send message"
                  whileHover={{ scale: !value.trim() ? 1 : 1.05 }}
                  whileTap={{ scale: !value.trim() ? 1 : 0.95 }}
                >
                  <Send className="h-4 w-4" />
                </motion.button>
              )}
            </div>
          </div>
        </motion.div>
      </div>
    </div>
  );
}
