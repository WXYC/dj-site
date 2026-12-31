import { waitFor } from "@testing-library/react";
import { expect } from "vitest";
import { catalogApi } from "@/lib/features/catalog/api";
import type { AppStore } from "@/lib/store";
import { renderedFrame } from "./reviews-settled";

export const searchExamplesResult = (store: AppStore) =>
  catalogApi.endpoints.getSearchExamples.select()(store.getState());

/** Resolves once the request for the day's examples has succeeded or failed and the page shows it. */
export async function searchExamplesSettled(store: AppStore) {
  await waitFor(() => {
    const { isSuccess, isError } = searchExamplesResult(store);
    expect(isSuccess || isError).toBe(true);
  });
  await renderedFrame();
}
