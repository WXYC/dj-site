import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { Authorization } from "@/lib/features/admin/types";
import type { AuthenticatedUser } from "@/lib/features/authentication/types";
import { createTestSessionWithRole } from "@/tests/fixtures/fixtures";

// Only the auth service and the Next request surface are faked: the session
// builder, the role lookup and the role mapping all run for real, so the test
// can tell which credential the authority came from.
vi.mock("server-only", () => ({}));
vi.mock("react", async () => ({
  ...(await vi.importActual<typeof import("react")>("react")),
  cache: <T>(fn: T) => fn,
}));
vi.mock("next/headers", () => ({
  cookies: vi.fn(async () => ({
    get: vi.fn(),
    toString: (): string => "session=test-cookie",
  })),
}));

const getSession = vi.fn();
const getServerJwtToken = vi.fn();
const listMembers = vi.fn();
vi.mock("@/lib/features/authentication/server-client", () => ({
  serverAuthClient: {
    getSession: () => getSession(),
    organization: { listMembers: () => listMembers() },
  },
  serverAuthFetch: async () => ({ ok: true, status: 200, data: { id: "org-1" } }),
  getServerJwtToken: () => getServerJwtToken(),
}));

// The real resolver, unless a test makes it fail the way a future change to it might.
const resolverFailure = vi.hoisted(() => ({ error: undefined as unknown }));
vi.mock("@/lib/features/authentication/server-utils", async (importActual) => {
  const actual = await importActual<typeof import("@/lib/features/authentication/server-utils")>();
  return {
    ...actual,
    getUserAuthority: (...args: Parameters<typeof actual.getUserAuthority>) => {
      if (resolverFailure.error) {
        return Promise.reject(resolverFailure.error);
      }
      return actual.getUserAuthority(...args);
    },
  };
});

const admin = createTestSessionWithRole("admin");

function jwt(payload: Record<string, unknown>): string {
  const encode = (value: object) => Buffer.from(JSON.stringify(value)).toString("base64url");
  return `${encode({ alg: "none" })}.${encode(payload)}.signature`;
}

async function buildServerAuthentication() {
  const { createServerSideAuthentication } = await import("@/lib/features/session");
  return createServerSideAuthentication();
}

async function buildSiteAuthority(): Promise<Authorization | undefined> {
  const { createServerSideProps } = await import("@/lib/features/session");
  return ((await createServerSideProps()).authentication as AuthenticatedUser).user?.authority;
}

async function buildServerAuthority(): Promise<Authorization | undefined> {
  return ((await buildServerAuthentication()) as AuthenticatedUser).user?.authority;
}

function signIn(user: Record<string, unknown> = {}) {
  getSession.mockResolvedValue({
    data: { ...admin, user: { ...admin.user, hasCompletedOnboarding: true, ...user } },
  });
}

describe("server-side authority", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    resolverFailure.error = undefined;
    vi.stubEnv("APP_ORGANIZATION", "");
    // The unset organization is the deployed case, so its warning is noise.
    vi.spyOn(console, "warn").mockImplementation(() => {});
    listMembers.mockResolvedValue({ data: { members: [] } });
    signIn();
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  it.each([
    { name: "takes the JWT role over the admin flag", role: "admin", claim: "dj", organization: "", expected: Authorization.DJ },
    { name: "takes the JWT role for a user without the admin flag", role: null, claim: "musicDirector", organization: "", expected: Authorization.MD },
    { name: "fails closed to NO without a JWT", role: "admin", claim: null, organization: "", expected: Authorization.NO },
    { name: "fails closed to NO when a configured organization has no such member", role: "admin", claim: null, organization: "wxyc", expected: Authorization.NO },
  ])("$name", async ({ role, claim, organization, expected }) => {
    vi.stubEnv("APP_ORGANIZATION", organization);
    signIn({ role });
    getServerJwtToken.mockResolvedValue(claim && jwt({ sub: admin.user.id, role: claim }));

    await expect(buildServerAuthority()).resolves.toBe(expected);
  });

  it.each([
    { name: "an error", error: new Error("auth service unreachable") },
    { name: "a redirect", error: Object.assign(new Error("NEXT_REDIRECT"), { digest: "NEXT_REDIRECT;replace;/login;307;" }) },
  ])("fails closed to NO, not to the admin flag, when the resolver throws $name", async ({ error }) => {
    resolverFailure.error = error;
    vi.spyOn(console, "warn").mockImplementation(() => {});
    getServerJwtToken.mockResolvedValue(jwt({ sub: admin.user.id, role: "admin" }));

    await expect(buildServerAuthority()).resolves.toBe(Authorization.NO);
  });

  it("resolves nothing for the root layout's props, and never takes the admin flag", async () => {
    getServerJwtToken.mockResolvedValue(jwt({ sub: admin.user.id, role: "dj" }));

    await expect(buildSiteAuthority()).resolves.toBe(Authorization.NO);
    expect(getServerJwtToken).not.toHaveBeenCalled();
  });

  it("leaves an incomplete user as is, without asking for a JWT", async () => {
    signIn({ hasCompletedOnboarding: false });

    await expect(buildServerAuthentication()).resolves.toEqual({ username: "testdj", requiredAttributes: [] });
    expect(getServerJwtToken).not.toHaveBeenCalled();
  });
});
