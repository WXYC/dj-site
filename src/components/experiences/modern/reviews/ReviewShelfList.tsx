import { useId, type ReactNode } from "react";
import { Box, Sheet, Typography } from "@mui/joy";
import type { IntakeItem } from "@wxyc/shared";
import GroupStrip from "../GroupStrip";
import HeadedSection from "./HeadedSection";
import { REVIEW_COPY } from "./copy";
import { day } from "./useReviewWrite";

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

/** One day's records, named by its heading, which sticks to the top of the page's scroll while its rows pass under it. */
function DayGroup({ added, rows, row }: { added: string; rows: IntakeItem[]; row: (item: IntakeItem) => ReactNode }) {
  const id = useId();
  return (
    // A group, not a section: the checkout finds the shelf's region with `closest("section")`.
    <div role="group" aria-labelledby={id}>
      <Box component="h4" id={id} sx={{ position: "sticky", top: 0, zIndex: 2, m: 0 }}>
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
          {byDay(rows).map((group) => (
            <DayGroup key={group.day} added={group.day} rows={group.rows} row={row} />
          ))}
        </Sheet>
      )}
    </HeadedSection>
  );
}
