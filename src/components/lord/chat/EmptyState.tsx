import { motion } from "framer-motion";
import { Sparkles, Code, Brain, Compass, Terminal, Shield, Zap } from "lucide-react";
import { EnergyOrb } from "../EnergyOrb";

interface EmptyStateProps {
  onPick: (s: string) => void;
  userName?: string | null;
}

const SUGGESTIONS = [
  {
    icon: Code,
    title: "Code Architect",
    prompt: "Write a high-performance, mobile-first React component with smooth Framer Motion animations.",
    color: "from-sky-500/20 to-blue-600/10 border-sky-500/30 text-sky-400",
  },
  {
    icon: Brain,
    title: "Deep Analysis",
    prompt: "Break down complex system architecture tradeoffs between serverless and edge runtime execution.",
    color: "from-purple-500/20 to-violet-600/10 border-purple-500/30 text-purple-400",
  },
  {
    icon: Compass,
    title: "Strategic Vision",
    prompt: "Draft a 90-day product strategy and technical roadmap for scaling an AI application.",
    color: "from-emerald-500/20 to-teal-600/10 border-emerald-500/30 text-emerald-400",
  },
  {
    icon: Terminal,
    title: "Debug & Optimize",
    prompt: "Review my code for performance bottlenecks, memory leaks, and edge case vulnerabilities.",
    color: "from-amber-500/20 to-orange-600/10 border-amber-500/30 text-amber-400",
  },
];

export function EmptyState({ onPick, userName }: EmptyStateProps) {
  const displayName = userName || "Operator";

  return (
    <div className="flex h-full min-h-[70vh] flex-col items-center justify-center px-4 py-6 text-center">
      {/* Futuristic Orb Hero */}
      <motion.div
        initial={{ opacity: 0, scale: 0.85 }}
        animate={{ opacity: 1, scale: 1 }}
        transition={{ duration: 0.6, ease: [0.16, 1, 0.3, 1] }}
        className="relative mb-6 flex items-center justify-center"
      >
        <div className="absolute inset-0 rounded-full bg-sky-500/10 blur-3xl" />
        <div className="h-28 w-28 sm:h-36 sm:w-36">
          <EnergyOrb state="idle" />
        </div>
      </motion.div>

      {/* Greeting Header */}
      <motion.div
        initial={{ opacity: 0, y: 14 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.5, delay: 0.15, ease: "easeOut" }}
        className="max-w-xl mb-8 space-y-2"
      >
        <div className="inline-flex items-center gap-1.5 rounded-full border border-sky-500/30 bg-sky-500/10 px-3 py-1 text-[11px] font-mono uppercase tracking-widest text-sky-400 shadow-[0_0_15px_rgba(14,165,255,0.2)]">
          <Zap className="h-3 w-3 animate-pulse" /> LORD AI 2.0 Active
        </div>
        <h1 className="font-display text-2xl font-bold tracking-tight text-white sm:text-4xl">
          Greetings, <span className="gradient-text">{displayName}</span>
        </h1>
        <p className="text-sm text-slate-400 sm:text-base">
          What directive would you like to execute today?
        </p>
      </motion.div>

      {/* Suggested Prompt Cards Grid */}
      <motion.div
        initial={{ opacity: 0, y: 20 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.5, delay: 0.3, ease: "easeOut" }}
        className="grid w-full max-w-2xl grid-cols-1 gap-2.5 sm:grid-cols-2 text-left"
      >
        {SUGGESTIONS.map((s, idx) => {
          const Icon = s.icon;
          return (
            <button
              key={idx}
              type="button"
              onClick={() => onPick(s.prompt)}
              className={`group relative flex flex-col justify-between rounded-2xl border bg-gradient-to-br ${s.color} p-3.5 backdrop-blur-xl transition-all duration-200 hover:-translate-y-0.5 hover:shadow-lg active:scale-[0.98]`}
            >
              <div className="flex items-center gap-2 mb-2">
                <div className="grid h-7 w-7 place-items-center rounded-lg border border-white/10 bg-slate-900/60 text-current">
                  <Icon className="h-4 w-4" />
                </div>
                <span className="text-xs font-semibold text-white tracking-wide">{s.title}</span>
              </div>
              <p className="line-clamp-2 text-[11px] leading-relaxed text-slate-300/80 group-hover:text-slate-200">
                "{s.prompt}"
              </p>
            </button>
          );
        })}
      </motion.div>
    </div>
  );
}
