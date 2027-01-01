"use client";

import { ENTRY_TONES } from "@/lib/features/experiences/modern/tokens/roles";
import { useOwnShowContext } from "@/src/hooks/ownShowContext";
import { InfoOutlined } from "@mui/icons-material";
import { Alert } from "@mui/joy";

export const FINISHING_BANNER_COPY =
  "Your show has ended. You can still finish your playlist.";

export default function FinishingBanner() {
  const ownShow = useOwnShowContext();

  if (ownShow?.phase !== "finishing") {
    return null;
  }

  return (
    <Alert
      role="status"
      color={ENTRY_TONES.endShow.color}
      variant={ENTRY_TONES.endShow.variant}
      startDecorator={<InfoOutlined fontSize="small" />}
      data-testid="flowsheet-finishing-banner"
      sx={{ mb: 1.5, borderRadius: "md" }}
    >
      {FINISHING_BANNER_COPY}
    </Alert>
  );
}
