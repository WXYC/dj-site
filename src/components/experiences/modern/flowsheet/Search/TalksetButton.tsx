"use client";

import { useAddToFlowsheetMutation } from "@/lib/features/flowsheet/api";
import { refusalSentenceOf } from "@/lib/features/show-playlist/api";
import { useFlowsheetSearch } from "@/src/hooks/flowsheetHooks";
import {
  canComposeFlowsheet,
  useOwnShowContext,
} from "@/src/hooks/ownShowContext";
import { FlowsheetEntryType } from "@wxyc/shared/dtos";
import { Mic } from "@mui/icons-material";
import { IconButton, Tooltip } from "@mui/joy";
import { toast } from "sonner";

export default function TalksetButton() {
  const [addToFlowsheet] = useAddToFlowsheetMutation();

  const { live } = useFlowsheetSearch();
  const ownShow = useOwnShowContext();
  const canCompose = canComposeFlowsheet(ownShow, live);
  const showId = ownShow?.showId ?? undefined;

  return (
    <Tooltip placement="top" size="sm" title="Add a Talkset" variant="outlined">
      <IconButton
        size="sm"
        variant="solid"
        color="danger"
        data-testid="flowsheet-talkset-button"
        onClick={async () => {
          const result = await addToFlowsheet({
            ...(showId !== undefined && { show_id: showId }),
            message: "Talkset",
            entry_type: FlowsheetEntryType.talkset,
          });
          const sentence = refusalSentenceOf(result?.error);
          if (sentence) {
            toast.error(sentence);
          }
        }}
        disabled={!canCompose}
      >
        <Mic />
      </IconButton>
    </Tooltip>
  );
}
