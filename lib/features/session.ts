import { cache } from "react";
import { cookies } from "next/headers";
import "server-only";
import { defaultApplicationState } from "./application/types";
import { defaultAuthenticationData, betterAuthSessionToAuthenticationData, classifySessionRead, BetterAuthSession } from "./authentication/utilities";
import { getUserAuthority } from "./authentication/server-utils";
import { isAuthenticated } from "./authentication/types";
import { SiteProps } from "./types";
import { parseAppSkinPreference } from "./experiences/preferences";
import { getSessionCached } from "./authentication/session-cache";

export const sessionOptions = {
  cookieOptions: {
    path: "/",
    sameSite: "lax" as const,
    secure: process.env.NODE_ENV === "production",
    // app_state carries UI preference state only; the client reads it through
    // the /api/view GET route (see src/hooks/themePreferenceHooks.ts), never
    // document.cookie, so it never needs to be script-readable.
    httpOnly: true,
  },
};

export const createServerSideProps = cache(async (): Promise<SiteProps> => {
  const cookieStore = await cookies();

  const appStateValue = cookieStore.get("app_state")?.value;
  let appState = defaultApplicationState;

  if (appStateValue) {
    try {
      const parsed = JSON.parse(appStateValue);
      // Migrate old 'classic' boolean to new 'experience' string
      if (parsed && typeof parsed === "object") {
        if ("classic" in parsed && !("experience" in parsed)) {
          appState = {
            ...defaultApplicationState,
            ...parsed,
            experience: parsed.classic ? "classic" : "modern",
          };
        } else {
          appState = { ...defaultApplicationState, ...parsed };
        }
      }
    } catch (e) {
      console.error("Failed to parse app_state cookie", e);
    }
  }

  let authentication = defaultAuthenticationData;
  try {
    const cookieHeader = cookieStore.toString();
    const session = await getSessionCached(cookieHeader);
    const classification = classifySessionRead(session);

    // Called from the root layout, so this must not throw or redirect —
    // fail soft to defaultAuthenticationData below, same as every other
    // failure this try/catch handles. The warning is the only trace a
    // rate-limited/unreachable auth service leaves on this path.
    if (classification.kind === "unavailable") {
      // `classification.status` is undefined for a transport failure (no
      // HTTP response at all), so the fallback names that case explicitly
      // instead of logging the literal word "undefined" — this warning is
      // the only trace a rate-limited/unreachable auth service leaves on
      // this path.
      console.warn("Session read unavailable while building server-side props; failing soft to unauthenticated:", classification.status ?? "transport");
    }

    if (session.data) {
      const normalizedSession = {
        ...session.data,
        user: {
          ...session.data.user,
          username: session.data.user.username ?? undefined,
          role: (session.data.user as any).role ?? undefined,
          banned: (session.data.user as any).banned ?? undefined,
          banReason: (session.data.user as any).banReason ?? undefined,
          banExpires: (session.data.user as any).banExpires ?? undefined,
        },
      } as BetterAuthSession;

      authentication = betterAuthSessionToAuthenticationData(normalizedSession);

      // The mapping above reads `session.user.role`, the admin flag, which can exceed what the JWT grants.
      if (isAuthenticated(authentication) && authentication.user) {
        authentication.user.authority = await getUserAuthority(normalizedSession, cookieHeader);
      }

      const appSkin = normalizedSession.user?.appSkin;
      const parsedPreference = parseAppSkinPreference(appSkin);
      if (parsedPreference) {
        appState = {
          ...appState,
          experience: parsedPreference.experience,
          colorMode: parsedPreference.colorMode,
          themeId: parsedPreference.themeId,
        };
      }
    }
  } catch {
    // no-op: default (unauthenticated) authentication is used
  }

  return {
    application: appState,
    authentication,
  };
});
