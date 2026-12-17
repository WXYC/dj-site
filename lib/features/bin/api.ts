import { createApi } from "@reduxjs/toolkit/query/react";
import { backendBaseQuery } from "../backend";
import { AlbumEntry } from "../catalog/types";
import type { BinLibraryDetails } from "@wxyc/shared/dtos";
import { convertToAlbumEntry } from "../catalog/conversions";
import { BinMutationQuery, DJBinQuery } from "./types";

const COLLATOR = new Intl.Collator("en", { sensitivity: "base" });

/**
 * The Mail Bin panel lists the bin alphabetically by artist, album title
 * breaking ties. The export regroups it by shelf on its own, so this order
 * only shapes the panel.
 */
function sortBinByArtist(entries: AlbumEntry[]): AlbumEntry[] {
  return [...entries].sort(
    (a, b) =>
      COLLATOR.compare(a.artist?.name ?? "", b.artist?.name ?? "") ||
      COLLATOR.compare(a.title ?? "", b.title ?? ""),
  );
}

export const binApi = createApi({
  reducerPath: "binApi",
  baseQuery: backendBaseQuery("djs/bin"),
  tagTypes: ["Bin"],
  endpoints: (builder) => ({
    getBin: builder.query<AlbumEntry[], DJBinQuery>({
      query: ({ dj_id }) => ({
        url: `/?dj_id=${dj_id}`,
      }),
      transformResponse: (response: BinLibraryDetails[] | null) =>
        response ? sortBinByArtist(response.map(convertToAlbumEntry)) : [],
      providesTags: ["Bin"],
    }),
    deleteFromBin: builder.mutation<void, BinMutationQuery>({
      query: ({ dj_id, album_id }) => ({
        url: `/?dj_id=${dj_id}&album_id=${album_id}`,
        method: "DELETE",
      }),
      invalidatesTags: ["Bin"],
    }),
    addToBin: builder.mutation<void, BinMutationQuery>({
      query: (body) => ({
        url: `/`,
        method: "POST",
        body,
      }),
      invalidatesTags: ["Bin"],
    }),
  }),
});

export const { useGetBinQuery, useDeleteFromBinMutation, useAddToBinMutation } =
  binApi;
