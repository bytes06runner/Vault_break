"use client";

import { motion } from "motion/react";
import { useEffect, useState } from "react";

const KEY = "vb-theme";

/** Light / dark switch. The choice is a per-browser convenience, kept in localStorage when allowed. */
export function ThemeToggle() {
  const [dark, setDark] = useState<boolean | null>(null);

  useEffect(() => {
    const mq = window.matchMedia("(prefers-color-scheme: dark)");
    const sync = () => {
      const attr = document.documentElement.dataset.theme;
      setDark(attr ? attr === "dark" : mq.matches);
    };
    sync();
    // With no saved choice the page follows the system, so the icon follows it too.
    mq.addEventListener("change", sync);
    return () => mq.removeEventListener("change", sync);
  }, []);

  const flip = () => {
    const next = !dark;
    setDark(next);
    document.documentElement.dataset.theme = next ? "dark" : "light";
    try {
      localStorage.setItem(KEY, next ? "dark" : "light");
    } catch {
      // storage blocked: the switch still works for this visit
    }
  };

  return (
    <button
      type="button"
      onClick={flip}
      aria-label={dark ? "Switch to light theme" : "Switch to dark theme"}
      className="relative grid size-9 place-items-center rounded-full border border-line text-mute transition-colors hover:border-line-strong hover:text-text"
    >
      <motion.svg width="18" height="18" viewBox="0 0 24 24" animate={{ rotate: dark ? 180 : 0 }} transition={{ type: "spring", stiffness: 200, damping: 14 }} aria-hidden>
        {dark ? (
          <path d="M20 14.5A8 8 0 0 1 9.5 4a8 8 0 1 0 10.5 10.5z" fill="currentColor" />
        ) : (
          <g stroke="currentColor" strokeWidth="1.8" strokeLinecap="round">
            <circle cx="12" cy="12" r="4.2" fill="currentColor" stroke="none" />
            {Array.from({ length: 8 }, (_, i) => {
              const a = (i * Math.PI) / 4;
              return <line key={i} x1={12 + Math.cos(a) * 7.5} y1={12 + Math.sin(a) * 7.5} x2={12 + Math.cos(a) * 9.5} y2={12 + Math.sin(a) * 9.5} />;
            })}
          </g>
        )}
      </motion.svg>
    </button>
  );
}

/** Runs before paint so the page never flashes the wrong theme. */
export const themeScript = `try{var t=localStorage.getItem("${KEY}");if(t==="dark"||t==="light")document.documentElement.dataset.theme=t}catch(e){}`;
