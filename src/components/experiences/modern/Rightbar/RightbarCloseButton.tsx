"use client";

import { applicationSlice } from "@/lib/features/application/frontend";
import { useAppDispatch } from "@/lib/hooks";
import CloseOutlined from "@mui/icons-material/CloseOutlined";
import IconButton from "@mui/joy/IconButton";

export default function RightbarCloseButton() {
  const dispatch = useAppDispatch();

  return (
    <IconButton
      size="sm"
      variant="plain"
      color="neutral"
      onClick={() => dispatch(applicationSlice.actions.closeSidebar())}
      aria-label="Close sidebar"
      sx={{ display: { xs: "inline-flex", md: "none" } }}
    >
      <CloseOutlined fontSize="small" />
    </IconButton>
  );
}
