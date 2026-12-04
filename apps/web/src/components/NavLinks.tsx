"use client";

import { motion } from "motion/react";
import Link from "next/link";
import { usePathname } from "next/navigation";

const links = [
  { href: "/#arenas", label: "Arenas", match: (p: string) => p === "/" || p.startsWith("/arenas") },
  { href: "/how", label: "How it works", match: (p: string) => p.startsWith("/how") },
  { href: "/developers", label: "Developers", match: (p: string) => p.startsWith("/developers") },
];

/** Header links with a sliding highlight under the current page. */
export function NavLinks() {
  const path = usePathname() ?? "/";
  return (
    <div className="flex items-center text-sm">
      {links.map((l) => {
        const on = l.match(path);
        return (
          <Link key={l.href} href={l.href} className={`relative rounded-full px-2.5 py-1.5 transition-colors sm:px-3.5 ${on ? "text-text" : "text-mute hover:text-text"} ${l.href !== "/#arenas" ? "hidden sm:inline" : ""}`}>
            {on ? <motion.span layoutId="nav-pill" className="absolute inset-0 -z-10 rounded-full bg-panel-3" transition={{ type: "spring", stiffness: 380, damping: 30 }} /> : null}
            {l.label}
          </Link>
        );
      })}
    </div>
  );
}
