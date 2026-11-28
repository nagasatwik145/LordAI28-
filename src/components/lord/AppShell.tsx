import { Link, useLocation, useNavigate } from "@tanstack/react-router";
import { motion, useReducedMotion } from "framer-motion";
import { Settings, LogOut, LogIn, User as UserIcon, Menu, X } from "lucide-react";
import { useEffect, useState, type ReactNode } from "react";
import { useQueryClient } from "@tanstack/react-query";
import type { User } from "@supabase/supabase-js";
import { cn } from "@/lib/utils";
import { supabase } from "@/integrations/supabase/client";
import { ParticleField } from "./ParticleField";
import { HealthHud } from "./HealthHud";
import { NavigationDock } from "./NavigationDock";
import { PRIMARY_NAVIGATION, SECONDARY_NAVIGATION } from "./app-navigation";
import { AppCommandPalette } from "@/features/command-palette/app-command-palette";
import { isAuthorizedHealthCenterUser } from "@/lib/health-center-access";

export function AppShell({ children }: { children: ReactNode }) {
  const location = useLocation();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const path = location.pathname;
  const reduceMotion = useReducedMotion();

  const [user, setUser] = useState<User | null>(null);
  const [guestAccessActive, setGuestAccessActive] = useState(false);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const canAccessHealthCenter = isAuthorizedHealthCenterUser(user);
  const visibleSecondaryNavigation = SECONDARY_NAVIGATION.filter(
    ({ to }) => !guestAccessActive && (to !== "/observability" || canAccessHealthCenter),
  );

  useEffect(() => {
    let savedTheme: string | null = null;
    try {
      savedTheme = window.localStorage.getItem("lord-theme");
    } catch {
      // Storage may be unavailable in private browsing; the default is dark.
    }
    const isLight = savedTheme === "light";
    document.documentElement.classList.toggle("light", isLight);
    document.documentElement.classList.toggle("dark", !isLight);
  }, []);

  useEffect(() => {
    let mounted = true;

    const ensureUserDefaults = async (user: User) => {
      try {
        await supabase.from("profiles").upsert(
          {
            id: user.id,
            email: user.email,
            name:
              ((user.user_metadata as Record<string, unknown>)?.name as string | undefined) ??
              user.email?.split("@")[0] ??
              null,
          },
          { onConflict: "id" },
        );
        await supabase.from("user_settings").upsert(
          {
            user_id: user.id,
          },
          { onConflict: "user_id" },
        );
      } catch (e) {
        console.error("Failed to ensure user profile/settings", e);
      }
    };

    const initializeSession = async () => {
      const { data } = await supabase.auth.getSession();
      if (!mounted) return;
      const user = data.session?.user ?? null;
      setUser(user);
      if (user) {
        await ensureUserDefaults(user);
      }
      try {
        const response = await fetch("/api/guest/session", {
          credentials: "same-origin",
          cache: "no-store",
        });
        const payload = (await response.json().catch(() => null)) as {
          active?: boolean;
          guest?: boolean;
        } | null;
        if (mounted) {
          setGuestAccessActive(Boolean(!user && payload?.guest && payload?.active));
        }
      } catch {
        if (mounted) setGuestAccessActive(false);
      }
    };

    initializeSession();

    const { data: authListener } = supabase.auth.onAuthStateChange((event, session) => {
      const user = session?.user ?? null;
      if (!mounted) return;
      setUser(user);
      if (user) {
        void ensureUserDefaults(user);
      }
      void fetch("/api/guest/session", {
        credentials: "same-origin",
        cache: "no-store",
      })
        .then(async (response) => {
          const payload = (await response.json().catch(() => null)) as {
            active?: boolean;
            guest?: boolean;
          } | null;
          if (mounted) setGuestAccessActive(Boolean(!user && payload?.guest && payload?.active));
        })
        .catch(() => {
          if (mounted) setGuestAccessActive(false);
        });
    });

    return () => {
      mounted = false;
      authListener?.subscription.unsubscribe();
    };
  }, [navigate]);

  const signOut = async () => {
    await qc.cancelQueries();
    qc.clear();
    await supabase.auth.signOut();
    navigate({ to: "/", replace: true });
  };

  const isChatRoute = path === "/chat" || path.startsWith("/chat");

  return (
    <div className="relative min-h-screen w-full overflow-x-hidden bg-background">
      <ParticleField />
      <div className="pointer-events-none fixed inset-0 -z-10 bg-grid opacity-[0.05]" />

      {/* Top mobile-safe header */}
      <header className="mobile-safe-top sticky top-0 z-40 border-b border-sky-500/15 bg-background/85 backdrop-blur-xl">
        <div className="flex items-center justify-between gap-3 px-3.5 py-2.5 sm:gap-4 sm:px-6 md:px-8">
          <div className="flex min-w-0 items-center gap-3">
            <button
              onClick={() => setDrawerOpen(true)}
              className="grid h-9 w-9 shrink-0 place-items-center rounded-xl border border-sky-500/20 bg-slate-900/60 text-sky-400 transition-colors hover:bg-sky-500/10 hover:text-sky-300 md:hidden active:scale-95"
              aria-label="Open navigation"
            >
              <Menu className="h-5 w-5" />
            </button>
            <Link to="/" className="flex min-w-0 items-center gap-2.5">
              <motion.img
                src="/lord-icon.png"
                alt="LORD AI"
                className="h-8 w-8 shrink-0 rounded-full object-contain shadow-[0_0_16px_rgba(14,165,255,0.6)]"
                initial={reduceMotion ? false : { opacity: 0, scale: 0.94 }}
                animate={{ opacity: 1, scale: 1 }}
                whileTap={reduceMotion ? undefined : { scale: 0.95 }}
                transition={{ duration: 0.2 }}
              />
              <div className="min-w-0 leading-tight">
                <div className="truncate font-display text-base font-bold tracking-[0.16em] text-white">
                  LORD
                </div>
                <div className="text-[9px] font-semibold uppercase tracking-[0.38em] text-sky-400">
                  AI
                </div>
              </div>
            </Link>
          </div>

          <div className="flex items-center gap-2">
            <AppCommandPalette />
            {user ? <UserMenu user={user} onSignOut={signOut} /> : <SignInButton />}
          </div>
        </div>
      </header>

      <NavigationDock />

      <main
        className={cn(
          "w-full",
          isChatRoute
            ? "h-[calc(100dvh-57px)] overflow-hidden"
            : "mobile-app-main px-4 pb-28 pt-4 sm:px-6 md:px-8 md:pb-10 md:pl-24",
        )}
      >
        <motion.div
          key={path}
          className={cn("w-full", isChatRoute && "h-full")}
          initial={reduceMotion ? false : { opacity: 0, y: 8 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: reduceMotion ? 0 : 0.2, ease: "easeOut" }}
        >
          {children}
        </motion.div>
      </main>

      {/* Mobile drawer */}
      {drawerOpen && (
        <div className="fixed inset-0 z-50 md:hidden" role="dialog" aria-modal="true">
          <motion.button
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="absolute inset-0 bg-black/75 backdrop-blur-md"
            onClick={() => setDrawerOpen(false)}
            aria-label="Close navigation overlay"
          />
          <motion.aside
            initial={{ x: "-100%" }}
            animate={{ x: 0 }}
            transition={{ type: "spring", damping: 25, stiffness: 260 }}
            className="mobile-safe-top mobile-safe-bottom absolute bottom-0 left-0 top-0 flex w-[min(88vw,22rem)] flex-col gap-4 overflow-y-auto border-r border-sky-500/20 bg-slate-950/95 p-4 backdrop-blur-2xl shadow-[0_0_40px_rgba(0,0,0,0.8)]"
          >
            <div className="flex items-center justify-between pb-2 border-b border-white/10">
              <div className="flex items-center gap-2.5">
                <img src="/lord-icon.png" alt="" className="h-7 w-7 rounded-full shadow-[0_0_12px_rgba(14,165,255,0.5)]" />
                <div>
                  <div className="font-display text-base font-bold text-white tracking-widest">LORD AI</div>
                  <div className="font-mono text-[9px] uppercase tracking-widest text-sky-400/80">
                    Mobile Control
                  </div>
                </div>
              </div>
              <button
                onClick={() => setDrawerOpen(false)}
                className="grid h-9 w-9 place-items-center rounded-xl border border-white/10 bg-white/5 text-muted-foreground transition hover:text-white"
                aria-label="Close navigation"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <HealthHud compact />

            <div className="flex-1 overflow-y-auto space-y-1 py-1">
              <div className="px-2 py-1.5 text-[10px] font-mono uppercase tracking-widest text-sky-400/70">
                Navigation & Features
              </div>
              <ul className="grid gap-1">
                {visibleSecondaryNavigation.map(({ to, label, icon: Icon }) => {
                  const active = to === "/" ? path === "/" : path.startsWith(to);
                  return (
                    <li key={to}>
                      <Link
                        to={to}
                        onClick={() => setDrawerOpen(false)}
                        className={cn(
                          "flex min-h-11 items-center gap-3 rounded-xl px-3 text-sm font-medium transition-all duration-150",
                          active
                            ? "bg-sky-500/15 text-sky-300 border border-sky-500/30 shadow-[0_0_15px_rgba(14,165,255,0.15)]"
                            : "text-slate-300 hover:bg-white/5 hover:text-white",
                        )}
                      >
                        <Icon className={cn("h-4 w-4 shrink-0", active ? "text-sky-400" : "text-slate-400")} />
                        <span className="truncate">{label}</span>
                      </Link>
                    </li>
                  );
                })}
              </ul>
            </div>

            {user && (
              <div className="pt-2 border-t border-white/10 flex items-center justify-between text-xs text-slate-400">
                <span className="truncate font-mono text-[11px]">{user.email}</span>
                <button
                  onClick={signOut}
                  className="flex items-center gap-1.5 text-xs text-red-400 hover:text-red-300"
                >
                  <LogOut className="h-3.5 w-3.5" /> Sign out
                </button>
              </div>
            )}
          </motion.aside>
        </div>
      )}

      {/* Bottom nav bar (mobile) - hidden on chat page to allow floating chat input pill */}
      {!isChatRoute && (
        <nav className="mobile-safe-bottom fixed bottom-0 left-0 right-0 z-40 px-3 pb-2.5 md:hidden">
          <ul
            className="chat-glass-pill grid gap-1 p-1.5 rounded-2xl"
            style={{ gridTemplateColumns: `repeat(${PRIMARY_NAVIGATION.length}, minmax(0, 1fr))` }}
          >
            {PRIMARY_NAVIGATION.map(({ to, label, icon: Icon }) => {
              const active = to === "/" ? path === "/" : path.startsWith(to);
              return (
                <li key={to} className="min-w-0">
                  <Link
                    to={to}
                    className={cn(
                      "flex min-h-11 flex-col items-center justify-center gap-1 rounded-xl px-1 py-1 text-[10px] font-medium transition-all duration-150",
                      active
                        ? "bg-sky-500/20 text-sky-300 shadow-[0_0_12px_rgba(14,165,255,0.2)]"
                        : "text-slate-400 hover:bg-white/5 hover:text-slate-200",
                    )}
                  >
                    <Icon className="h-4 w-4 shrink-0" />
                    <span className="truncate uppercase tracking-wider">{label}</span>
                  </Link>
                </li>
              );
            })}
          </ul>
        </nav>
      )}
    </div>
  );
}

