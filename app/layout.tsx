import type { Metadata, Viewport } from "next";
import { Schibsted_Grotesk } from "next/font/google";
import { version } from "maplibre-gl/package.json";
import "./globals.css";

const sans = Schibsted_Grotesk({ variable: "--font-sans-family", subsets: ["latin"] });

export const metadata: Metadata = {
  title: "CityPulse Toronto",
  description: "A live map of Toronto with an agent that watches transit, roads, weather and planning, and tells you what affects your day.",
  manifest: "/manifest.webmanifest",
  icons: { icon: "/icon.svg" },
};
export const viewport: Viewport = { themeColor: [{ media: "(prefers-color-scheme: light)", color: "#bfd5df" }, { media: "(prefers-color-scheme: dark)", color: "#0a1219" }], width: "device-width", initialScale: 1, viewportFit: "cover" };

// Runs before paint: the saved theme never flashes, and data is on its way while the JavaScript still loads.
const THEME = `try{var t=localStorage.getItem("cp-theme");document.documentElement.dataset.theme=t||(matchMedia("(prefers-color-scheme: dark)").matches?"dark":"light")}catch(e){document.documentElement.dataset.theme="light"}if(location.pathname==="/"){window.__early={};["/api/me","/api/map","/api/live?since=0","https://tiles.openfreemap.org/styles/"+(document.documentElement.dataset.theme==="dark"?"dark":"positron")].forEach(function(u){var p=fetch(u);p.catch(function(){});window.__early[u]=p});fetch("/maplibre-gl-worker.mjs?v=${version}",{priority:"low"}).catch(function(){})}`;

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return <html lang="en" className={sans.variable} suppressHydrationWarning><head><link rel="preconnect" href="https://tiles.openfreemap.org" crossOrigin="" /><script dangerouslySetInnerHTML={{ __html: THEME }} /></head><body>{children}</body></html>;
}
