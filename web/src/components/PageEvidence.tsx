import { ResponseTrend } from "./ResponseCharts";
import * as React from "react";
import type { MigrationPairView, PageEvidence as Evidence } from "../../../src/watchdog/types";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

export async function siteData<T>(path: string, body?: object): Promise<T> {
  const response = await fetch("/api/site-evidence" + path, {
    cache: "no-store",
    ...(body ? { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) } : {}),
  });
  const value = (await response.json()) as { error?: string };
  if (!response.ok) throw new Error(value.error || "Could not load page checks");
  return value as T;
}

export function PageEvidence({
  target,
  admin,
  pair,
  reload,
}: {
  target: string;
  admin: boolean;
  pair?: MigrationPairView;
  reload?: () => Promise<void>;
}) {
  const [data, setData] = React.useState<Evidence>();
  const [opened, setOpened] = React.useState(false);
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState("");
  const [notice, setNotice] = React.useState("");

  async function run(action?: object) {
    setBusy(true);
    setError("");
    setNotice("");
    try {
      if (action) {
        await siteData("", action);
        setNotice("Saved. See the latest entry below.");
        if (reload) await reload();
      }
      setData(await siteData<Evidence>("?target=" + encodeURIComponent(target)));
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not load the check");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="mt-2 space-y-2 text-sm text-zinc-700">
      <Button
        type="button"
        variant="outline"
        size="sm"
        aria-expanded={opened}
        onClick={() => {
          if (!opened) void run();
          setOpened(!opened);
        }}
      >
        {opened ? "Hide details" : pair ? "Review purchase path" : "7-day chart and checks"}
      </Button>
      {opened && (
        <div className="min-w-0 space-y-3 rounded-lg border border-zinc-200 bg-zinc-50 p-3">
          {busy && <p role="status">Checking...</p>}
          {error && (
            <p role="alert" className="text-red-800">
              {error}
            </p>
          )}
          {notice && <p role="status">{notice}</p>}
          {data && (
            <>
              <div>
                <h3 className="font-semibold">Server response over seven days</h3>
                <p className="text-xs">
                  Median for each Manila day, grouped by cache. {data.samples} checks, {data.excluded} excluded for
                  redirects, unsuccessful checks or missing data.
                </p>
              </div>
              <ResponseTrend days={data.days}/>
              {data.days.length > 0 && (
                <table className="w-full text-left text-xs tabular-nums">
                  <thead>
                    <tr>
                      <th>Day</th>
                      <th>Cache</th>
                      <th>Checks</th>
                      <th>Median</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.days.map((row) => (
                      <tr key={row.dayPh + row.cache} className="border-t">
                        <td className="py-1">{row.dayPh}</td>
                        <td>{row.cache}</td>
                        <td>{row.count}</td>
                        <td>{row.medianMs} ms</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
              <p className="text-xs">
                HIT means a saved response. MISS means the server had to produce one. Compare rows with the same cache
                label.
              </p>
              {admin && data.checkoutPaths.length > 0 && (
                <form
                  className="space-y-2"
                  onSubmit={(e) => {
                    e.preventDefault();
                    const fields = new FormData(e.currentTarget);
                    void run({
                      action: "browser",
                      id: target,
                      index: Number(fields.get("index")),
                      device: fields.get("device"),
                      offer: fields.get("offer"),
                      quantity: Number(fields.get("quantity")),
                      price: Number(fields.get("price")),
                    });
                  }}
                >
                  <h3 className="font-semibold">Check a purchase path</h3>
                  <p className="text-xs">
                    Enter the offer name as shown on the selected checkout card. A test browser finds the link and opens its destination and checks the
                    checkout screen. It stops before entering customer details or placing an order.
                  </p>
                  <div className="grid min-w-0 gap-2 sm:grid-cols-2">
                    <label className="min-w-0">
                      Checkout link
                      <select name="index" className="block h-9 w-full rounded border bg-white">
                        {data.checkoutPaths.map((path, i) => (
                          <option key={i} value={i}>
                            {i + 1}. {path}
                          </option>
                        ))}
                      </select>
                    </label>
                    <label>
                      Screen
                      <select name="device" className="block h-9 w-full rounded border bg-white">
                        <option value="mobile">Mobile</option>
                        <option value="desktop">Desktop</option>
                      </select>
                    </label>
                    <label>
                      Offer name
                      <Input name="offer" required minLength={2} maxLength={100} />
                    </label>
                    <label>
                      Quantity
                      <Input name="quantity" type="number" min={1} required />
                    </label>
                    <label>
                      Price in pesos
                      <Input name="price" type="number" step="0.01" min="0.01" required />
                    </label>
                  </div>
                  <Button disabled={busy} size="sm">
                    Run browser check
                  </Button>
                </form>
              )}
              {!data.checkoutPaths.length && (
                <p>No supported checkout link recorded. Recheck the landing page if a purchase button is expected.</p>
              )}
              {data.browser.length > 0 && (
                <div className="space-y-2">
                  <h3 className="font-semibold">Browser results</h3>
                  {data.browser.map((r, i) => (
                    <div className="break-words border-t pt-2" key={i}>
                      <p>
                        {r.checkedPh} · {r.device} · {r.pageMs} ms to open the landing page
                      </p>
                      <p>
                        {r.checkoutPath} · HTTP {r.status ?? "unknown"} · {r.redirected ? "Redirected" : "Direct"}
                      </p>
                      <p>
                        {r.expected.offer} · {r.expected.quantity} units · PHP {r.expected.price}
                      </p>
                      <p className="text-xs">
                        {[
                          r.formVisible ? "Phone input visible" : "Phone input unconfirmed",
                          r.offerVisible ? "Offer text found" : "Offer unconfirmed",
                          r.priceVisible ? "Price found" : "Price unconfirmed",
                          r.quantityVisible ? "Quantity found" : "Quantity unconfirmed",
                          r.trackingRequest ? "Tracking request attempted" : "Tracking unconfirmed",
                        ].join(" · ")}
                      </p>
                    </div>
                  ))}
                  <p className="text-xs">
                    A reviewer must confirm these details belong to the same offer. Analytics delivery and payment
                    require separate evidence.
                  </p>
                </div>
              )}
              {pair?.wpUrl && admin && (
                <form
                  className="space-y-2 border-t pt-3"
                  onSubmit={(e) => {
                    e.preventDefault();
                    const form = e.currentTarget;
                    const fields = new FormData(form);
                    void run({
                      id: pair.pairId,
                      action: fields.get("action"),
                      evidence: fields.get("evidence"),
                      previousId: pair.review?.id ?? 0,
                    });
                  }}
                >
                  <h3 className="font-semibold">Record a migration decision</h3>
                  <p className="text-xs">
                    Approval requires matching links, successful checks on both screen sizes within 24 hours and your
                    confirmation of content, offer and analytics. Recording a switch documents an existing routing
                    change.
                  </p>
                  <select
                    required
                    name="action"
                    defaultValue=""
                    aria-label="Review decision"
                    className="h-9 w-full rounded border bg-white"
                  >
                    <option value="" disabled>
                      Select decision
                    </option>
                    <option value="hold">Hold for review</option>
                    {pair.stage === "mapped" && <option value="approved">Approve until browser checks expire</option>}
                    {pair.stage === "ready" && <option value="switched">Confirm routing has switched</option>}
                    {pair.stage === "cut_over" && <option value="verified">Confirm post-switch checks</option>}
                  </select>
                  <label className="block">
                    Evidence and outcome
                    <Input name="evidence" required minLength={12} maxLength={500} />
                  </label>
                  <Button disabled={busy} size="sm">
                    Record decision
                  </Button>
                </form>
              )}
              {data.reviews.map((r) => (
                <p key={r.id} className="break-words border-t pt-2">
                  {r.reviewedPh} · {r.reviewer} · {r.decision} · {r.evidence}
                </p>
              ))}
            </>
          )}
        </div>
      )}
    </div>
  );
}
