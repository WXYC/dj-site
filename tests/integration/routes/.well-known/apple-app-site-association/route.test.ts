import { describe, expect, it } from "vitest";

/**
 * Tests for the `/.well-known/apple-app-site-association` Route Handler.
 *
 * Apple's CDN fetches this file to associate dj.wxyc.org with the WXYC DJ iOS
 * app for Password AutoFill and claims `/device-auth` as a universal link so a
 * Camera-app scan of the QR sign-in code opens the app. Apple requires a 200 with
 * `Content-Type: application/json` and no redirect, and the `apps` entry must
 * be `<Team ID>.<bundle ID>` of the real app, or iOS silently ignores the
 * association.
 */

const EXPECTED_BODY = {
  webcredentials: {
    apps: ["92V374HC38.org.wxyc.dj"],
  },
  applinks: {
    details: [
      {
        appIDs: ["92V374HC38.org.wxyc.dj"],
        components: [{ "/": "/device-auth", comment: "QR sign-in approval" }],
      },
    ],
  },
};

async function invoke(): Promise<Response> {
  const { GET } = await import("@/app/.well-known/apple-app-site-association/route");
  return GET();
}

describe("GET /.well-known/apple-app-site-association", () => {
  it("responds 200 without redirecting", async () => {
    const response = await invoke();

    expect(response.status).toBe(200);
    expect(response.redirected).toBe(false);
    expect(response.headers.get("location")).toBeNull();
  });

  it("serves application/json", async () => {
    const response = await invoke();

    expect(response.headers.get("content-type")).toMatch(/^application\/json\b/);
  });

  it("names the WXYC DJ app under webcredentials and claims only /device-auth under applinks", async () => {
    const response = await invoke();

    expect(await response.json()).toStrictEqual(EXPECTED_BODY);
  });
});
