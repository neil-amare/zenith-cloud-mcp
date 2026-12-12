import * as React from "react";
import type { SpeedSample } from "../../../src/watchdog/types";

export function ResponseBars({ cms, wp, maximum }: { cms?: number | null; wp?: number | null; maximum?: number }) {
  const scale = maximum ?? Math.max(cms || 0, wp || 0);
  const rows = [
    { label: "Zenith CMS", value: cms, color: "bg-teal-700" },
    { label: "WordPress", value: wp, color: "bg-indigo-600" },
  ];
  return (
    <div className="space-y-2 text-xs tabular-nums">
      {rows.map(({ label, value, color }) => (
        <div key={label} className="grid grid-cols-[5rem_minmax(0,1fr)_4.5rem] items-center gap-2">
          <span className="font-medium text-zinc-700">{label}</span>
          <div aria-hidden="true" className="h-3 overflow-hidden rounded-sm bg-zinc-100">
            {value != null && scale > 0 && (
              <div className={color + " h-full rounded-sm"} style={{ width: (100 * value) / scale + "%" }} />
            )}
          </div>
          <span className="text-right font-semibold">{value == null ? "Waiting" : value + " ms"}</span>
        </div>
      ))}
    </div>
  );
}

export function ResponseTrend({ days }: { days: SpeedSample[] }) {
  const caches = [...new Set(days.map((d) => d.cache))];
  const [cache, setCache] = React.useState("");
  const selected = caches.includes(cache) ? cache : caches[0];
  const samples = days.filter((d) => d.cache === selected);
  const scale = Math.max(1, ...samples.map((d) => d.medianMs));
  const today = Date.now() + 8 * 3600000;
  if (!days.length) return <p className="text-sm">Waiting for a successful check that stayed on this page.</p>;
  return (
    <figure className="space-y-3 rounded-lg border bg-white p-3 text-xs">
      <figcaption className="flex flex-wrap items-center justify-between gap-2">
        <span className="font-medium">Daily median in milliseconds</span>
        <label>
          Cache{" "}
          <select
            value={selected}
            onChange={(e) => setCache(e.target.value)}
            className="min-h-9 rounded-md border bg-white px-2"
          >
            {caches.map((c) => (
              <option key={c}>{c}</option>
            ))}
          </select>
        </label>
      </figcaption>
      <ol className="space-y-1 tabular-nums">
        {Array.from({ length: 7 }, (_, i) => {
          const date = new Date(today - (6 - i) * 86400000);
          const key = date.toISOString().slice(0, 10);
          const day = samples.find((d) => d.dayPh === key);
          return (
            <li key={key} className="grid grid-cols-[3rem_minmax(0,1fr)_4rem] items-center gap-1 py-1">
              <span>{date.toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" })}</span>
              {day ? (
                <>
                  <div className="h-3 rounded-sm bg-zinc-100" aria-hidden="true">
                    <div
                      className="h-full rounded-sm bg-teal-700"
                      style={{ width: (100 * day.medianMs) / scale + "%" }}
                    />
                  </div>
                  <span className="text-right font-medium">
                    {day.medianMs} ms<span className="sr-only"> from {day.count} checks</span>
                  </span>
                </>
              ) : (
                <span className="col-span-2 text-zinc-500">No sample</span>
              )}
            </li>
          );
        })}
      </ol>
      <p>
        {samples.reduce((sum, d) => sum + d.count, 0)} checks across {samples.length} of 7 days.{" "}
        {samples.length < 2 ? "One day of data so far." : ""}
      </p>
    </figure>
  );
}
