import type { Metadata } from "next";
import { Geist, Instrument_Serif, JetBrains_Mono } from "next/font/google";
import Link from "next/link";
import { BreakBanner } from "@/components/BreakBanner";
import { LiveDot } from "@/components/LiveDot";
import { CursorAura } from "@/components/motion/fx";
import { LiveProvider } from "@/components/live/LiveProvider";
import { NavLinks } from "@/components/NavLinks";
import { ThemeToggle, themeScript } from "@/components/ThemeToggle";
import { Proof } from "@/components/ui";
import { VaultMark } from "@/components/VaultMark";
import { WalletButton, WalletProvider } from "@/components/WalletProvider";
import { load, runnerUrl, type RunnerInfo } from "@/lib/runner";
import "./globals.css";

const display = Instrument_Serif({ subsets: ["latin"], variable: "--font-instrument", weight: "400", style: ["normal", "italic"] });
const sans = Geist({ subsets: ["latin"], variable: "--font-geist" });
const mono = JetBrains_Mono({ subsets: ["latin"], variable: "--font-jetbrains" });

export const metadata: Metadata = {
  title: "Vaultbreak: what is your AI agent safe to hold?",
  description: "A public market that prices how hard an AI agent is to rob, and caps its spending to match.",
};

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  const info = await load<RunnerInfo>("/info");
  const network = info.ok ? (info.data.network === "local" ? "Local dev chain" : `Hedera ${info.data.network}`) : null;
  return (
    <html lang="en" className={`${display.variable} ${sans.variable} ${mono.variable}`} suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: themeScript }} />
      </head>
      <body className="min-h-dvh overflow-x-hidden">
        <LiveProvider runner={runnerUrl()}>
          <WalletProvider projectId={process.env.NEXT_PUBLIC_WALLETCONNECT_PROJECT_ID || null} network={info.ok ? info.data.network : null}>
          <CursorAura />
          <a href="#main" className="sr-only focus:not-sr-only focus:absolute focus:left-4 focus:top-4 focus:z-50 focus:rounded-md focus:bg-panel focus:px-3 focus:py-2">
            Skip to content
          </a>
          <header className="sticky top-0 z-40 border-b border-line bg-[var(--glass)] backdrop-blur-md">
            <nav className="mx-auto flex h-16 max-w-6xl items-center justify-between gap-3 px-4 sm:px-6" aria-label="Main">
              <Link href="/" className="group flex items-center gap-2.5">
                <VaultMark />
                <span className="font-display text-2xl tracking-tight">Vaultbreak</span>
              </Link>
              <div className="flex items-center gap-1.5 sm:gap-2">
                <NavLinks />
                {network ? <div className="hidden lg:block"><LiveDot label={network} /></div> : null}
                <WalletButton />
                <ThemeToggle />
              </div>
            </nav>
          </header>
          <BreakBanner hashscan={info.ok ? info.data.hashscanBaseUrl : null} />
          <main id="main" className="relative z-[1] mx-auto max-w-6xl px-4 pb-24 sm:px-6">
            {children}
          </main>
          <footer className="relative z-[1] border-t border-line bg-panel-2/60">
            <div className="mx-auto grid max-w-6xl gap-8 px-4 py-10 text-xs text-faint sm:grid-cols-[1.2fr_1fr] sm:px-6">
              <div>
                <p className="font-display text-2xl text-text">Never let an agent hold more than the bounty for breaking it.</p>
                <p className="mt-3 max-w-md leading-relaxed">
                  Every number on this site is read live from Hedera. Every money figure links to its proof. Testnet only: the HBAR here is free and has no value.
                </p>
              </div>
              {info.ok ? (
                <div>
                  <p className="text-[11px] font-semibold uppercase tracking-[0.16em] text-mute">Contracts</p>
                  <div className="mt-3 flex flex-col gap-2">
                    {Object.entries(info.data.contracts).map(([name, addr]) => (
                      <Proof key={name} base={info.data.hashscanBaseUrl} kind="contract" id={addr}>
                        {name}
                      </Proof>
                    ))}
                  </div>
                </div>
              ) : null}
            </div>
          </footer>
          </WalletProvider>
        </LiveProvider>
      </body>
    </html>
  );
}
