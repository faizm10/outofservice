"use client";
import Link from "next/link";
import { useState } from "react";
import { api, type Me } from "./api";
import { Glyph, Problem } from "./icons";

function key(b64: string) { const s = atob((b64 + "=".repeat((4 - (b64.length % 4)) % 4)).replace(/-/g, "+").replace(/_/g, "/")); return Uint8Array.from(s, (c) => c.charCodeAt(0)); }

export function Settings({ me, onChanged, onClose }: { me: Me; onChanged(): void; onClose(): void }) {
  const [error, setError] = useState<string | null>(null);
  const [confirm, setConfirm] = useState(false);
  const act = (fn: () => Promise<unknown>) => { setError(null); fn().then(onChanged).catch((e: Error) => setError(e.message)); };
  async function subscribe() {
    if (!("serviceWorker" in navigator) || !("PushManager" in window)) throw new Error("This browser doesn't support notifications. On iPhone, add CityPulse to your home screen first.");
    if ((await Notification.requestPermission()) !== "granted") throw new Error("Notifications are blocked. Allow them for this site in your browser settings.");
    const reg = await navigator.serviceWorker.register("/sw.js");
    await navigator.serviceWorker.ready;
    const sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key(process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY!) });
    const j = sub.toJSON();
    await api("push", "POST", { endpoint: j.endpoint, keys: j.keys });
  }
  return (
    <div className="rise space-y-6">
      <div className="flex items-center justify-between"><h2 className="text-xl font-bold">Settings</h2><button aria-label="Close settings" className="p-2" onClick={onClose}><Glyph i="close" size={16} /></button></div>
      <section>
        <h3 className="font-bold">Notifications</h3>
        <p className="mt-1 text-sm text-soft">At most four a day, about 50 minutes before you leave, and only for things that could change your plans.</p>
        {me.push.available ? <button className="btn mt-3" onClick={() => act(() => (me.push.on ? api("push", "DELETE") : subscribe()))}>{me.push.on ? "Turn off" : "Turn on"}</button> : <p className="mt-2 text-sm">Not set up on this server. Alerts still appear here.</p>}
      </section>
      <section>
        <h3 className="font-bold">What I remember</h3>
        {me.memories.length ? <ul className="mt-1 divide-y divide-line">{me.memories.map((m) => <li key={m.id} className="flex items-center justify-between gap-3 py-2 text-sm"><span>{m.content}</span><button className="shrink-0 font-semibold text-soft hover:text-ink" onClick={() => act(() => api(`memories/${m.id}`, "DELETE"))}>Forget</button></li>)}</ul>
          : <p className="mt-1 text-sm text-soft">Nothing yet. When you mark something “not useful”, I’ll note it here and stop showing similar things.</p>}
      </section>
      <section>
        <h3 className="font-bold">Your data</h3>
        <p className="mt-1 text-sm text-soft">There is no account. Your places are saved against a random ID in this browser, and route planning happens on our own server, not a third party’s.</p>
        <div className="mt-3 flex items-center gap-4 text-sm font-semibold">
          {confirm ? <><button className="text-transit" onClick={() => api("me", "DELETE").then(() => { onClose(); onChanged(); }).catch((e: Error) => setError(e.message))}>Yes, delete everything</button><button onClick={() => setConfirm(false)}>Keep it</button></> : <button className="text-transit" onClick={() => setConfirm(true)}>Delete my data</button>}
        </div>
      </section>
      {error && <Problem>{error}</Problem>}
      <Link className="link text-sm" href="/status">Data sources and system status</Link>
    </div>
  );
}
