import { http, HttpResponse } from "msw";
import type { LibrarySearchExamplesResponse } from "@wxyc/shared";
import { TEST_BACKEND_URL } from "../helpers/constants";
import { server } from "./server";

export const SEARCH_EXAMPLES_URL = `${TEST_BACKEND_URL}/library/search-examples`;

/** A day's set with every line filled. */
export const DAILY_EXAMPLES = {
  song: "sky kisses",
  phrase: '"gilberto gil"',
  without: "james brown NOT funky",
  either: '"oakley hall" OR "kedr livanskiy"',
  label: "label:merge",
} satisfies LibrarySearchExamplesResponse["examples"];

export const searchExamplesAnswer = (examples: LibrarySearchExamplesResponse["examples"] = DAILY_EXAMPLES) =>
  HttpResponse.json({ date: "2026-12-30", examples } satisfies LibrarySearchExamplesResponse);

/** Answers the day's set from `respond`, counting the requests made. */
export function serveSearchExamples(respond: () => Response | Promise<Response> = () => searchExamplesAnswer()) {
  const calls = { count: 0 };
  server.use(
    http.get(SEARCH_EXAMPLES_URL, () => {
      calls.count += 1;
      return respond();
    }),
  );
  return calls;
}