function SignInButton() {
  return (
    <Link
      to="/auth"
      className="inline-flex shrink-0 items-center gap-2 rounded-xl bg-primary px-3.5 py-2 text-xs font-semibold text-primary-foreground transition-colors hover:bg-primary/90"
    >
      <LogIn className="h-3.5 w-3.5" /> Sign in
    </Link>
  );
}

function UserMenu({ user, onSignOut }: { user: User; onSignOut: () => void }) {
  const [open, setOpen] = useState(false);
  const initial =
    (user.user_metadata?.name as string | undefined)?.[0]?.toUpperCase() ??
    user.email?.[0]?.toUpperCase() ??
    "U";
  return (
    <div className="relative shrink-0">
      <button
        onClick={() => setOpen(!open)}
        className="flex h-9 w-9 items-center justify-center rounded-full border border-border/60 bg-background/40 text-sm font-semibold text-primary transition hover:border-primary"
        aria-label="User menu"
      >
        {initial}
      </button>
      {open && (
        <>
          <div className="fixed inset-0 z-40" onClick={() => setOpen(false)} />
          <div className="hud-panel absolute right-0 top-11 z-50 w-56 p-2 text-sm">
            <div className="border-b border-border/40 px-2 py-2 text-xs">
              <div className="flex items-center gap-2 font-medium">
                <UserIcon className="h-3.5 w-3.5 text-primary" />
                <span className="truncate">
                  {(user.user_metadata?.name as string | undefined) ?? "Operator"}
                </span>
              </div>
              <div className="mt-0.5 truncate text-[10px] text-muted-foreground">{user.email}</div>
            </div>
            <Link
              to="/settings"
              onClick={() => setOpen(false)}
              className="flex items-center gap-2 rounded px-2 py-2 text-xs text-muted-foreground transition hover:bg-primary/10 hover:text-primary"
            >
              <Settings className="h-3.5 w-3.5" /> Settings
            </Link>
            <button
              onClick={onSignOut}
              className="flex w-full items-center gap-2 rounded px-2 py-2 text-xs text-muted-foreground transition hover:bg-destructive/10 hover:text-destructive"
            >
              <LogOut className="h-3.5 w-3.5" /> Sign out
            </button>
          </div>
        </>
      )}
    </div>
  );
}
