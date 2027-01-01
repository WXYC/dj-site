"use client";

import type { JSX } from "react";
import Logo from "@/src/components/shared/Branding/Logo";
import DragHandleIcon from "@mui/icons-material/DragHandle";
import Box from "@mui/joy/Box";
import IconButton from "@mui/joy/IconButton";
import Sheet from "@mui/joy/Sheet";
import { useAppDispatch, useAppSelector } from "@/lib/hooks";
import { applicationSlice } from "@/lib/features/application/frontend";

export default function MobileHeader(): JSX.Element {
  const dispatch = useAppDispatch();
  const sidebarOpen = useAppSelector(applicationSlice.selectors.getSidebarOpen);
  const toggleSidebar = () => {
    dispatch(applicationSlice.actions.toggleSidebar());
  };

  return (
    <Sheet
      sx={{
        display: { xs: "flex", md: "none" },
        justifyContent: "space-between",
        alignItems: "center",
        position: "fixed",
        top: 0,
        width: "100vw",
        height: "var(--Header-height)",
        zIndex: 9995,
        py: 1,
        px: 2,
        gap: 1,
        boxShadow: "sm",
      }}
    >
      <IconButton
        onClick={toggleSidebar}
        variant="outlined"
        color="neutral"
        size="sm"
        aria-label={sidebarOpen ? "Close navigation" : "Open navigation"}
        aria-expanded={sidebarOpen}
      >
        <DragHandleIcon />
      </IconButton>
      <Box sx={{ height: "100%" }}>
        <Logo />
      </Box>
      <Box />
    </Sheet>
  );
}
