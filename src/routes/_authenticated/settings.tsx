import { createFileRoute } from "@tanstack/react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { AnimatePresence, motion, type Variants } from "framer-motion";
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import type { LucideIcon } from "lucide-react";

import { AppShell } from "@/components/lord/AppShell";
import { TokenUsagePanel } from "@/components/lord/TokenUsagePanel";
import { getUserSettings, updateUserSettings } from "@/lib/user-settings.functions";
import { supabase } from "@/integrations/supabase/client";
import { useTokenUsage } from "@/lib/token-usage-store";
import { getModelDef } from "@/components/lord/chat/input/models";
import { emitDashboardEvent } from "@/lib/dashboard-service";
import { cn } from "@/lib/utils";
import {
  MEMORY_CATEGORIES,
  MEMORY_CATEGORY_LABELS,
  type MemoryCategory,
  type MemoryRecord,
  type MemorySettings,
} from "@/lib/memory";
import {
  useMemories,
  useMemorySettings,
  useUpdateMemorySettings,
  useClearMemories,
} from "@/lib/memory";
import {
  Loader2,
  Trash2,
  Download,
  Brain,
  ShieldCheck,
  ShieldOff,
  Eye,
  EyeOff,
  User,
  Mail,
  Fingerprint,
  Crown,
  Palette,
  Activity,
  Layers,
  Clock,
  ChevronDown,
  Pin,
  Target,
  Calendar,
  Image as ImageIcon,
  Play,
  Check,
  Volume2,
  Square,
} from "lucide-react";
import { Link } from "@tanstack/react-router";
import {
  getImageGenDefaults,
  setImageGenDefaults,
  type ImageSizePreset,
} from "@/lib/image-settings";
import { IMAGE_MODEL_REGISTRY, DEFAULT_IMAGE_MODEL_ID } from "@/lib/ai/image";
import { authenticatedFetch } from "@/lib/authenticated-fetch";
import { toast } from "sonner";
import { useWakeWord } from "@/components/lord/WakeWordProvider";
import { FISH_VOICES, LORD_DEFAULT_VOICE_ID } from "@/lib/voice/fish-voice-catalog";
import { DEFAULT_VOICE_RATE } from "@/lib/voice/preferences";
import {
  VOICE_RECOGNITION_LANGUAGES,
  VOICE_RECOGNITION_LANGUAGE_KEY,
} from "@/lib/voice/recognition-language";

export const Route = createFileRoute("/_authenticated/settings")({
  head: () => ({ meta: [{ title: "LORD — Settings" }] }),
  component: SettingsPage,
});

const MODE_KEYS = ["fast", "balanced", "reasoning", "coding", "creative"] as const;
const THEME_KEYS = ["dark", "light"] as const;

const containerVariants: Variants = {
  hidden: { opacity: 0 },
  visible: { opacity: 1, transition: { staggerChildren: 0.05 } },
};

const itemVariants: Variants = {
  hidden: { opacity: 0, y: 16 },
  visible: { opacity: 1, y: 0, transition: { type: "spring", stiffness: 280, damping: 24 } },
};

function useCollapsibleState(key: string, defaultOpen: boolean) {
  const [open, setOpen] = useState(() => {
    if (typeof window === "undefined") return defaultOpen;
    const stored = window.localStorage.getItem(key);
    return stored === null ? defaultOpen : stored === "1";
  });

  const toggle = useCallback(() => {
    setOpen((prev) => {
      const next = !prev;
      if (typeof window !== "undefined") {
        window.localStorage.setItem(key, next ? "1" : "0");
      }
      return next;
    });
  }, [key]);

  return [open, toggle] as const;
}

function CollapsibleCard({
  storageKey,
  defaultOpen,
  icon: Icon,
  title,
  subtitle,
  summary,
  children,
}: {
  storageKey: string;
  defaultOpen: boolean;
  icon: LucideIcon;
  title: string;
  subtitle: string;
  summary: string;
  children: ReactNode;
}) {
  const [open, toggle] = useCollapsibleState(storageKey, defaultOpen);

  return (
    <motion.section
      variants={itemVariants}
      className="hud-panel relative overflow-hidden rounded-xl"
    >
      <motion.button
        type="button"
        onClick={toggle}
        aria-expanded={open}
        className="group relative flex w-full cursor-pointer items-center gap-3 rounded-xl border border-transparent px-6 py-5 text-left transition-all duration-200 hover:border-[color:var(--hud)]/30 hover:bg-[color:var(--hud)]/[0.04] hover:shadow-[0_0_18px_var(--hud)]"
      >
        <div className="pointer-events-none absolute inset-0 rounded-xl bg-gradient-to-br from-[color:var(--hud)]/5 via-transparent to-transparent opacity-0 transition-opacity duration-200 group-hover:opacity-100" />
        <div className="relative grid h-8 w-8 shrink-0 place-items-center rounded-lg border border-[color:var(--hud)]/20 bg-[color:var(--hud)]/10 transition-shadow duration-200 group-hover:shadow-[0_0_14px_var(--hud)]">
          <Icon className="h-4 w-4 text-[color:var(--hud)]" />
        </div>
        <div className="relative min-w-0 flex-1">
          <h3 className="font-display text-sm font-semibold uppercase tracking-wider gradient-text">
            {title}
          </h3>
          <p className="truncate text-[10px] text-muted-foreground">{open ? subtitle : summary}</p>
        </div>
        <motion.div
          className="relative text-muted-foreground"
          animate={{ rotate: open ? 180 : 0 }}
          transition={{ duration: 0.3, ease: "easeInOut" }}
        >
          <ChevronDown className="h-5 w-5" />
        </motion.div>
      </motion.button>

      <AnimatePresence initial={false}>
        {open && (
          <motion.div
            key="body"
            initial={{ height: 0, opacity: 0, y: -8 }}
            animate={{ height: "auto", opacity: 1, y: 0 }}
            exit={{ height: 0, opacity: 0, y: -8 }}
            transition={{ duration: 0.3, ease: "easeInOut" }}
            className="overflow-hidden"
          >
            <div className="relative border-t border-border/30 px-6 py-5">{children}</div>
          </motion.div>
        )}
      </AnimatePresence>
    </motion.section>
  );
}

function SettingsToggle({
  icon: Icon,
  label,
  description,
  checked,
  disabled,
  onChange,
}: {
  icon: LucideIcon;
  label: string;
  description: string;
  checked: boolean;
  disabled?: boolean;
  onChange: (v: boolean) => void;
}) {
  return (
    <div className="flex items-center justify-between gap-3">
      <div className="flex min-w-0 items-start gap-2">
        <Icon className="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground" />
        <div className="min-w-0">
          <p className="text-sm">{label}</p>
          <p className="text-[10px] text-muted-foreground">{description}</p>
        </div>
      </div>
      <button
        role="switch"
        aria-checked={checked}
        disabled={disabled}
        onClick={() => onChange(!checked)}
        className={cn(
          "relative h-5 w-9 shrink-0 rounded-full transition-colors disabled:opacity-50",
          checked ? "bg-[color:var(--hud)]" : "bg-border/60",
        )}
      >
        <span
          className={cn(
            "absolute top-0.5 h-4 w-4 rounded-full bg-background transition-transform",
            checked ? "translate-x-4" : "translate-x-0.5",
          )}
        />
      </button>
    </div>
  );
}

