"use client";

import { Button, Typography } from "@mui/joy";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import type { IntakeItem, Reviewer } from "@wxyc/shared";
import { useCheckoutIntakeItemMutation } from "@/lib/features/reviews/intakeApi";
import { useMounted } from "@/src/hooks/useRowWrite";
import { onReviewShelf } from "@/lib/features/reviews/holder";
import { byKind } from "@/lib/features/reviews/kind";
import { oldestLoggedFirst } from "@/lib/features/reviews/newMusic";
import ListenLinks from "./ListenLinks";
import ReviewShelfList, { shelfNeighboursOf } from "./ReviewShelfList";
import ReviewShelfRow from "./ReviewShelfRow";
import { REVIEW_COPY } from "./copy";
import ActionTooltip from "./ActionTooltip";
import { moveRowToTab } from "./flyToTab";
import { focusAfterRowLeaves, PRIMARY_ACTION_PROPS } from "./RecordRow";
import { intakeRecord } from "./recordLine";
import { useAskADj } from "./useAskADj";
import type { ReviewWrite } from "./useReviewWrite";

/** The review shelf's list, and for a music director the reviewers-load alert and each record's More menu. It assumes its caller has applied the `useCanSeeReviews` check and the load-failed gate, and takes the reviewers read and the `useReviewWrite` the caller built for this tab: My reviews is a separate tab with its own write wiring, so a lock set here does not carry over to it. */
export default function ReviewShelfScreen({ items, isMD, reviewers, write, lock }: { items: IntakeItem[]; isMD: boolean; reviewers: { isError: boolean; isLoading: boolean; data?: Reviewer[] } } & ReviewWrite) {
  const [checkout] = useCheckoutIntakeItemMutation();
  const router = useRouter();
  // A checkout outlives the screen when the DJ navigates away mid-click; the toast and the focus are skipped then.
  const mounted = useMounted();
  const onShelf = oldestLoggedFirst(items.filter(onReviewShelf));
  const { alert, moreMenu, shelfRecordId, shelfAlbumId } = useAskADj({ reviewers, write, lock });

  // Starts the checkout from an element in the row: the Review button, or the row itself after its menu's Review.
  const review = (i: IntakeItem, from: HTMLElement) => {
    // Read before the write, while the row is drawn: React no longer holds the event's element afterwards, and a reload can take the row, and its neighbours with it, off the page before the write returns.
    const row = from.closest("li");
    const neighbours = shelfNeighboursOf(row);
    const lane = from.closest<HTMLElement>("section");
    void write(i.id, "checkout", async () => {
      await checkout(i.id).unwrap();
      if (!mounted.current) {
        return;
      }
      toast(byKind(i, { disc: REVIEW_COPY.screen.yoursToReview, digital: REVIEW_COPY.screen.yoursToReviewDigital }), {
        action: { label: REVIEW_COPY.screen.openIt, onClick: () => router.push(`/dashboard/reviews/mine?stage=open&highlight=${i.id}`) },
      });
      if (row) {
        await moveRowToTab(row, "/dashboard/reviews/mine");
      }
    }).then((outcome) => {
      // A lost race's reload takes the row away too (someone else has the record now), so the focus moves then as well, as on My reviews; a failed write leaves the row, and the focus with it.
      if ((outcome === "applied" || outcome === "raced") && mounted.current) {
        focusAfterRowLeaves(neighbours, lane);
      }
    });
  };

  return (
    <>
      {isMD && alert}
      {onShelf.length > 0 && <Typography>{REVIEW_COPY.screen.shelfIntro(onShelf.length)}</Typography>}
      <ReviewShelfList title={REVIEW_COPY.screen.shelfTitle} rows={onShelf} empty={REVIEW_COPY.screen.shelfEmpty} row={(i) => {
        const locked = lock(i.id, "checkout");
        return (
          <ReviewShelfRow
            key={i.id}
            item={i}
            isMD={isMD}
            artistId={shelfRecordId(i)}
            albumId={shelfAlbumId(i)}
            canReview={!locked.disabled}
            onReview={(row) => review(i, row)}
            actions={
              <>
                <ListenLinks links={intakeRecord(i).links} labelledBy={`${shelfRecordId(i)} ${shelfAlbumId(i)}`} />
                <ActionTooltip title={byKind(i, { disc: REVIEW_COPY.tooltips.reviewDisc, digital: REVIEW_COPY.tooltips.reviewDigital })}>
                  <Button size="sm" {...PRIMARY_ACTION_PROPS} {...locked} onClick={(event) => review(i, event.currentTarget)}>{REVIEW_COPY.screen.review}</Button>
                </ActionTooltip>
                {isMD && moreMenu(i)}
              </>
            }
          />
        );
      }} />
    </>
  );
}
