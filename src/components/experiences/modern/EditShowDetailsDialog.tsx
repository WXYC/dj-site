"use client";

import { useState } from "react";
import {
  Button,
  FormControl,
  FormHelperText,
  FormLabel,
  Input,
  Option,
  Select,
  Stack,
  Typography,
} from "@mui/joy";
import type { SpecialtyShowRef } from "@wxyc/shared";
import { useUpdateShowMutation } from "@/lib/features/flowsheet/api";
import { useGetSpecialtyShowsQuery } from "@/lib/features/specialty/api";
import { SHOW_TITLE_MAX_LENGTH, specialtyCopy } from "@/lib/features/specialty/copy";
import { programsForStart } from "@/lib/features/specialty/slot-match";
import RequestLineControl from "@/src/components/experiences/modern/RequestLineControl";
import ConfirmDialog from "@/src/components/experiences/modern/ConfirmDialog";
import { refusalSentenceOf } from "@/lib/features/show-playlist/api";

const NONE = "none";

/**
 * Changes an open or ended show's program and title. The caller decides whether
 * to offer it; the server refuses the rest, and its refusals are worded by the
 * update mutation, so this only shows the sentence it is handed. Mount one per
 * show (keyed) so the form starts from that show's values.
 */
export default function EditShowDetailsDialog({
  showId,
  specialty,
  showName,
  startTime,
  onClose,
}: {
  showId: number;
  /** The show's current program; null when it is freeform or not known. */
  specialty: Pick<SpecialtyShowRef, "id" | "name"> | null | undefined;
  showName: string | null | undefined;
  /** ISO-8601 instant the show began, for naming the program that usually airs then. */
  startTime: string;
  onClose: () => void;
}) {
  const { data: catalog = [] } = useGetSpecialtyShowsQuery();
  const [updateShow, { isLoading }] = useUpdateShowMutation();
  // Snapshot the values the dialog opened with so background prop updates while
  // it is open neither drop a retired/unlisted selection nor cause Save to
  // overwrite an untouched field with its stale opening value.
  const [initialSpecialty] = useState(specialty ?? null);
  const [initialShowName] = useState(showName ?? "");
  const [choice, setChoice] = useState(initialSpecialty ? String(initialSpecialty.id) : NONE);
  const [title, setTitle] = useState(initialShowName);
  const [refusal, setRefusal] = useState<string | null>(null);

  // A retired program is never a new choice, but it stays the initial value so
  // the select can show it and the DJ can clear it.
  const programs = catalog.filter((p) => p.active || p.id === initialSpecialty?.id);
  const current =
    initialSpecialty && !programs.some((p) => p.id === initialSpecialty.id)
      ? initialSpecialty
      : null;

  // A suggestion only: it never touches `choice` or the save body. A show
  // tagged with any program that shares its slot needs no suggestion; otherwise
  // the first match in catalog order is named.
  const slotPrograms = programsForStart(startTime, catalog).map((match) => match.program);
  const hint = slotPrograms.some((p) => p.id === initialSpecialty?.id)
    ? null
    : (slotPrograms[0]?.name ?? null);

  const save = async () => {
    const body: { specialty_id?: number | null; show_name?: string | null } = {};
    const nextId = choice === NONE ? null : Number(choice);
    if (nextId !== (initialSpecialty?.id ?? null)) {
      body.specialty_id = nextId;
    }
    const nextTitle = title.trim();
    if (nextTitle !== initialShowName.trim()) {
      body.show_name = nextTitle || null;
    }
    if (Object.keys(body).length === 0) {
      onClose();
      return;
    }
    setRefusal(null);
    try {
      await updateShow({ showId, ...body }).unwrap();
      onClose();
    } catch (error) {
      // Null is a refusal for the site's general handling, which has toasted it.
      setRefusal(refusalSentenceOf(error));
    }
  };

  return (
    <ConfirmDialog
      open
      role="dialog"
      title={specialtyCopy.editDetailsTitle}
      pending={isLoading}
      onClose={onClose}
      actions={
        <Stack direction="row" spacing={1} sx={{ justifyContent: "flex-end" }}>
          <Button variant="plain" color="neutral" disabled={isLoading} onClick={onClose}>
            {specialtyCopy.cancel}
          </Button>
          <Button loading={isLoading} onClick={() => void save()}>
            {specialtyCopy.save}
          </Button>
        </Stack>
      }
    >
      <Stack spacing={2}>
        <FormControl>
          <FormLabel>{specialtyCopy.programLabel}</FormLabel>
          <Select value={choice} onChange={(_e, value) => setChoice(value ?? NONE)}>
            <Option value={NONE}>{specialtyCopy.noneFreeform}</Option>
            {current && <Option value={String(current.id)}>{current.name}</Option>}
            {programs.map((p) => (
              <Option key={p.id} value={String(p.id)}>
                {p.name}
              </Option>
            ))}
          </Select>
          {hint && <FormHelperText>{specialtyCopy.slotHint(hint)}</FormHelperText>}
        </FormControl>
        <FormControl>
          <FormLabel>{specialtyCopy.titleLabel}</FormLabel>
          <Input
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            slotProps={{ input: { maxLength: SHOW_TITLE_MAX_LENGTH } }}
          />
        </FormControl>
        <RequestLineControl showId={showId} />
        {refusal && (
          <Typography level="body-sm" color="danger" role="alert">
            {refusal}
          </Typography>
        )}
      </Stack>
    </ConfirmDialog>
  );
}
