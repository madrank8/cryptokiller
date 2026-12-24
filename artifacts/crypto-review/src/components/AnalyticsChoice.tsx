import { useEffect, useState } from "react";
import { mustAsk, setAnalyticsChoice } from "@/lib/analytics";

const OPEN = "ck-analytics-choice";

/** Opens the question again, from the "Visit counting" button in the footer. */
export function openAnalyticsChoice() {
  window.dispatchEvent(new Event(OPEN));
}

/** Asks visitors in the UK and Europe before Google Analytics loads. Both answers are equally easy. */
export default function AnalyticsChoice() {
  const [open, setOpen] = useState(false);
  useEffect(() => {
    setOpen(mustAsk());
    const show = () => setOpen(true);
    window.addEventListener(OPEN, show);
    return () => window.removeEventListener(OPEN, show);
  }, []);
  if (!open) return null;
  const answer = (allowed: boolean) => {
    setOpen(false);
    setAnalyticsChoice(allowed);
  };
  const button = "min-h-[40px] whitespace-nowrap rounded-md border border-slate-300 px-4 text-sm font-semibold text-white hover:bg-slate-800";
  return (
    <section aria-label="Visit counting" className="fixed inset-x-0 bottom-0 z-[60] flex flex-wrap items-center justify-center gap-x-6 gap-y-3 border-t border-slate-700 bg-slate-950 px-5 py-3 pb-[calc(0.75rem+env(safe-area-inset-bottom))]">
      <p className="max-w-2xl text-sm leading-relaxed text-slate-200">
        We would like to count visits with Google Analytics, to see which pages help people. No advertising.{" "}
        <a href="/privacy" className="underline underline-offset-2 hover:text-white">Privacy</a>
      </p>
      <div className="flex gap-3">
        <button type="button" className={button} onClick={() => answer(false)}>No thanks</button>
        <button type="button" className={button} onClick={() => answer(true)}>Allow</button>
      </div>
    </section>
  );
}
