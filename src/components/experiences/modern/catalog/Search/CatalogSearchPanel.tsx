"use client";

import {
  ENTRY_PANEL_MODIFIERS,
  entryPanelSx,
  withReducedMotion,
} from "@/src/components/experiences/modern/flowsheet/Search/entryBarStyles";
import { useMediaQuery } from "@/src/hooks/useMediaQuery";
import { Popper } from "@mui/base/Popper";
import { Box, Divider, Sheet, Typography } from "@mui/joy";
import type { SxProps } from "@mui/joy/styles/types";
import { useRef, type ReactNode } from "react";
import { Transition } from "react-transition-group";
import {
  catalogSearchHelpCountSx,
  catalogSearchHelpKeyCapSx,
  catalogSearchHelpOptionSx,
  catalogSearchHelpRememberedSx,
  catalogSearchJoinedBorder,
} from "./catalogSearchBoxStyles";

export type CatalogSearchPanelOption = {
  text: string;
  description?: ReactNode;
  tag?: string;
  /** Said at the right, of where the option looks. */
  where?: string;
  /** The label of the group the option is listed in; the group follows the options that have none. */
  group?: string;
  /** Said at the right; empty holds the column for a count that is not known. */
  count?: string;
};

type Props = {
  open: boolean;
  anchorEl: HTMLElement | null;
  heading: ReactNode;
  id: string;
  listboxId: string;
  optionId: (index: number) => string;
  options: CatalogSearchPanelOption[];
  highlighted: number;
  onHighlight: (index: number) => void;
  onPick: (index: number) => void;
  footer: ReactNode;
};

/** A key as it is drawn in a line of help. */
export function KeyCap({ children }: { children: string }) {
  return (
    <Box component="kbd" sx={catalogSearchHelpKeyCapSx}>
      {children}
    </Box>
  );
}

/**
 * The panel joined under the catalog search box: a titled list of options and
 * the lines below it. Focus stays in the search input, which owns the keys and
 * names the highlighted option.
 */
export default function CatalogSearchPanel({
  open,
  anchorEl,
  heading,
  id,
  listboxId,
  optionId,
  options,
  highlighted,
  onHighlight,
  onPick,
  footer,
}: Props) {
  const ref = useRef<HTMLDivElement>(null);
  const reducedMotion = useMediaQuery("(prefers-reduced-motion: reduce)");
  const headingId = `${listboxId}-heading`;
  const groupId = `${listboxId}-group`;
  // One group at most.
  const group = options.find((option) => option.group)?.group;

  const renderOption = (option: CatalogSearchPanelOption, index: number) => (
    <Box
      key={`${option.text}\n${option.where}`}
      component="button"
      type="button"
      role="option"
      id={optionId(index)}
      aria-selected={index === highlighted}
      tabIndex={-1}
      onMouseMove={() => onHighlight(index)}
      // A later click of a double click never picks: the first one may have
      // swapped this option in under the pointer. A key press counts no clicks.
      onClick={(event) => {
        if (event.detail <= 1) {
          onPick(index);
        }
      }}
      sx={catalogSearchHelpOptionSx}
    >
      <Box sx={{ minWidth: 0, flex: 1 }}>
        <Typography
          component="span"
          level="body-sm"
          textColor="text.primary"
          fontWeight="md"
          sx={option.group ? catalogSearchHelpRememberedSx : undefined}
          data-example
        >
          {option.text}
        </Typography>
        {option.description && (
          <Typography component="span" level="body-xs" textColor="text.secondary" display="block">
            {option.description}
          </Typography>
        )}
      </Box>
      {option.where && (
        <Typography component="span" level="body-xs" textColor="text.secondary" flexShrink={0} data-where>
          {option.where}
        </Typography>
      )}
      {option.count !== undefined && (
        <Typography
          component="span"
          level="body-xs"
          textColor="text.secondary"
          data-count
          sx={catalogSearchHelpCountSx}
        >
          {option.count}
        </Typography>
      )}
      {option.tag && (
        <Typography component="span" level="body-xs" sx={{ color: "primary.500", flexShrink: 0 }}>
          {option.tag}
        </Typography>
      )}
    </Box>
  );

  return (
    <Popper
      open={open && Boolean(anchorEl)}
      anchorEl={anchorEl}
      placement="bottom-start"
      disablePortal
      transition
      modifiers={ENTRY_PANEL_MODIFIERS}
      // Level with the menus of the box's own selects, which are appended later and so open over it.
      style={{ zIndex: "var(--wxyc-zIndex-popup)" }}
    >
      {({ TransitionProps }) => (
        <Transition {...TransitionProps} nodeRef={ref} appear timeout={reducedMotion ? 0 : 180}>
          {(status) => {
            const shown = status === "entering" || status === "entered";
            return (
              // CSS only: Material transitions crash under the Joy theme.
              <Box
                ref={ref}
                sx={{
                  transformOrigin: "top center",
                  ...withReducedMotion({
                    transition: "opacity 180ms ease, transform 180ms cubic-bezier(0.4, 0, 0.2, 1)",
                  }),
                  opacity: shown ? 1 : 0,
                  transform: shown ? "scaleY(1)" : "scaleY(0.97)",
                }}
              >
                <Sheet
                  id={id}
                  variant="outlined"
                  data-testid="catalog-search-help-panel"
                  // A press on the panel must not take focus from the input.
                  onMouseDown={(event) => event.preventDefault()}
                  sx={{ ...(entryPanelSx(catalogSearchJoinedBorder) as object), overflowY: "auto" } as SxProps}
                >
                  <Typography
                    id={headingId}
                    level="body-xs"
                    textColor="text.tertiary"
                    sx={{ px: 1.5, pt: 1, overflowWrap: "anywhere" }}
                  >
                    {heading}
                  </Typography>
                  <Box id={listboxId} role="listbox" aria-labelledby={headingId} sx={{ py: 0.5, flexShrink: 0 }}>
                    {options.map((option, index) => !option.group && renderOption(option, index))}
                    {group && (
                      <Box role="group" aria-labelledby={groupId}>
                        <Typography
                          id={groupId}
                          role="presentation"
                          level="body-xs"
                          textColor="text.tertiary"
                          sx={{ px: 1.5, pt: 0.5 }}
                        >
                          {group}
                        </Typography>
                        {options.map((option, index) => option.group && renderOption(option, index))}
                      </Box>
                    )}
                  </Box>
                  <Divider />
                  <Box sx={{ px: 1.5, py: 0.75, flexShrink: 0 }}>{footer}</Box>
                </Sheet>
              </Box>
            );
          }}
        </Transition>
      )}
    </Popper>
  );
}
