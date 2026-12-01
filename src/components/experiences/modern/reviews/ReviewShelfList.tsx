import { useId, type ReactNode } from "react";
import { Box, Sheet, Typography } from "@mui/joy";
import type { IntakeItem } from "@wxyc/shared";
import GroupStrip from "../GroupStrip";
import HeadedSection from "./HeadedSection";
import { REVIEW_COPY } from "./copy";
import { day } from "./useReviewWrite";

/** Marks a review shelf row, whose rows sit in one list per day: the next row can be in the next day's list. */
export const SHELF_ROW_PROPS = { "data-shelf-row": "" } as const;

/** `neighboursOf` for a review shelf row: the rows either side of it across every day's list, next first, read from the shelf's own rows rather than the row's siblings. The shelf is the row's nearest `section`, so a day's group must never be one. */
export function shelfNeighboursOf(row: Element | null | undefined): (Element | undefined)[] {
  const rows = Array.from(row?.closest("section")?.querySelectorAll("[data-shelf-row]") ?? []);
  const at = row ? rows.indexOf(row) : -1;
  return at < 0 ? [undefined, undefined] : [rows[at + 1], rows[at - 1]];
}

/** Consecutive records added on the same station day, in the order given. */
function byDay(rows: IntakeItem[]): { day: string; rows: IntakeItem[] }[] {
  const groups: { day: string; rows: IntakeItem[] }[] = [];
  for (const row of rows) {
    const added = day(row.logged_at);
    const last = groups.at(-1);
    if (last?.day === added) {
      last.rows.push(row);
    } else {
      groups.push({ day: added, rows: [row] });
    }
  }
  return groups;
}

/**
 * A unique, stable key for each group: its day, and which group of that day it is. Records whose date can't be read share one empty day that need not sit together, so the day alone can repeat; a position would remount every later group when one empties, taking the rows the focus moves to with it.
 */
function keyedByDay(groups: { day: string; rows: IntakeItem[] }[]) {
  const seen = new Map<string, number>();
  return groups.map((group) => {
    const n = seen.get(group.day) ?? 0;
    seen.set(group.day, n + 1);
    return { key: `${group.day}#${n}`, group };
  });
}

/** One day's records, named by its heading, which sticks to the top of the page's scroll while its rows pass under it. */
function DayGroup({ added, rows, row }: { added: string; rows: IntakeItem[]; row: (item: IntakeItem) => ReactNode }) {
  const id = useId();
  return (
    // A group, not a section: `shelfNeighboursOf` and the checkout find the shelf's region with `closest("section")`.
    <div role="group" aria-labelledby={id}>
      <Box component="h4" id={id} aria-label={REVIEW_COPY.screen.dayGroup(added, rows.length)} sx={{ position: "sticky", top: 0, zIndex: 2, m: 0 }}>
        <GroupStrip label={`${REVIEW_COPY.screen.added} ${added}`} count={rows.length} />
      </Box>
      <Box component="ul" role="list" sx={{ listStyle: "none", m: 0, p: 0 }}>
        {rows.map(row)}
      </Box>
    </div>
  );
}

/**
 * The review shelf: its records, oldest first as given, in one list per day added, inside a section named by `title` (kept off the screen, since the tab says where you are). The section takes the focus from code, not the Tab key, so the focus has somewhere named to go when the last row leaves.
 * `row` draws each record as a keyed list item (`ReviewShelfRow`).
 *
 * The `Sheet` clips rather than hides its overflow, so the page's scroll region stays the scroll container the day headings stick to.
 */
export default function ReviewShelfList({ title, rows, empty, row }: { title: string; rows: IntakeItem[]; empty: string; row: (item: IntakeItem) => ReactNode }) {
  return (
    <HeadedSection title={title} titleLevel="title-lg" hideTitle tabIndex={-1} sx={{ display: "block", outline: "none" }}>
      {rows.length === 0 ? (
        <Typography level="body-sm">{empty}</Typography>
      ) : (
        <Sheet variant="outlined" sx={{ borderRadius: "sm", overflow: "clip", containerType: "inline-size" }}>
          {keyedByDay(byDay(rows)).map(({ key, group }) => (
            <DayGroup key={key} added={group.day} rows={group.rows} row={row} />
          ))}
        </Sheet>
      )}
    </HeadedSection>
  );
}
