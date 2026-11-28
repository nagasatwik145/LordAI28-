import { type ReactNode } from "react";
import { cn } from "@/lib/utils";

interface ChatLayoutProps {
  sidebar?: ReactNode;
  children: ReactNode;
  className?: string;
}

export function ChatLayout({ sidebar, children, className }: ChatLayoutProps) {
  return (
    <div className="relative flex h-full w-full overflow-hidden bg-background">
      {sidebar && (
        <aside className="hidden w-80 flex-shrink-0 overflow-hidden border-r border-sky-500/15 bg-slate-950/80 backdrop-blur-xl lg:block">
          {sidebar}
        </aside>
      )}
      <main className={cn("relative flex h-full w-full flex-1 flex-col overflow-hidden", className)}>
        {children}
      </main>
    </div>
  );
}
