"use client";

import type { JSX } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { IconButton, Tooltip } from "@mui/joy";
import { SettingsOutlined } from "@mui/icons-material";

/**
 * Opens the replacement-windows configuration dialog via `?windows=1` so the
 * modal stays linkable and sits with page-level actions rather than list filters.
 */
export default function RotationWindowsButton(): JSX.Element {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();

  const openWindows = () => {
    const next = new URLSearchParams(searchParams.toString());
    next.set("windows", "1");
    router.replace(`${pathname}?${next.toString()}`, { scroll: false });
  };

  return (
    <Tooltip variant="outlined" size="sm" title="Replacement windows">
      <IconButton
        variant="outlined"
        color="neutral"
        aria-label="Replacement windows"
        onClick={openWindows}
        sx={{ flexGrow: 0 }}
      >
        <SettingsOutlined />
      </IconButton>
    </Tooltip>
  );
}
