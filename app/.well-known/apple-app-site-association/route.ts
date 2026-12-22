// Apple App Site Association file. Serves the JSON Apple's CDN fetches to
// link this origin to native apps for Universal Links and Password AutoFill.
// `webcredentials` enables iOS Keychain to surface dj.wxyc.org credentials
// in the WXYC DJ app's username/password fields. `applinks` claims only
// `/device-auth` as a universal link for QR sign-in, so scanning the sign-in
// code with the Camera app opens the WXYC DJ app instead of Safari
// (WXYC/dj-site#2474). Every other path keeps opening in the browser.
//
// Apple requires Content-Type: application/json and no redirects.
// The path is required to be exactly `/.well-known/apple-app-site-association`.

import { NextResponse } from "next/server";

const AASA = {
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

export function GET() {
  return NextResponse.json(AASA, {
    status: 200,
    headers: {
      "Cache-Control": "public, max-age=3600",
    },
  });
}
