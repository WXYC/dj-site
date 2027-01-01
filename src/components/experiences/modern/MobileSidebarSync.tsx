"use client";

import { useEffect, useRef, useState } from "react";
import { useTheme } from "@mui/joy/styles";
import { usePathname } from "next/navigation";
import { applicationSlice } from "@/lib/features/application/frontend";
import { useAppDispatch, useAppSelector } from "@/lib/hooks";
import {
  closeSidebarCSS,
  openSidebarCSS,
} from "@/src/utilities/modern/catalog/utilities";

const FLOATING_OVERLAY_SELECTOR =
  '[role="dialog"], [role="alertdialog"], [role="menu"], [role="listbox"]';

function isOverlayVisible(element: Element): boolean {
  let current: Element | null = element;
  while (current && current !== document.documentElement) {
    if (
      (current as HTMLElement).hidden ||
      current.getAttribute("aria-hidden") === "true"
    ) {
      return false;
    }
    const style = window.getComputedStyle(current);
    if (style.display === "none" || style.visibility === "hidden") {
      return false;
    }
    current = current.parentElement;
  }
  return true;
}

function hasVisibleFloatingOverlay(): boolean {
  return Array.from(
    document.querySelectorAll(FLOATING_OVERLAY_SELECTOR)
  ).some(isOverlayVisible);
}

/**
 * Single driver for the mobile sidebar drawer's DOM side effects
 * (`--SideNavigation-slideIn` and body scroll lock) and dismissal lifecycle.
 *
 * Below `md`, `Leftbar`, `Rightbar`, and `RightbarMobileClose` position from
 * `--SideNavigation-slideIn`; deriving that CSS variable here from Redux
 * `sidebarOpen` prevents imperative toggles from drifting out of phase when
 * panels open programmatically, routes change, or the viewport crosses `md`.
 */
export default function MobileSidebarSync(): null {
  const dispatch = useAppDispatch();
  const sidebarOpen = useAppSelector(applicationSlice.selectors.getSidebarOpen);
  const pathname = usePathname();
  const theme = useTheme();
  const mediaQuery = theme.breakpoints.up("md").replace(/^@media\s+/, "");

  const [isDesktop, setIsDesktop] = useState<boolean>(
    () => typeof window !== "undefined" && window.matchMedia(mediaQuery).matches
  );

  // Reset drawer state whenever the viewport crosses the mobile/desktop
  // breakpoint so neither body scroll lock nor a stale open flag carries over.
  useEffect(() => {
    const mql = window.matchMedia(mediaQuery);
    setIsDesktop(mql.matches);

    const handleChange = (event: MediaQueryListEvent) => {
      setIsDesktop(event.matches);
      dispatch(applicationSlice.actions.closeSidebar());
    };

    mql.addEventListener("change", handleChange);
    return () => {
      mql.removeEventListener("change", handleChange);
    };
  }, [mediaQuery, dispatch]);

  useEffect(() => {
    if (!sidebarOpen || isDesktop) {
      closeSidebarCSS();
      return;
    }
    openSidebarCSS();
    return closeSidebarCSS;
  }, [sidebarOpen, isDesktop]);

  const previousPathnameRef = useRef(pathname);
  useEffect(() => {
    if (previousPathnameRef.current !== pathname) {
      previousPathnameRef.current = pathname;
      if (sidebarOpen) {
        dispatch(applicationSlice.actions.closeSidebar());
      }
    }
  }, [pathname, sidebarOpen, dispatch]);

  useEffect(() => {
    if (!sidebarOpen || isDesktop) {
      return;
    }

    // Attach in capture phase on `documentElement` (`<html>`):
    // - Runs strictly after `useLeaveGuard`'s capture listener on `document`
    //   (which calls `stopPropagation()` when a dirty form blocks navigation).
    // - Runs strictly before `next/link`'s delegated React bubble `onClick`
    //   (which calls `preventDefault()` even when clicking the current route).
    const handleClickCapture = (event: MouseEvent) => {
      if (event.defaultPrevented || event.button !== 0) return;
      if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      const anchor = (event.target as Element | null)?.closest?.(
        ".FirstSidebar a[href]"
      ) as HTMLAnchorElement | null;
      if (!anchor) return;
      if ((anchor.target && anchor.target !== "_self") || anchor.hasAttribute("download")) {
        return;
      }
      dispatch(applicationSlice.actions.closeSidebar());
    };

    // Joy `<Select>` keeps its closed `[role="listbox"]` Popper mounted with
    // `display: none`, and when open it commits `display: none` during React's
    // bubble `keydown` without calling `preventDefault()`. Snapshot visible
    // overlays in capture phase so the first Escape closes only an open popup.
    const blockedEscapeEvents = new WeakSet<KeyboardEvent>();

    const handleKeyDownCapture = (event: KeyboardEvent) => {
      if (event.key === "Escape" && hasVisibleFloatingOverlay()) {
        blockedEscapeEvents.add(event);
      }
    };

    const handleKeyDownBubble = (event: KeyboardEvent) => {
      if (
        event.key !== "Escape" ||
        event.defaultPrevented ||
        blockedEscapeEvents.has(event)
      ) {
        return;
      }
      dispatch(applicationSlice.actions.closeSidebar());
    };

    const root = document.documentElement;
    root.addEventListener("click", handleClickCapture, true);
    document.addEventListener("keydown", handleKeyDownCapture, true);
    document.addEventListener("keydown", handleKeyDownBubble);
    return () => {
      root.removeEventListener("click", handleClickCapture, true);
      document.removeEventListener("keydown", handleKeyDownCapture, true);
      document.removeEventListener("keydown", handleKeyDownBubble);
    };
  }, [sidebarOpen, isDesktop, dispatch]);

  return null;
}
