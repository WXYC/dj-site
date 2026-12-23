import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ReactElement } from "react";

vi.mock("@/lib/features/session", () => ({
  createServerSideProps: vi.fn(),
  createServerSideAuthentication: vi.fn(),
}));

vi.mock(
  "@/src/components/experiences/modern/login/Forms/NewUserForm",
  () => ({ default: () => null }),
);
vi.mock(
  "@/src/components/experiences/modern/login/Forms/AuthBackButton",
  () => ({ default: () => null }),
);

import {
  createServerSideAuthentication,
  createServerSideProps,
} from "@/lib/features/session";
import NewUserForm from "@/src/components/experiences/modern/login/Forms/NewUserForm";
import NewUserPage from "@/app/login/@modern/@newuser/page";

const mockProps = vi.mocked(createServerSideProps);
const mockAuthentication = vi.mocked(createServerSideAuthentication);

function setAuthentication(authentication: unknown) {
  mockProps.mockResolvedValue({
    application: {},
    authentication,
  } as unknown as Awaited<ReturnType<typeof createServerSideProps>>);
}

/** The props the page hands to NewUserForm, found in its rendered element tree. */
async function newUserFormProps(): Promise<Record<string, unknown>> {
  const page = (await NewUserPage()) as ReactElement<{
    children: ReactElement<Record<string, unknown>>[];
  }>;
  const form = page.props.children.find((child) => child.type === NewUserForm);
  return form!.props;
}

describe("@modern/@newuser login page", () => {
  beforeEach(() => {
    mockProps.mockReset();
    mockAuthentication.mockReset();
  });

  it("hands an incomplete user's required attributes to the form", async () => {
    setAuthentication({
      username: "newdj",
      requiredAttributes: ["realName"],
    });

    expect(await newUserFormProps()).toEqual({
      requiredAttributes: ["realName"],
    });
  });

  it("never passes a token field to the client form, even for an authenticated user", async () => {
    setAuthentication({
      user: { id: "u1", email: "dj@example.com" },
      token: "session-token",
      accessToken: "session-token",
    });

    const props = await newUserFormProps();

    expect(Object.keys(props)).toEqual(["requiredAttributes"]);
    expect(props).not.toHaveProperty("token");
    expect(props).not.toHaveProperty("accessToken");
    expect(props).not.toHaveProperty("user");
  });

  it("reads the session without resolving a station role, so it costs no /token call", async () => {
    setAuthentication({ message: "Not Authenticated" });

    await newUserFormProps();

    expect(mockProps).toHaveBeenCalledTimes(1);
    expect(mockAuthentication).not.toHaveBeenCalled();
  });
});
