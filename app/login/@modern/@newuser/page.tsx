import { isIncomplete } from "@/lib/features/authentication/types";
import { createServerSideProps } from "@/lib/features/session";
import AuthBackButton from "@/src/components/experiences/modern/login/Forms/AuthBackButton";
import NewUserForm from "@/src/components/experiences/modern/login/Forms/NewUserForm";

/**
 * Renders in parallel with the other login slots on every /login visit, so it reads the session
 * without resolving a station role (no /token round trip), and hands the client form only the
 * attributes it renders, never the authenticated user's token fields.
 */
export default async function NewUserPage() {
  const { authentication } = await createServerSideProps();
  const requiredAttributes = isIncomplete(authentication)
    ? authentication.requiredAttributes
    : [];

  return (
    <>
      <AuthBackButton text="Login with a different account" />
      <NewUserForm requiredAttributes={requiredAttributes} />
    </>
  );
}