function SettingsCategory({
  id,
  title,
  description,
  children,
}: {
  id: string;
  title: string;
  description: string;
  children: ReactNode;
}) {
  return (
    <section id={id} className="scroll-mt-6">
      <header className="mb-4 border-b border-border/50 pb-3">
        <h2 className="font-display text-lg font-semibold tracking-wide text-foreground">
          {title}
        </h2>
        <p className="mt-1 text-sm text-muted-foreground">{description}</p>
      </header>
      <div className="space-y-4">{children}</div>
    </section>
  );
}

function SettingsPage() {
  const fetchSettings = useServerFn(getUserSettings);
  const saveSettings = useServerFn(updateUserSettings);
  const qc = useQueryClient();

  const {
    data,
    isLoading,
    error: settingsError,
    refetch: refetchSettings,
  } = useQuery({
    queryKey: ["user_settings"],
    queryFn: () => fetchSettings(),
  });
  const { user } = Route.useRouteContext();

  const { latest: latestUsage } = useTokenUsage();
  const { data: analyticsConsent, refetch: refetchAnalyticsConsent } = useQuery({
    queryKey: ["analytics-consent"],
    queryFn: async () => {
      const response = await authenticatedFetch("/api/analytics/consent");
      if (!response.ok) throw new Error("Could not load analytics preference.");
      return ((await response.json()) as { enabled: boolean }).enabled;
    },
  });
  const { data: voiceCatalog } = useQuery({
    queryKey: ["fish-voice-catalog"],
    queryFn: async () => {
      const response = await authenticatedFetch("/api/voice/catalog", { cache: "no-store" });
      if (!response.ok) throw new Error("Could not load voice catalog.");
      return (await response.json()) as {
        voices: Array<{
          id: string;
          name: string;
          description: string;
          category: string;
          is_default?: boolean;
        }>;
        canManage: boolean;
      };
    },
  });

  const [defaultMode, setDefaultMode] = useState("balanced");
  const [voiceRate, setVoiceRate] = useState(DEFAULT_VOICE_RATE);
  const [autoSpeak, setAutoSpeak] = useState(true);
  const [voiceId, setVoiceId] = useState<string>(LORD_DEFAULT_VOICE_ID);
  const [loadingPreviewVoiceId, setLoadingPreviewVoiceId] = useState<string | null>(null);
  const [playingPreviewVoiceId, setPlayingPreviewVoiceId] = useState<string | null>(null);
  const [previewError, setPreviewError] = useState<{ voiceId: string; message: string } | null>(
    null,
  );
  const previewAudioRef = useRef<HTMLAudioElement | null>(null);
  const previewUrlRef = useRef<string | null>(null);
  const previewRequestIdRef = useRef(0);
  const [notifications, setNotifications] = useState(true);
  const [theme, setTheme] = useState("dark");
  const [imgDefaults, setImgDefaults] = useState(getImageGenDefaults());
  const wake = useWakeWord();
  const [voicePreferenceError, setVoicePreferenceError] = useState("");
  const [voicePreferenceSaved, setVoicePreferenceSaved] = useState(false);
  const [savingVoicePreferences, setSavingVoicePreferences] = useState(false);
  const [recognitionLanguage, setRecognitionLanguage] = useState("system");

  useEffect(() => {
    try {
      setRecognitionLanguage(
        window.localStorage.getItem(VOICE_RECOGNITION_LANGUAGE_KEY) ?? "system",
      );
    } catch {
      setRecognitionLanguage("system");
    }
  }, []);

  useEffect(() => {
    if (!data || typeof data === "string") return;
    const settings = data as {
      default_mode: string;
      voice_rate: number;
      auto_speak: boolean;
      voice_id: string | null;
      notifications_enabled: boolean;
      theme: string;
    };
    const allowedVoiceIds = new Set<string>(FISH_VOICES.map((voice) => voice.id));
    setDefaultMode(settings.default_mode ?? "balanced");
    setVoiceRate(Number(settings.voice_rate ?? DEFAULT_VOICE_RATE));
    setAutoSpeak(settings.auto_speak ?? true);
    setVoiceId(
      settings.voice_id && allowedVoiceIds.has(settings.voice_id)
        ? settings.voice_id
        : LORD_DEFAULT_VOICE_ID,
    );
    setNotifications(settings.notifications_enabled ?? true);
    const savedTheme = settings.theme ?? "dark";
    setTheme(savedTheme);
    if (typeof window !== "undefined") {
      try {
        window.localStorage.setItem("lord-theme", savedTheme);
      } catch {
        // Keep the current page theme even when storage is unavailable.
      }
      document.documentElement.classList.toggle("light", savedTheme === "light");
      document.documentElement.classList.toggle("dark", savedTheme !== "light");
    }
  }, [data]);

  const cleanupPreview = useCallback(() => {
    previewRequestIdRef.current += 1;
    if (previewAudioRef.current) {
      previewAudioRef.current.pause();
      previewAudioRef.current.currentTime = 0;
      previewAudioRef.current.onended = null;
      previewAudioRef.current.onerror = null;
      previewAudioRef.current.src = "";
      previewAudioRef.current = null;
    }
    if (previewUrlRef.current) {
      URL.revokeObjectURL(previewUrlRef.current);
      previewUrlRef.current = null;
    }
    setLoadingPreviewVoiceId(null);
    setPlayingPreviewVoiceId(null);
  }, []);

  useEffect(() => () => cleanupPreview(), [cleanupPreview]);

  const { data: memories = [], isLoading: memoriesLoading } = useMemories(user?.id);
  const { data: memorySettings } = useMemorySettings(user?.id);
  const clearMemories = useClearMemories(user?.id);
  const updateMemorySettings = useUpdateMemorySettings(user?.id);

  const mutation = useMutation({
    mutationFn: (vars: {
      default_mode: string;
      voice_rate: number;
      auto_speak: boolean;
      notifications_enabled: boolean;
    }) =>
      saveSettings({
        data: {
          default_mode: vars.default_mode as (typeof MODE_KEYS)[number],
          voice_rate: vars.voice_rate,
          auto_speak: vars.auto_speak,
          notifications_enabled: vars.notifications_enabled,
        },
      }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["user_settings"] }),
    onError: () => {
      toast.error("Could not save your preferences.");
      void qc.invalidateQueries({ queryKey: ["user_settings"] });
    },
  });

  const themeMutation = useMutation({
    mutationFn: (newTheme: string) =>
      saveSettings({ data: { theme: newTheme as "dark" | "light" } }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["user_settings"] });
      emitDashboardEvent("all");
    },
    onError: () => {
      toast.error("Could not save the theme preference.");
      void qc.invalidateQueries({ queryKey: ["user_settings"] });
    },
  });

  const voiceMutation = useMutation({
    mutationFn: async (nextVoiceId: string) => {
      await saveSettings({ data: { voice_id: nextVoiceId } });
      return nextVoiceId;
    },
    onSuccess: (nextVoiceId) => {
      setVoiceId(nextVoiceId);
      void qc.invalidateQueries({ queryKey: ["user_settings"] });
      toast.success("Voice preference saved");
    },
    onError: () => toast.error("Could not save your voice preference"),
  });

  const voiceOptions = useMemo(() => {
    const fromCatalog = voiceCatalog?.voices?.length ? voiceCatalog.voices : [...FISH_VOICES];
    const allowed = new Set<string>(FISH_VOICES.map((voice) => voice.id));
    const filtered = fromCatalog.filter((voice) => allowed.has(voice.id));
    const byId = new Map<string, (typeof filtered)[number]>(
      filtered.map((voice) => [voice.id, voice]),
    );
    return FISH_VOICES.map((voice) => byId.get(voice.id) ?? { ...voice });
  }, [voiceCatalog?.voices]);

  const saveVoicePreferenceChanges = async () => {
    setSavingVoicePreferences(true);
    setVoicePreferenceError("");
    setVoicePreferenceSaved(false);
    try {
      await wake.saveVoicePreferences({ auto_speak: autoSpeak, voice_rate: voiceRate });
      setVoicePreferenceSaved(true);
      toast.success("Speech preferences saved");
    } catch (error) {
      setVoicePreferenceError(
        error instanceof Error ? error.message : "Could not save speech preferences.",
      );
    } finally {
      setSavingVoicePreferences(false);
    }
  };

  const stopPreview = useCallback(() => {
    cleanupPreview();
  }, [cleanupPreview]);

  const previewVoice = async (id: string, retry = false) => {
    if (!retry && (loadingPreviewVoiceId === id || playingPreviewVoiceId === id)) {
      stopPreview();
      return;
    }

    cleanupPreview();
    const requestId = ++previewRequestIdRef.current;
    setPreviewError(null);
    setLoadingPreviewVoiceId(id);

    try {
      const response = await authenticatedFetch("/api/voice/tts", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          text: "Hello, I am LORD. How can I help you today?",
          speed: voiceRate,
          voiceId: id,
        }),
      });

      if (requestId !== previewRequestIdRef.current) return;

      if (!response.ok) {
        let message = "Voice preview is unavailable right now.";
        try {
          const data = await response.json();
          if (data && typeof data.message === "string" && data.message) {
            message = data.message;
          }
        } catch {
          // Keep fallback message when response body is not JSON.
        }
        throw new Error(message);
      }

      const contentType = response.headers.get("content-type") || "audio/mpeg";
      const blob = await response.blob();
      if (requestId !== previewRequestIdRef.current) return;
      if (!blob.size) {
        throw new Error("Voice preview returned empty audio.");
      }

      const url = URL.createObjectURL(blob.type ? blob : new Blob([blob], { type: contentType }));
      previewUrlRef.current = url;
      const audio = new Audio(url);
      audio.preload = "auto";
      previewAudioRef.current = audio;

      audio.onended = () => {
        if (requestId !== previewRequestIdRef.current) return;
        cleanupPreview();
      };
      audio.onerror = () => {
        if (requestId !== previewRequestIdRef.current) return;
        cleanupPreview();
        const message = "Voice preview could not be played in this browser.";
        setPreviewError({ voiceId: id, message });
        toast.error(message);
      };

      await audio.play();
      if (requestId !== previewRequestIdRef.current) return;
      setLoadingPreviewVoiceId(null);
      setPlayingPreviewVoiceId(id);
    } catch (error) {
      if (requestId !== previewRequestIdRef.current) return;
      cleanupPreview();
      const message =
        error instanceof Error && error.message
          ? error.message
          : "Voice preview is unavailable right now.";
      setPreviewError({ voiceId: id, message });
      toast.error(message);
    }
  };

  const analytics = useMemo(() => {
    const total = memories.length;
    const pinned = memories.filter((m) => m.pinned).length;
    const counts: Record<MemoryCategory, number> = {
      profile: 0,
      preference: 0,
      fact: 0,
      project: 0,
      note: 0,
    };
    memories.forEach((m) => {
      if (m.category in counts) counts[m.category as MemoryCategory]++;
    });
    const sorted = [...memories].sort(
      (a, b) => new Date(a.created_at).getTime() - new Date(b.created_at).getTime(),
    );
    const newest = sorted.length ? sorted[sorted.length - 1].created_at : null;
    const oldest = sorted.length ? sorted[0].created_at : null;
    const diversity = Object.values(counts).filter((v) => v > 0).length;
    const health =
      total > 0
        ? Math.min(
            100,
            Math.round((pinned / total) * 35 + (diversity / 5) * 35 + Math.min(total / 20, 1) * 30),
          )
        : 0;
    return { total, pinned, counts, newest, oldest, health };
  }, [memories]);

  const exportMemories = () => {
    const payload = {
      exportedAt: new Date().toISOString(),
      userId: user?.id,
      count: memories.length,
      memories: memories.map((m) => ({
        content: m.content,
        category: m.category,
        pinned: m.pinned,
        confidence: m.confidence,
        source: m.source,
        created_at: m.created_at,
      })),
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `lord-memories-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const clearAllMemories = async () => {
    if (!confirm("Delete ALL your memories? This cannot be undone.")) return;
    try {
      await clearMemories.mutateAsync();
      emitDashboardEvent("memory");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not update memory settings.");
    }
  };

  const setMemorySetting = async (
    patch: Partial<Omit<MemorySettings, "user_id" | "updated_at">>,
  ) => {
    try {
      await updateMemorySettings.mutateAsync(patch);
    } catch {
      /* ignore */
    }
  };

  const wipe = () => {
    if (!confirm("Clear local LORD cache (memories cache, tasks, goals)?")) return;
    if (typeof window === "undefined") return;
    Object.keys(localStorage)
      .filter((k) => k.startsWith("lord:"))
      .forEach((k) => localStorage.removeItem(k));
    location.reload();
  };

  const signOut = async () => {
    await qc.cancelQueries();
    qc.clear();
    await supabase.auth.signOut();
    window.location.replace("/");
  };

  return (
    <AppShell>
      <AnimatePresence mode="wait">
        {isLoading ? (
          <motion.div
            key="loading"
            variants={containerVariants}
            initial="hidden"
            animate="visible"
            className="space-y-6"
          >
            {[0, 1, 2, 3, 4].map((i) => (
              <div key={i} className="hud-panel rounded-xl p-6">
                <div className="mb-4 h-5 w-40 animate-pulse rounded-md bg-primary/10" />
                <div className="mb-3 h-4 w-2/3 animate-pulse rounded-md bg-primary/5" />
                <div className="h-32 w-full animate-pulse rounded-lg bg-primary/5" />
              </div>
            ))}
          </motion.div>
        ) : settingsError ? (
          <div className="hud-panel rounded-xl border border-destructive/30 p-5" role="alert">
            <p className="font-medium text-foreground">Could not load your saved settings.</p>
            <p className="mt-1 text-sm text-muted-foreground">
              Your preferences were not changed. Try loading them again.
            </p>
            <button
              type="button"
              onClick={() => void refetchSettings()}
              className="mt-4 min-h-10 rounded-lg border border-border/60 px-4 text-sm hover:border-primary/50"
            >
              Retry
            </button>
          </div>
        ) : (
          <motion.div
            key="content"
            variants={containerVariants}
            initial="hidden"
            animate="visible"
            className="mx-auto max-w-7xl space-y-6 pb-10"
          >
            <motion.div variants={itemVariants}>
              <h1 className="font-display text-3xl tracking-wide gradient-text text-glow">
                Settings
              </h1>
              <p className="mt-1.5 text-sm text-muted-foreground">
                Manage your account, voice, preferences, memory, usage, and privacy.
              </p>
            </motion.div>

            <div className="grid gap-6 lg:grid-cols-[190px_minmax(0,1fr)]">
              <nav
                aria-label="Settings categories"
                className="flex gap-2 overflow-x-auto pb-1 lg:sticky lg:top-4 lg:h-fit lg:flex-col lg:overflow-visible"
              >
                {[
                  ["account", "Account"],
                  ["voice", "Voice & Speech"],
                  ["appearance", "Appearance"],
                  ["personalization", "AI Personalization"],
                  ["memory", "Memory & Knowledge"],
                  ["providers", "AI & Providers"],
                  ["usage", "Usage"],
                  ["privacy", "Privacy & Security"],
                ].map(([id, label]) => (
                  <a
                    key={id}
                    href={`#${id}`}
                    className="shrink-0 rounded-lg border border-border/50 bg-background/30 px-3 py-2 text-xs text-muted-foreground transition-colors hover:border-primary/40 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring lg:w-full"
                  >
                    {label}
                  </a>
                ))}
              </nav>
              <div className="min-w-0 space-y-8">
                <SettingsCategory
                  id="account"
                  title="Account"
                  description="Your profile, sign-in details, and account actions."
                >
                  {/* Account — always expanded */}
                  <motion.section variants={itemVariants}>
                    <div className="hud-panel relative overflow-hidden rounded-xl p-6">
                      <div className="pointer-events-none absolute inset-0 bg-gradient-to-br from-[color:var(--hud)]/5 via-transparent to-transparent" />
                      <div className="relative flex items-center gap-4">
                        <div className="relative grid h-14 w-14 shrink-0 place-items-center rounded-full border border-[color:var(--hud)]/40 bg-background/40 shadow-[0_0_24px_var(--hud)]">
                          <User className="h-7 w-7 text-[color:var(--hud)]" />
                          <div className="absolute -bottom-0.5 -right-0.5 h-4 w-4 rounded-full border-2 border-background bg-[color:var(--hud-success)]" />
                        </div>
                        <div className="min-w-0">
                          <h2 className="font-display text-lg font-semibold gradient-text">
                            {(user?.user_metadata?.name as string | undefined) ??
                              user?.email?.split("@")[0] ??
                              "LORD Operator"}
                          </h2>
                          <span className="mt-1.5 inline-flex items-center gap-1 rounded-full border border-[color:var(--hud)]/30 bg-[color:var(--hud)]/15 px-2.5 py-0.5 text-[10px] font-semibold uppercase tracking-widest text-[color:var(--hud)] shadow-[0_0_10px_var(--hud)]">
                            <Crown className="h-3 w-3" />
                            Premium
                          </span>
                        </div>
                      </div>

                      <div className="relative mt-5 grid gap-3 sm:grid-cols-2">
                        <div className="group flex items-center gap-3 rounded-lg border border-border/60 bg-background/30 p-3.5 transition-colors duration-200 hover:border-[color:var(--hud)]/30">
                          <Mail className="h-4 w-4 text-muted-foreground transition-colors group-hover:text-[color:var(--hud)]" />
                          <div className="min-w-0">
                            <p className="text-[10px] uppercase tracking-widest text-muted-foreground">
                              Email
                            </p>
                            <p className="truncate font-mono text-sm text-foreground/90">
                              {user?.email ?? "—"}
                            </p>
                          </div>
                        </div>
                        <div className="group flex items-center gap-3 rounded-lg border border-border/60 bg-background/30 p-3.5 transition-colors duration-200 hover:border-[color:var(--hud)]/30">
                          <Fingerprint className="h-4 w-4 text-muted-foreground transition-colors group-hover:text-[color:var(--hud)]" />
                          <div className="min-w-0">
                            <p className="text-[10px] uppercase tracking-widest text-muted-foreground">
                              User ID
                            </p>
                            <p className="truncate font-mono text-xs text-foreground/70">
                              {user?.id ? `${user.id.slice(0, 8)}…${user.id.slice(-4)}` : "—"}
                            </p>
                          </div>
                        </div>
                      </div>

                      <div className="relative mt-5 flex flex-wrap gap-3">
                        <motion.button
                          whileHover={{ scale: 1.02 }}
                          whileTap={{ scale: 0.98 }}
                          onClick={signOut}
                          className="inline-flex items-center gap-2 rounded-lg border border-border/60 bg-background/40 px-4 py-2.5 text-sm font-medium transition-all duration-200 hover:border-[color:var(--hud)]/50 hover:text-[color:var(--hud)]"
                        >
                          Sign Out
                        </motion.button>
                      </div>
                    </div>
                  </motion.section>
                </SettingsCategory>

                <SettingsCategory
                  id="voice"
                  title="Voice & Speech"
                  description="Choose a voice and configure spoken replies and recognition."
                >
                  <motion.section variants={itemVariants}>
                    <div className="hud-panel relative overflow-hidden rounded-xl p-5 sm:p-6">
                      <div className="pointer-events-none absolute inset-0 bg-gradient-to-br from-primary/[0.08] via-transparent to-rose-500/[0.04]" />
                      <div className="relative flex items-start gap-3">
                        <div className="rounded-xl border border-primary/30 bg-primary/10 p-2.5 text-primary">
                          <Volume2 className="h-5 w-5" aria-hidden="true" />
                        </div>
                        <div>
                          <h2 className="font-display text-lg font-semibold text-foreground">
                            Voice Studio
                          </h2>
                          <p className="mt-1 text-sm text-muted-foreground">
                            Choose LORD’s spoken voice. Your preference syncs with your account.
                          </p>
                        </div>
                      </div>
                      <div className="relative mt-5 rounded-xl border border-border/50 bg-background/25 p-4">
                        <h3 className="font-medium text-foreground">Speech preferences</h3>
                        <p className="mt-1 text-xs text-muted-foreground">
                          These preferences sync to your account and apply in Voice and spoken tutor
                          replies.
                        </p>
                        <div className="mt-4 grid gap-4 sm:grid-cols-2">
                          <SettingsToggle
                            icon={autoSpeak ? Volume2 : Square}
                            label="Speak replies automatically"
                            description={
                              wake.voiceOutputSupported
                                ? "Play generated audio when a reply is ready"
                                : "Saved for supported devices; audio playback is unavailable here"
                            }
                            checked={autoSpeak}
                            onChange={(value) => {
                              setAutoSpeak(value);
                              setVoicePreferenceSaved(false);
                            }}
                          />
                          <label className="block text-sm">
                            <span className="flex items-center justify-between gap-3">
                              <span>Speech speed</span>
                              <output className="font-mono text-xs text-muted-foreground">
                                {voiceRate.toFixed(2)}×
                              </output>
                            </span>
                            <input
                              type="range"
                              min="0.5"
                              max="2"
                              step="0.05"
                              value={voiceRate}
                              onChange={(event) => {
                                setVoiceRate(Number(event.target.value));
                                setVoicePreferenceSaved(false);
                              }}
                              aria-label="Speech speed"
                              className="mt-3 w-full accent-primary"
                            />
                            <span className="mt-1 flex justify-between text-[10px] text-muted-foreground">
                              <span>Slower</span>
                              <span>Faster</span>
                            </span>
                          </label>
                          <label className="block text-sm sm:col-span-2">
                            <span className="block">Speech recognition language</span>
                            <span className="mt-1 block text-xs text-muted-foreground">
                              Used by Tap to Talk and the chat microphone. The browser speech
                              service may support different languages on different devices.
                            </span>
                            <select
                              value={recognitionLanguage}
                              onChange={(event) => {
                                setRecognitionLanguage(event.target.value);
                                try {
                                  window.localStorage.setItem(
                                    VOICE_RECOGNITION_LANGUAGE_KEY,
                                    event.target.value,
                                  );
                                } catch {
                                  toast.error("Could not save the language on this device");
                                }
                              }}
                              className="mt-2 min-h-10 w-full rounded-lg border border-border/60 bg-background/70 px-3 text-sm sm:max-w-sm"
                            >
                              {VOICE_RECOGNITION_LANGUAGES.map((language) => (
                                <option key={language.value} value={language.value}>
                                  {language.label}
                                </option>
                              ))}
                            </select>
                            <span className="mt-1 block text-[10px] text-muted-foreground">
                              Language choice is stored on this device.
                            </span>
                          </label>
                        </div>
                        <div className="mt-4 flex flex-wrap items-center gap-3">
                          <button
                            type="button"
                            onClick={() => void saveVoicePreferenceChanges()}
                            disabled={savingVoicePreferences || isLoading}
                            className="min-h-10 rounded-lg bg-primary px-4 text-sm font-semibold text-primary-foreground disabled:opacity-50"
                          >
                            {savingVoicePreferences ? "Saving…" : "Save speech preferences"}
                          </button>
                          {voicePreferenceSaved && (
                            <span role="status" className="text-xs text-emerald-300">
                              Preferences saved to your account.
                            </span>
                          )}
                          {voicePreferenceError && (
                            <span role="alert" className="text-xs text-destructive">
                              {voicePreferenceError}
                            </span>
                          )}
                        </div>
                      </div>
                      <div className="relative mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
                        {voiceOptions.map((voice) => {
                          const selected = voice.id === voiceId;
                          const isLoading = loadingPreviewVoiceId === voice.id;
                          const isPlaying = playingPreviewVoiceId === voice.id;
                          const error =
                            previewError?.voiceId === voice.id ? previewError.message : null;
                          return (
                            <article
                              key={voice.id}
                              className={cn(
                                "flex h-full flex-col rounded-xl border p-4 transition-colors",
                                selected
                                  ? "border-primary/60 bg-primary/[0.07] shadow-[0_0_18px_rgba(34,211,238,0.12)]"
                                  : "border-border/60 bg-background/30",
                              )}
                            >
                              <div className="flex flex-1 items-start justify-between gap-3">
                                <div className="min-w-0">
                                  <h3 className="font-medium text-foreground">{voice.name}</h3>
                                  <span className="mt-1 inline-flex rounded-full border border-primary/20 bg-primary/10 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wider text-primary">
                                    ASSISTANT
                                  </span>
                                  <p className="mt-2 text-sm leading-relaxed text-muted-foreground">
                                    {voice.description}
                                  </p>
                                </div>
                                {selected && (
                                  <span className="mt-0.5 inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-full border border-primary/50 bg-primary/20 text-primary">
                                    <Check className="h-3.5 w-3.5" aria-label="Selected voice" />
                                  </span>
                                )}
                              </div>
                              <div className="mt-4 flex flex-wrap gap-2">
                                <button
                                  type="button"
                                  onClick={() => void previewVoice(voice.id)}
                                  disabled={isLoading}
                                  className="inline-flex min-h-10 items-center gap-2 rounded-full border border-border/70 px-3.5 text-sm text-foreground transition hover:border-primary/50 hover:bg-primary/5 disabled:opacity-50"
                                  aria-label={`${isPlaying ? "Stop" : "Preview"} ${voice.name} voice`}
                                >
                                  {isLoading ? (
                                    <Loader2
                                      className="h-3.5 w-3.5 animate-spin"
                                      aria-hidden="true"
                                    />
                                  ) : isPlaying ? (
                                    <Square className="h-3.5 w-3.5" aria-hidden="true" />
                                  ) : (
                                    <Play className="h-3.5 w-3.5" aria-hidden="true" />
                                  )}
                                  {isLoading ? "Loading…" : isPlaying ? "Stop" : "Preview"}
                                </button>
                                <button
                                  type="button"
                                  onClick={() => voiceMutation.mutate(voice.id)}
                                  disabled={selected || voiceMutation.isPending}
                                  aria-pressed={selected}
                                  className="inline-flex min-h-10 items-center rounded-full bg-primary px-3.5 text-sm font-medium text-primary-foreground transition hover:bg-primary/90 disabled:cursor-default disabled:opacity-60"
                                >
                                  {selected ? "Selected" : "Use This Voice"}
                                </button>
                                {error && (
                                  <button
                                    type="button"
                                    onClick={() => void previewVoice(voice.id, true)}
                                    className="inline-flex min-h-10 items-center rounded-full border border-destructive/40 px-3.5 text-sm text-destructive transition hover:bg-destructive/10"
                                  >
                                    Retry
                                  </button>
                                )}
                              </div>
                              {error && (
                                <p className="mt-2 text-xs text-destructive" role="alert">
                                  {error}
                                </p>
                              )}
                            </article>
                          );
                        })}
                      </div>
                      {voiceMutation.isPending && (
                        <p className="relative mt-3 text-xs text-muted-foreground" role="status">
                          Saving voice preference…
                        </p>
                      )}
                    </div>
                  </motion.section>
                </SettingsCategory>
                <SettingsCategory
                  id="appearance"
                  title="Appearance"
                  description="Choose the available display theme."
                >
                  {/* Appearance */}
                  <CollapsibleCard
                    storageKey="lord.settings.appearance"
                    defaultOpen
                    icon={Palette}
                    title="Theme"
                    subtitle="Choose the dark or light display theme"
                    summary={`Theme: ${theme === "dark" ? "Dark" : "Light"}`}
                  >
                    <div className="relative">
                      <p className="mb-2 text-xs uppercase tracking-wider text-muted-foreground">
                        Theme
                      </p>
                      <div className="flex gap-2">
                        {THEME_KEYS.map((t) => (
                          <motion.button
                            key={t}
                            type="button"
                            disabled={themeMutation.isPending}
                            whileHover={{ scale: 1.02 }}
                            whileTap={{ scale: 0.98 }}
                            onClick={() => {
                              setTheme(t);
                              if (typeof window !== "undefined") {
                                try {
                                  window.localStorage.setItem("lord-theme", t);
                                } catch {
                                  // The theme still applies for this session.
                                }
                                document.documentElement.classList.toggle("light", t === "light");
                                document.documentElement.classList.toggle("dark", t === "dark");
                              }
                              themeMutation.mutate(t);
                            }}
                            className={cn(
                              "flex-1 rounded-lg border-2 px-4 py-2.5 text-sm font-semibold transition-all duration-200 disabled:opacity-60",
                              theme === t
                                ? "border-[color:var(--hud)] bg-[color:var(--hud)]/15 text-[color:var(--hud)] shadow-[0_0_18px_var(--hud)]"
                                : "border-border/50 text-muted-foreground hover:border-[color:var(--hud)]/30 hover:text-foreground/80",
                            )}
                          >
                            {t === "dark" ? "Dark" : "Light"}
                          </motion.button>
                        ))}
                      </div>
                    </div>
                  </CollapsibleCard>
                </SettingsCategory>

                <SettingsCategory
                  id="personalization"
                  title="AI Personalization"
                  description="Set LORD's default response mode and notification preference."
                >
                  <CollapsibleCard
                    storageKey="lord.settings.ai-preferences"
                    defaultOpen
                    icon={Brain}
                    title="AI preferences"
                    subtitle="Default response behavior"
                    summary={`${defaultMode} mode · notifications ${notifications ? "on" : "off"}`}
                  >
                    <div className="grid gap-5 sm:grid-cols-2">
                      <label className="block text-sm">
                        <span className="mb-1 block font-medium">Default response mode</span>
                        <span className="mb-2 block text-xs text-muted-foreground">
                          Used as your starting mode in new conversations.
                        </span>
                        <select
                          value={defaultMode}
                          disabled={mutation.isPending}
                          onChange={(event) => {
                            const value = event.target.value;
                            setDefaultMode(value);
                            mutation.mutate({
                              default_mode: value,
                              voice_rate: voiceRate,
                              auto_speak: autoSpeak,
                              notifications_enabled: notifications,
                            });
                          }}
                          className="min-h-10 w-full rounded-lg border border-border/60 bg-background/70 px-3 text-sm"
                        >
                          {MODE_KEYS.map((mode) => (
                            <option key={mode} value={mode}>
                              {mode[0].toUpperCase() + mode.slice(1)}
                            </option>
                          ))}
                        </select>
                      </label>
                      <SettingsToggle
                        icon={Activity}
                        label="Notifications"
                        description="Allow LORD account notifications."
                        checked={notifications}
                        disabled={mutation.isPending}
                        onChange={(value) => {
                          setNotifications(value);
                          mutation.mutate({
                            default_mode: defaultMode,
                            voice_rate: voiceRate,
                            auto_speak: autoSpeak,
                            notifications_enabled: value,
                          });
                        }}
                      />
                    </div>
                    {mutation.isPending && (
                      <p className="mt-3 text-xs text-muted-foreground" role="status">
                        Saving preferences…
                      </p>
                    )}
                  </CollapsibleCard>
                </SettingsCategory>

                <SettingsCategory
                  id="memory"
                  title="Memory & Knowledge"
                  description="Manage memory consent, saved context, and memory insights."
                >
                  {/* Memory — privacy controls + link to the full Memory dashboard */}
                  <CollapsibleCard
                    storageKey="lord.settings.memory"
                    defaultOpen={false}
                    icon={Brain}
                    title="Memory & Knowledge"
                    subtitle="Control what LORD remembers about you"
                    summary={`${memories.length} memories · ${memorySettings?.memory_enabled === false ? "off" : memorySettings?.personalization_enabled === false ? "personalization paused" : "on"}`}
                  >
                    <div className="relative">
                      <p className="text-xs text-muted-foreground">
                        Manage, search, edit, pin and export your memories on the dedicated{" "}
                        <Link
                          to="/memory"
                          className="text-[color:var(--hud)] underline-offset-2 hover:underline"
                        >
                          Manage memories & knowledge
                        </Link>
                        .
                      </p>

                      <div className="relative mt-4 space-y-3">
                        <SettingsToggle
                          icon={memorySettings?.memory_enabled === false ? ShieldOff : ShieldCheck}
                          label="Memory collection"
                          description="Allow LORD to save new memories from chats or manual entry"
                          checked={memorySettings?.memory_enabled ?? true}
                          onChange={(v) => setMemorySetting({ memory_enabled: v })}
                        />
                        <SettingsToggle
                          icon={memorySettings?.personalization_enabled === false ? EyeOff : Eye}
                          label="Use memories in chat"
                          description="Pause or resume relevant saved memories in your chat context"
                          checked={memorySettings?.personalization_enabled ?? true}
                          disabled={memorySettings?.memory_enabled === false}
                          onChange={(v) => setMemorySetting({ personalization_enabled: v })}
                        />
                        <SettingsToggle
                          icon={Brain}
                          label="Auto-save"
                          description="Save high-confidence memories without asking"
                          checked={memorySettings?.auto_save ?? true}
                          disabled={memorySettings?.memory_enabled === false}
                          onChange={(v) => setMemorySetting({ auto_save: v })}
                        />
                        <SettingsToggle
                          icon={ShieldCheck}
                          label="Ask before saving"
                          description="Confirm lower-confidence memories first"
                          checked={memorySettings?.ask_before_save ?? true}
                          disabled={memorySettings?.memory_enabled === false}
                          onChange={(v) => setMemorySetting({ ask_before_save: v })}
                        />
                      </div>

                      <p className="mt-3 text-[10px] leading-relaxed text-muted-foreground">
                        Deleting memories removes them from LORD&apos;s active memory and
                        personalization, but not from source conversations. Provider backups may
                        retain data under their retention policies.
                      </p>

                      <div className="relative mt-5 flex flex-wrap gap-3 border-t border-border/30 pt-4">
                        <motion.button
                          whileHover={{ scale: 1.02 }}
                          whileTap={{ scale: 0.98 }}
                          onClick={exportMemories}
                          disabled={memories.length === 0}
                          className="inline-flex items-center gap-2 rounded-lg border border-border/60 bg-background/40 px-4 py-2.5 text-sm font-medium transition-all duration-200 hover:border-[color:var(--hud)]/50 hover:text-[color:var(--hud)] disabled:opacity-50"
                        >
                          <Download className="h-4 w-4" />
                          Export Memories
                        </motion.button>
                        <motion.button
                          whileHover={{ scale: 1.02 }}
                          whileTap={{ scale: 0.98 }}
                          onClick={clearAllMemories}
                          disabled={memories.length === 0}
                          className="inline-flex items-center gap-2 rounded-lg border border-destructive/40 bg-destructive/10 px-4 py-2.5 text-sm font-medium text-destructive transition-all duration-200 hover:border-destructive/60 hover:bg-destructive/20 disabled:opacity-50"
                        >
                          <Trash2 className="h-4 w-4" />
                          Delete All Memories
                        </motion.button>
                      </div>
                    </div>
                  </CollapsibleCard>

                  {/* Memory Analytics */}
                  <CollapsibleCard
                    storageKey="lord.settings.analytics"
                    defaultOpen={false}
                    icon={Activity}
                    title="Memory Analytics"
                    subtitle="Insights from your stored memories"
                    summary={`${analytics.health}% Health • ${analytics.total} memories`}
                  >
                    <div className="relative mt-0 flex flex-col items-start gap-6 sm:flex-row sm:items-center">
                      <div className="relative shrink-0">
                        <svg viewBox="0 0 120 120" className="h-28 w-28 -rotate-90">
                          <circle
                            cx="60"
                            cy="60"
                            r="50"
                            fill="none"
                            className="text-border"
                            strokeWidth="8"
                          />
                          <motion.circle
                            cx="60"
                            cy="60"
                            r="50"
                            fill="none"
                            className="text-[color:var(--hud-success)]"
                            strokeWidth="8"
                            strokeLinecap="round"
                            strokeDasharray={2 * Math.PI * 50}
                            initial={{ strokeDashoffset: 2 * Math.PI * 50 }}
                            animate={{
                              strokeDashoffset: 2 * Math.PI * 50 * (1 - analytics.health / 100),
                            }}
                            transition={{ duration: 1.5, ease: "easeOut" }}
                          />
                        </svg>
                        <div className="absolute inset-0 flex items-center justify-center">
                          <span className="font-display text-lg font-bold text-foreground">
                            {analytics.health}%
                          </span>
                        </div>
                      </div>

                      <div className="grid flex-1 grid-cols-2 gap-3 sm:grid-cols-4">
                        {[
                          {
                            label: "Total Memories",
                            value: analytics.total,
                            icon: Layers,
                            color: "text-[color:var(--hud)]",
                          },
                          {
                            label: "Pinned Memories",
                            value: analytics.pinned,
                            icon: Pin,
                            color: "text-amber-400",
                          },
                          {
                            label: "Categories",
                            value: Object.values(analytics.counts).filter((v) => v > 0).length,
                            icon: Target,
                            color: "text-[color:var(--hud-success)]",
                          },
                          {
                            label: "Newest",
                            value: analytics.newest
                              ? new Date(analytics.newest).toLocaleDateString(undefined, {
                                  month: "short",
                                  day: "numeric",
                                })
                              : "—",
                            icon: Calendar,
                            color: "text-[color:var(--hud)]",
                          },
                        ].map((stat) => (
                          <div
                            key={stat.label}
                            className="rounded-lg border border-border/40 bg-background/20 p-3"
                          >
                            <stat.icon className={cn("mb-2 h-4 w-4", stat.color)} />
                            <p className="font-display text-lg font-bold text-foreground">
                              {stat.value}
                            </p>
                            <p className="text-[10px] uppercase tracking-widest text-muted-foreground">
                              {stat.label}
                            </p>
                          </div>
                        ))}
                      </div>
                    </div>

                    <div className="relative mt-5 border-t border-border/30 pt-4">
                      <p className="mb-3 text-[10px] uppercase tracking-widest text-muted-foreground">
                        Distribution
                      </p>
                      <div className="grid grid-cols-2 gap-2 sm:grid-cols-5">
                        {MEMORY_CATEGORIES.map((cat) => {
                          const count = analytics.counts[cat] ?? 0;
                          const pct =
                            analytics.total > 0 ? Math.round((count / analytics.total) * 100) : 0;
                          return (
                            <div
                              key={cat}
                              className="rounded-lg border border-border/40 bg-background/20 p-3 text-center"
                            >
                              <p className="font-display text-base font-bold text-foreground">
                                {count}
                              </p>
                              <p className="text-[10px] uppercase tracking-widest text-muted-foreground">
                                {MEMORY_CATEGORY_LABELS[cat]}
                              </p>
                              <p className="text-[10px] text-muted-foreground/60">{pct}%</p>
                            </div>
                          );
                        })}
                      </div>
                    </div>

                    <div className="relative mt-4 flex items-center gap-2 border-t border-border/30 pt-4 text-xs text-muted-foreground">
                      <Clock className={cn("h-3.5 w-3.5", "text-muted-foreground")} />
                      <span className="uppercase tracking-widest">Oldest</span>
                      <span className="text-foreground/80">
                        {analytics.oldest
                          ? new Date(analytics.oldest).toLocaleDateString(undefined, {
                              month: "short",
                              day: "numeric",
                              year: "numeric",
                            })
                          : "—"}
                      </span>
                    </div>
                  </CollapsibleCard>
                </SettingsCategory>

                <SettingsCategory
                  id="providers"
                  title="AI & Providers"
                  description="Configure image generation defaults for the providers available to your account."
                >
                  {/* Image Providers */}
                  <CollapsibleCard
                    storageKey="lord.settings.image-providers"
                    defaultOpen={false}
                    icon={ImageIcon}
                    title="Image Providers"
                    subtitle="Default image generation behavior"
                    summary={`Provider: Cloudflare · ${imgDefaults.defaultResolution} · ${imgDefaults.defaultAspectRatio}`}
                  >
                    <div className="relative space-y-4">
                      <div>
                        <p className="mb-1 text-xs uppercase tracking-wider text-muted-foreground">
                          Default Provider
                        </p>
                        <select
                          value="cloudflare"
                          disabled
                          className="w-full rounded-md border border-border/40 bg-background/30 px-3 py-2 text-sm opacity-70"
                        >
                          <option value="cloudflare">Cloudflare Workers AI</option>
                        </select>
                      </div>

                      <div className="grid gap-3 sm:grid-cols-2">
                        <div>
                          <p className="mb-1 text-xs uppercase tracking-wider text-muted-foreground">
                            Default Model
                          </p>
                          <select
                            value={imgDefaults.defaultModel || DEFAULT_IMAGE_MODEL_ID}
                            onChange={(e) =>
                              setImgDefaults(setImageGenDefaults({ defaultModel: e.target.value }))
                            }
                            className="w-full rounded-md border border-border/40 bg-background/30 px-3 py-2 text-sm"
                          >
                            <option value={DEFAULT_IMAGE_MODEL_ID}>Default (auto)</option>
                            {IMAGE_MODEL_REGISTRY.map((m) => (
                              <option key={m.id} value={m.id}>
                                {m.label}
                              </option>
                            ))}
                          </select>
                        </div>
                        <div>
                          <p className="mb-1 text-xs uppercase tracking-wider text-muted-foreground">
                            Default Resolution
                          </p>
                          <select
                            value={imgDefaults.defaultResolution}
                            onChange={(e) =>
                              setImgDefaults(
                                setImageGenDefaults({
                                  defaultResolution: e.target.value as ImageSizePreset,
                                }),
                              )
                            }
                            className="w-full rounded-md border border-border/40 bg-background/30 px-3 py-2 text-sm"
                          >
                            <option value="square">Square</option>
                            <option value="portrait">Portrait</option>
                            <option value="landscape">Landscape</option>
                          </select>
                        </div>
                      </div>

                      <div className="grid gap-3 sm:grid-cols-2">
                        <div>
                          <p className="mb-1 text-xs uppercase tracking-wider text-muted-foreground">
                            Default Aspect Ratio
                          </p>
                          <select
                            value={imgDefaults.defaultAspectRatio}
                            onChange={(e) =>
                              setImgDefaults(
                                setImageGenDefaults({ defaultAspectRatio: e.target.value }),
                              )
                            }
                            className="w-full rounded-md border border-border/40 bg-background/30 px-3 py-2 text-sm"
                          >
                            {["1:1", "16:9", "9:16", "4:3", "3:4"].map((r) => (
                              <option key={r} value={r}>
                                {r}
                              </option>
                            ))}
                          </select>
                        </div>
                        <div>
                          <p className="mb-1 text-xs uppercase tracking-wider text-muted-foreground">
                            Default Image Count
                          </p>
                          <select
                            value={imgDefaults.defaultImageCount}
                            onChange={(e) =>
                              setImgDefaults(
                                setImageGenDefaults({ defaultImageCount: Number(e.target.value) }),
                              )
                            }
                            className="w-full rounded-md border border-border/40 bg-background/30 px-3 py-2 text-sm"
                          >
                            {[1, 2, 3, 4].map((n) => (
                              <option key={n} value={n}>
                                {n}
                              </option>
                            ))}
                          </select>
                        </div>
                      </div>

                      <label className="flex items-center gap-2 text-sm text-foreground/90">
                        <input
                          type="checkbox"
                          checked={imgDefaults.enhancePrompt}
                          onChange={(e) =>
                            setImgDefaults(setImageGenDefaults({ enhancePrompt: e.target.checked }))
                          }
                        />
                        Enhance prompts by default
                      </label>

                      <p className="text-[10px] text-muted-foreground">
                        The Cloudflare provider is configured server-side via CLOUDFLARE_ACCOUNT_ID
                        and CLOUDFLARE_API_TOKEN. Add OpenAI, Gemini, or other providers by
                        registering a new provider adapter — no UI changes required.
                      </p>
                    </div>
                  </CollapsibleCard>
                </SettingsCategory>

                <SettingsCategory
                  id="usage"
                  title="Usage"
                  description="Review token consumption for your account."
                >
                  {/* Token Usage */}
                  <CollapsibleCard
                    storageKey="lord.settings.token-usage"
                    defaultOpen={false}
                    icon={Activity}
                    title="Token Usage"
                    subtitle="Monitor AI token consumption"
                    summary={
                      latestUsage
                        ? `Total ${latestUsage.totalTokens} • $${latestUsage.cost.toFixed(4)} • ${getModelDef(latestUsage.model)?.label ?? latestUsage.model}`
                        : "Live token metrics"
                    }
                  >
                    <TokenUsagePanel />
                  </CollapsibleCard>
                </SettingsCategory>

                <SettingsCategory
                  id="privacy"
                  title="Privacy & Security"
                  description="Control anonymous analytics and clear local application data."
                >
                  {/* Privacy & Data */}
                  <CollapsibleCard
                    storageKey="lord.settings.privacy"
                    defaultOpen={false}
                    icon={ShieldCheck}
                    title="Privacy & Data"
                    subtitle="Manage your local data and account"
                    summary="2 actions available"
                  >
                    <div className="relative mt-0 flex flex-wrap gap-3">
                      <div className="flex w-full items-center justify-between gap-4 rounded-lg border border-border/50 p-4">
                        <div>
                          <p className="text-sm font-medium">Share anonymous product analytics</p>
                          <p className="mt-1 text-xs text-muted-foreground">
                            Optional usage events only. LORD never records messages, notes,
                            credentials, or API keys. Turning this off deletes your analytics
                            events.
                          </p>
                        </div>
                        <SettingsToggle
                          icon={Activity}
                          checked={analyticsConsent ?? false}
                          label="Share anonymous product analytics"
                          description="Opt in to minimized product usage events."
                          onChange={async (enabled) => {
                            const response = await authenticatedFetch("/api/analytics/consent", {
                              method: "PUT",
                              headers: { "Content-Type": "application/json" },
                              body: JSON.stringify({ enabled }),
                            });
                            if (!response.ok) {
                              toast.error("Could not save analytics preference.");
                              return;
                            }
                            await refetchAnalyticsConsent();
                          }}
                        />
                      </div>
                      <motion.button
                        whileHover={{ scale: 1.02 }}
                        whileTap={{ scale: 0.98 }}
                        onClick={wipe}
                        className="inline-flex items-center justify-center gap-2 rounded-lg border border-destructive/40 bg-destructive/10 px-4 py-2.5 text-sm font-medium text-destructive transition-all duration-200 hover:border-destructive/60 hover:bg-destructive/20"
                      >
                        <Trash2 className="h-4 w-4" />
                        Clear Local Cache
                      </motion.button>
                    </div>
                  </CollapsibleCard>
                </SettingsCategory>
              </div>
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </AppShell>
  );
}
