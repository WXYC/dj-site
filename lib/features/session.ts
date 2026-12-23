import { cache } from "react";
import { cookies } from "next/headers";
import "server-only";
import { defaultApplicationState } from "./application/types";
import { defaultAuthenticationData, betterAuthSessionToAuthenticationData, classifySessionRead, BetterAuthSession } from "./authentication/utilities";
import { getUserAuthority } from "./authentication/server-utils";
import { isAuthenticated, AuthenticationData } from "./authentication/types";
import { Authorization } from "./admin/types";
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

type ServerSiteState = {
  props: SiteProps;
  // The session behind `props.authentication`; null when there is none.
  session: BetterAuthSession | null;
  cookieHeader: string;
};

const readServerSiteState = cache(async (): Promise<ServerSiteState> => {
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
  let authenticatedSession: BetterAuthSession | null = null;
  const cookieHeader = cookieStore.toString();
  try {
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

      // The mapping above reads `session.user.role`, the admin flag, which can exceed what the JWT grants,
      // and nothing on this path may carry it. The station role is resolved from the JWT only by
      // createServerSideAuthentication, so the root layout pays no token round trip for a value it never reads.
      if (isAuthenticated(authentication) && authentication.user) {
        authentication.user.authority = Authorization.NO;
        authenticatedSession = normalizedSession;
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
    props: { application: appState, authentication },
    session: authenticatedSession,
    cookieHeader,
  };
});

/**
 * The application state and the session, with no station role resolved: a signed-in user's `authority`
 * is `Authorization.NO`, never read from the admin flag. Use this wherever only `application` (or an
 * incomplete user) is read, which is every caller but those of `createServerSideAuthentication`.
 */
export const createServerSideProps = cache(async (): Promise<SiteProps> => {
  return (await readServerSiteState()).props;
});

/**
 * The session with the user's station role taken from the JWT through `getUserAuthority`, the only
 * credential that carries it. Fails closed: when the role cannot be resolved, for any reason, the
 * authority is `Authorization.NO`, never the admin flag's. Costs a token round trip for a signed-in,
 * onboarded user, so call it only where the authority is read.
 *
 * No production caller yet: every page that reads the session today reads only `application` or an
 * incomplete user, through `createServerSideProps`. It stays as the tested seam for a future reader of
 * the authority; see https://github.com/WXYC/dj-site/issues/1151.
 */
export const createServerSideAuthentication = cache(async (): Promise<AuthenticationData> => {
  const { props, session, cookieHeader } = await readServerSiteState();
  const { authentication } = props;

  if (!session || !isAuthenticated(authentication) || !authentication.user) {
    return authentication;
  }

  let authority = Authorization.NO;
  try {
    authority = await getUserAuthority(session, cookieHeader);
  } catch (error) {
    console.warn("Failed to resolve the station role for server-side authentication; failing closed to NO authority:", error);
  }

  return { ...authentication, user: { ...authentication.user, authority } };
});
