"use client";

import {
  useFlowsheetSaving,
  useShowControl,
} from "@/src/hooks/flowsheetHooks";
import {
  PlayArrow,
  PlayDisabled,
  PortableWifiOff,
  WifiTethering,
} from "@mui/icons-material";
import {
  Box,
  Button,
  ButtonGroup,
  CircularProgress,
  IconButton,
  Stack,
  Tooltip,
  Typography,
} from "@mui/joy";
import { useEffect, useState } from "react";
import { specialtyCopy } from "@/lib/features/specialty/copy";
import { useGoLiveHandoff } from "@/src/hooks/goLiveHandoffHooks";
import { useOwnShowContext } from "@/src/hooks/ownShowContext";
import { FLOWSHEET_MOBILE_QUERY } from "./Entries/tableStyles";
import { useMediaQuery } from "@/src/hooks/useMediaQuery";
import { useOneTapPrograms, useWarmCurrentShow } from "@/src/hooks/specialtyHooks";
import GoLiveHandoffDialog from "./GoLiveHandoffDialog";

export default function GoLive() {
  const { live, autoplay, setAutoPlay, loading, goLive, leave } =
    useShowControl();
  const ownShow = useOwnShowContext();
  const phase = ownShow?.phase ?? (live ? "live" : "signOn");
  const isFinishing = phase === "finishing";
  const isOnAir = phase === "live" || phase === "checking";
  const isSaving = useFlowsheetSaving();
  // Prompt state lives here, not in useShowControl — that hook runs in every
  // entry row, so opening the dialog from there would re-render the table.
  const { prompt, deciding, refusal, requestGoLive, decide, cancel } =
    useGoLiveHandoff(goLive);

  const oneTapPrograms = useOneTapPrograms();
  useWarmCurrentShow();
  const narrow = useMediaQuery(FLOWSHEET_MOBILE_QUERY);
  // On a phone the one-tap buttons lead the off-air screen instead of crowding
  // the header row beside the usual Go Live.
  const leadWithOneTap = narrow && phase === "signOn" && oneTapPrograms.length > 0;

  // Both controls below route through this. The icon button used to carry its
  // own copy of the toggle, which would have made it a silent bypass of the
  // handoff prompt — the one path where a DJ can still be attached to somebody
  // else's show without being asked.
  const toggle = () => {
    if (isOnAir) {
      if (ownShow) {
        void ownShow.endShow();
      } else {
        leave();
      }
      return;
    }
    void requestGoLive();
  };

  // Must match the server's markup until this flips true post-mount, or the
  // aria-label/disabled/loading props React hydrates onto these elements
  // won't match server HTML.
  const [mounted, setMounted] = useState(false);
  useEffect(() => {
    setMounted(true);
  }, []);
  // SSR always renders as if the session were still unresolved (mounted is
  // false server-side too), so the client's first pass must hold `loading`
  // true regardless of the real value or React sees a disabled/Mui-loading
  // class diff during hydration. Include `ownShow.ending` because `endShow()`
  // invokes `OwnShowProvider`'s own `useLeaveShowMutation()` instance.
  const effectiveLoading = mounted
    ? loading || (ownShow?.ending ?? false)
    : true;
  const goLiveLabel = effectiveLoading
    ? "Loading..."
    : isOnAir
      ? "Click to leave"
      : "Click to go live";

  const oneTapButtons =
    phase !== "signOn"
      ? null
      : oneTapPrograms.map((program) => (
          <Button
            key={program.id}
            variant="solid"
            color="primary"
            disabled={effectiveLoading}
            onClick={() =>
              void requestGoLive(undefined, {
                tag: { specialty_id: program.id },
                program: program.name,
              })
            }
            data-testid="flowsheet-go-live-as"
          >
            {specialtyCopy.goLiveAs(program)}
          </Button>
        ));

  const controls = (
    <Stack direction="row" spacing={1} alignItems="center">
      <Tooltip
        title={`Autoplay is ${autoplay ? "On" : "Off"}`}
        placement="top"
        size="sm"
        variant="outlined"
      >
        <IconButton
          disabled={phase !== "live"}
          variant="outlined"
          color={autoplay ? "primary" : "neutral"}
          onClick={() => setAutoPlay(!autoplay)}
        >
          {autoplay ? <PlayArrow /> : <PlayDisabled />}
        </IconButton>
      </Tooltip>
      {isSaving ? (
        <Tooltip title="Saving changes…" placement="top" variant="outlined">
          <CircularProgress
            size="sm"
            color="neutral"
            variant="soft"
            sx={{ "--CircularProgress-size": "22px" }}
          />
        </Tooltip>
      ) : null}
      {leadWithOneTap ? null : oneTapButtons}
      {isFinishing ? (
        <Tooltip
          title="Return to off-air view"
          placement="top"
          size="sm"
          variant="outlined"
        >
          <Button
            variant="solid"
            color="primary"
            onClick={() => ownShow?.done()}
            data-testid="flowsheet-done-button"
          >
            Done
          </Button>
        </Tooltip>
      ) : (
        <Tooltip
          title={goLiveLabel}
          placement="top"
          size="sm"
          variant="outlined"
        >
          <ButtonGroup>
            <IconButton
              variant="outlined"
              onClick={toggle}
              disabled={effectiveLoading}
              data-testid="flowsheet-go-live-button"
            >
              {isOnAir ? <PortableWifiOff /> : <WifiTethering />}
            </IconButton>
            <Button
              variant={isOnAir ? "solid" : "outlined"}
              color={isOnAir ? "primary" : "neutral"}
              onClick={toggle}
              disabled={effectiveLoading}
              loading={effectiveLoading}
              data-testid="flowsheet-live-status"
              sx={{ transition: "all 0.25s ease" }}
            >
              {isOnAir ? "You Are On Air" : "You Are Off Air"}
              <Box
                sx={{
                  width: 10,
                  height: 10,
                  borderRadius: "50%",
                  flexShrink: 0,
                  ml: 1,
                  backgroundColor: isOnAir
                    ? "var(--wxyc-palette-onAir-indicator)"
                    : "neutral.500",
                  boxShadow: isOnAir
                    ? "0 0 6px 2px var(--wxyc-palette-onAir-glow)"
                    : "none",
                  transition: "all 0.25s ease",
                }}
              />
            </Button>
          </ButtonGroup>
        </Tooltip>
      )}
      <GoLiveHandoffDialog
        prompt={prompt}
        deciding={deciding}
        onDecide={(intent) => void decide(intent)}
        onCancel={cancel}
      />
    </Stack>
  );

  const refusalNote = refusal ? (
    <Typography level="body-sm" color="danger" role="alert">
      {refusal}
    </Typography>
  ) : null;

  if (!leadWithOneTap) {
    return refusal ? (
      <Stack spacing={1}>
        {controls}
        {refusalNote}
      </Stack>
    ) : (
      controls
    );
  }
  return (
    <Stack spacing={1}>
      {oneTapButtons}
      <Typography level="body-sm">{specialtyCopy.goLiveAsWhy}</Typography>
      {refusalNote}
      {controls}
    </Stack>
  );
}
