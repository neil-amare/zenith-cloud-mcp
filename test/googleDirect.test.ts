import { afterEach, expect, it, vi } from "vitest";
import { GoogleDirectConnector } from "../src/connectors/googleDirect.js";

afterEach(() => vi.unstubAllGlobals());

it.each([false, true])("shares one Gmail credential per page, expired=%s", async expired => {
  const google = new GoogleDirectConnector({} as D1Database, "", undefined, undefined);
  const token = vi.spyOn(google, "getValidAccessToken")
    .mockResolvedValueOnce({ token: "initial" })
    .mockResolvedValue({ token: "renewed" });
  const ids = Array.from({ length: 50 }, (_, i) => String(i));
  vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
    const path = new URL(url).pathname;
    if (path.endsWith("/messages")) return Response.json({ messages: ids.map(id => ({ id })) });
    if (expired && new Headers(init.headers).get("Authorization") === "Bearer initial") {
      return new Response("", { status: 401 });
    }
    return Response.json({ id: path.split("/").pop() });
  });
  const page = await google.fetchGmailMessages("fixture");
  expect(page.messages.map(m => m.id)).toEqual(ids);
  expect(token).toHaveBeenCalledTimes(expired ? 2 : 1);
  await google.fetchGmailMessages("fixture", 1, "next");
  expect(token).toHaveBeenCalledTimes(expired ? 3 : 2);
});
