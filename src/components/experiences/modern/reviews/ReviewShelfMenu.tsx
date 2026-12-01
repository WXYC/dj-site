"use client";

import type { JSX } from "react";
import { createPortal } from "react-dom";
import { ClickAwayListener } from "@mui/material";
import Popper from "@mui/material/Popper";
import { MenuItem, MenuList } from "@mui/joy";
import { useMenuFocus } from "@/src/hooks/useMenuFocus";
import { fitMenuToViewport } from "../admin/rotation/shelf/fitMenuToViewport";
import { toAnchor, type ShelfMenuAnchor } from "../admin/rotation/shelf/ShelfRowMenu";
import { REVIEW_COPY } from "./copy";

const MENU_GAP_PX = 4;

export type ReviewShelfMenuProps = {
  anchor: ShelfMenuAnchor;
  /** Takes the focus back when the menu closes: the row, which a right-click's point anchor doesn't name. */
  returnTo: HTMLElement;
  /** The ids of the elements that name the record, which name the menu for the record it acts on. */
  labelledBy: string;
  /** Whether Open record is offered: a music director's row only, since a DJ has no record page. */
  canOpenRecord: boolean;
  /** False while the row's checkout is locked. */
  canReview: boolean;
  onClose: () => void;
  onReview: () => void;
  onOpenRecord: () => void;
};

/**
 * A review shelf row's actions as a menu, opened by a right-click on the row, its ContextMenu key or Shift+F10, so the keyboard and the pointer reach one action list: Review, then Open record for a music director.
 */
export default function ReviewShelfMenu({ anchor, returnTo, labelledBy, canOpenRecord, canReview, onClose, onReview, onOpenRecord }: ReviewShelfMenuProps): JSX.Element {
  const listRef = useMenuFocus<HTMLUListElement>(returnTo);
  const run = (action: () => void) => () => {
    onClose();
    action();
  };

  // Joy's MenuList stamps first/last-child props onto its direct children, so every item is built into one flat array: a Fragment cannot take them.
  const items: JSX.Element[] = [
    <MenuItem key="review" disabled={!canReview} onClick={run(onReview)}>
      {REVIEW_COPY.screen.review}
    </MenuItem>,
  ];
  if (canOpenRecord) {
    items.push(
      <MenuItem key="open" onClick={run(onOpenRecord)}>
        {REVIEW_COPY.screen.openRecord}
      </MenuItem>,
    );
  }

  return createPortal(
    <ClickAwayListener onClickAway={onClose}>
      <Popper
        open
        anchorEl={toAnchor(anchor)}
        placement="bottom-start"
        sx={{ zIndex: 10000 }}
        modifiers={[{ name: "offset", options: { offset: [0, MENU_GAP_PX] } }, fitMenuToViewport(MENU_GAP_PX)]}
      >
        <MenuList
          variant="outlined"
          size="sm"
          role="menu"
          ref={listRef}
          aria-labelledby={labelledBy}
          onKeyDown={(event) => {
            if (event.key === "Escape" || event.key === "Tab") onClose();
          }}
          sx={{ boxShadow: "md", bgcolor: "background.popup", minWidth: 200, maxHeight: "inherit", overflowY: "auto" }}
        >
          {items}
        </MenuList>
      </Popper>
    </ClickAwayListener>,
    document.body,
  );
}
