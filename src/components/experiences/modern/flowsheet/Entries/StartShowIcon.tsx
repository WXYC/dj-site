"use client";

import { Headphones } from "@mui/icons-material";
import { useGetCurrentShowQuery } from "@/lib/features/flowsheet/api";
import {
  useOwnShowContext,
  useOwnShowPlaylist,
} from "@/src/hooks/ownShowContext";
import SpecialtyTile from "../../SpecialtyTile";

/**
 * A start-of-show row's icon: the program's tile once the open set is tagged,
 * the headphones otherwise. Only the open set's (or the DJ's own finishing
 * show's) row takes the tile, so an earlier show's row keeps the headphones.
 */
export default function StartShowIcon({ showId }: { showId: number }) {
  const { data: show } = useGetCurrentShowQuery();
  const ownShow = useOwnShowContext();
  const playlist = useOwnShowPlaylist();

  const specialty =
    show?.id === showId
      ? show.specialty
      : ownShow?.showId === showId
        ? (playlist?.specialty ?? null)
        : null;

  if (specialty) {
    return <SpecialtyTile specialty={specialty} size={28} />;
  }

  return <Headphones sx={{ mb: -0.5, mr: 0.5 }} />;
}
