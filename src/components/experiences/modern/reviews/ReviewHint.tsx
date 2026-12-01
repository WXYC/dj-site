import { Chip, Tooltip, Typography } from "@mui/joy";
import { useReviewProbablyExists } from "@/src/hooks/useReviewProbablyExists";
import { REVIEW_COPY } from "./copy";

const COPY = REVIEW_COPY.intake;

/** A review shelf row's hint that a review probably exists already; draws nothing when none is found. */
export default function ReviewHint({ artist, album }: { artist: string; album: string }) {
  const { library, formCount } = useReviewProbablyExists(artist, album, true);
  return (
    <>
      {library && <Typography level="body-sm">{COPY.hintLibrary(artist, album)}</Typography>}
      {formCount > 0 && <Typography level="body-sm">{COPY.hintForms(formCount, artist)}</Typography>}
    </>
  );
}

/** One hint as a chip: its sentence is the tooltip and the accessible name, and the chip takes the focus so the tooltip opens from the keyboard too. */
function HintChip({ label, sentence }: { label: string; sentence: string }) {
  return (
    <Tooltip variant="outlined" size="sm" title={sentence} enterDelay={400}>
      <Chip size="sm" variant="outlined" tabIndex={0} aria-label={sentence} sx={{ cursor: "default" }}>
        {label}
      </Chip>
    </Tooltip>
  );
}

/** `ReviewHint` as chips, for the review shelf's compact rows; draws nothing when none is found. */
export function ReviewHintChips({ artist, album }: { artist: string; album: string }) {
  const { library, formCount } = useReviewProbablyExists(artist, album, true);
  return (
    <>
      {library && <HintChip label={COPY.hintLibraryChip} sentence={COPY.hintLibrary(artist, album)} />}
      {formCount > 0 && <HintChip label={COPY.hintFormsChip(formCount)} sentence={COPY.hintForms(formCount, artist)} />}
    </>
  );
}
