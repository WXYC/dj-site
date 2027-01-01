"use client";

import { FormEvent, useState } from "react";
import "@/src/styles/classic/flowsheet.css";
import { useAppDispatch } from "@/lib/hooks";
import { flowsheetSlice } from "@/lib/features/flowsheet/frontend";
import { useAddToFlowsheetMutation } from "@/lib/features/flowsheet/api";
import { refusalSentenceOf } from "@/lib/features/show-playlist/api";
import { useGetRotationQuery } from "@/lib/features/rotation/api";
import { sortRotationReleases } from "@/lib/features/rotation/sort";
import { Rotation } from "@/lib/features/rotation/types";
import {
  isVariousArtistsEntry,
  releaseCannotSupplyArtist,
  releaseCreditIsRefused,
  seedableArtistName,
  VARIOUS_ARTISTS_REJECTION_MESSAGE,
} from "@/lib/features/flowsheet/various-artists-guard";
import { FlowsheetEntryType } from "@wxyc/shared/dtos";
import {
  breakpointGuardRejectionMessage,
  formatStationHourLabel,
  isStationHourBreakpointPresent,
  stationBreakpointMessage,
} from "@/src/utilities/stationTime";
import { useCurrentBreakpointHours } from "@/src/hooks/flowsheetHooks";
import { useWhosOn } from "@/src/hooks/whosOnHooks";
import { WHOS_ON_NAME_MAX_LENGTH, WHOS_ON_ROLES, whosOnCopy } from "@/lib/features/flowsheet/whos-on-copy";
import type { SpotlightRole } from "@wxyc/shared";

type EntryType = "track" | "talkset" | "breakpoint" | SpotlightRole;
type ReleaseType = "rotationRelease" | "libraryRelease" | "otherRelease";
type RotationType = "heavy" | "medium" | "light" | "singles";

export default function EntryForm({
  onSuccess,
  isLive = true,
  showId,
  finishing = false,
}: {
  onSuccess?: () => void;
  isLive?: boolean;
  /** The DJ's own show, sent with every add so that one made after the next DJ
   *  takes over still lands on it. Omitted while that show is not known. */
  showId?: number;
  /** That show has ended, so the server refuses it a breakpoint. */
  finishing?: boolean;
}) {
  const dispatch = useAppDispatch();
  const [addToFlowsheet, { isLoading }] = useAddToFlowsheetMutation();
  // A refused add keeps the form as it is, so its sentence is worded here.
  const [addRefusal, setAddRefusal] = useState<string | null>(null);
  const whosOn = useWhosOn(showId);
  const [whosOnName, setWhosOnName] = useState("");

  const [selectedEntryType, setEntryType] = useState<EntryType>("track");
  const isRoleEntry = WHOS_ON_ROLES.some((r) => r.role === selectedEntryType);
  // A role entry stays selected only while the open show still offers the
  // roles. If it stops (the current show refetches onto a program without a
  // usual role, or onto no show), the select has no option for the value, so
  // the form falls back to Track rather than keep a name field and Add the
  // select no longer shows. Breakpoint falls back the same way once the show
  // has ended.
  const isWithdrawn =
    (isRoleEntry && !whosOn.available) ||
    (selectedEntryType === "breakpoint" && finishing);
  const entryType: EntryType = isWithdrawn ? "track" : selectedEntryType;
  // Defaults to WXYC Library: DJs pull from the library far more often than
  // rotation, so rotation-first cost an extra switch on most entries.
  const [releaseType, setReleaseType] = useState<ReleaseType>("libraryRelease");
  const [rotationType, setRotationType] = useState<RotationType | "">("");
  // Holds the picked release's `rotation_id` (rotation row PK), NOT its album
  // id. `release.id` can be a synthesized negative for library-unlinked
  // rotation rows (see `synthesizeAlbumId` in catalog/conversions.ts); keying
  // on `rotation_id` keeps the picker working regardless of library-link
  // state (dj-site#698). 0 means nothing selected.
  const [selectedRotationId, setSelectedRotationId] = useState<number>(0);
  const [artistName, setArtistName] = useState("");
  const [songTitle, setSongTitle] = useState("");
  const [releaseTitle, setReleaseTitle] = useState("");
  const [labelName, setLabelName] = useState("");
  const [requestFlag, setRequestFlag] = useState(false);
  const [segue, setSegue] = useState(false);
  // Written only by the breakpoint guard below, never derived during render --
  // a render-time value goes stale past an hour boundary for the same reason a
  // `disabled` Add button would. Every path off Breakpoint clears it, and the
  // guard clears it the moment a submission passes, so it is non-null only
  // while Breakpoint is selected and always names the hour the guard last read.
  // Residue: nothing re-renders the form on an hour boundary, so an untouched
  // message keeps naming its hour after the clock rolls past :30, until the
  // DJ's next action re-derives it.
  const [lastBreakpointRejection, setBreakpointRejection] = useState<
    string | null
  >(null);
  const breakpointRejection =
    entryType === "breakpoint" ? lastBreakpointRejection : null;

  const { data: rotationData } = useGetRotationQuery();
  const breakpointHours = useCurrentBreakpointHours({ skip: finishing });

  // Sorted A→Z by artist (ties broken by album title) so the native <select>
  // type-ahead lands the DJ in the right neighborhood. WXYC/dj-site#745.
  const releasesByBin: Record<RotationType, ReturnType<typeof sortRotationReleases>> = {
    heavy: sortRotationReleases(
      rotationData?.filter((r) => r.rotation_bin === Rotation.H) || []
    ),
    medium: sortRotationReleases(
      rotationData?.filter((r) => r.rotation_bin === Rotation.M) || []
    ),
    light: sortRotationReleases(
      rotationData?.filter((r) => r.rotation_bin === Rotation.L) || []
    ),
    singles: sortRotationReleases(
      rotationData?.filter((r) => r.rotation_bin === Rotation.S) || []
    ),
  };

  const selectedRotationRelease = rotationData?.find(
    (r) => r.rotation_id === selectedRotationId
  );
  // Rotation mode hides the Artist field and submits the release-level artist.
  // When that release can't supply one — its credit is refused, or it carries
  // no credit at all — the field has to come back or the refusal has nothing
  // that can satisfy it. Keyed on `releaseCannotSupplyArtist` rather than on
  // `isCompilationRelease`: a compilation filed under a credited album artist
  // is submittable as-is and must keep its library linkage.
  const rotationCannotSupplyArtist =
    releaseType === "rotationRelease" &&
    releaseCannotSupplyArtist(selectedRotationRelease ?? null);
  // Narrower than the above: true only when the release's own credit is the
  // compilation designation submission refuses, not merely blank. Stays
  // narrow because it drives copy that names the compilation specifically —
  // a blank credit isn't a compilation, so that copy would name a fix the DJ
  // didn't need.
  const rotationCreditIsRefused =
    releaseType === "rotationRelease" &&
    releaseCreditIsRefused(selectedRotationRelease ?? null);
  const showArtistField =
    releaseType !== "rotationRelease" || rotationCannotSupplyArtist;
  const artistRefused = showArtistField && isVariousArtistsEntry(artistName);

  const handleRotationSelect = (rotationId: number) => {
    setSelectedRotationId(rotationId);
    const release = rotationData?.find((r) => r.rotation_id === rotationId);
    if (release) {
      setArtistName(seedableArtistName(release));
      setReleaseTitle(release.title);
      setLabelName(release.label);
    }
  };

  const resetTrackFields = () => {
    setArtistName("");
    setSongTitle("");
    setReleaseTitle("");
    setLabelName("");
    setRequestFlag(false);
    setSegue(false);
    setSelectedRotationId(0);
    setRotationType("");
    // Back to WXYC Library, matching the field's own initial default: station
    // programming rules call for not playing two rotation tracks back to
    // back, so leaving From on Rotation after a rotation submit sets the DJ
    // up to violate that rule by doing nothing at all.
    setReleaseType("libraryRelease");
  };

  // The Add button is disabled (in track mode) until enough fields are present
  // to make a meaningful submission: a song title plus either an artist name
  // (Library/Other) or a selected rotation release (Rotation). Talkset and
  // Breakpoint modes have no track to gate on, so they're always enabled.
  const canSubmitTrack =
    songTitle.trim().length > 0 &&
    !artistRefused &&
    (releaseType === "rotationRelease"
      ? selectedRotationId > 0 &&
        (!rotationCannotSupplyArtist || artistName.trim().length > 0)
      : artistName.trim().length > 0);
  const whosOnRole = WHOS_ON_ROLES.find((r) => r.role === entryType)?.role;
  // The usual role's entry leads the role entries (Guest on a freeform set);
  // the rest keep the menu's order.
  const orderedRoles = [
    ...WHOS_ON_ROLES.filter((r) => r.role === whosOn.defaultRole),
    ...WHOS_ON_ROLES.filter((r) => r.role !== whosOn.defaultRole),
  ];
  const addDescribedBy = breakpointRejection
    ? "breakpointGuardError"
    : addRefusal
      ? "addRefusal"
      : whosOn.refusal
        ? "whosOnRefusal"
        : undefined;
  const canSubmit =
    entryType === "track"
      ? canSubmitTrack
      : whosOnRole
        ? whosOnName.trim().length > 0
        : true;

  const handleSubmit = async (e?: FormEvent<HTMLFormElement>) => {
    e?.preventDefault();
    if (!canSubmit) return;

    if (whosOnRole) {
      if (await whosOn.add(whosOnRole, whosOnName)) {
        setWhosOnName("");
        setEntryType("track");
        onSuccess?.();
      }
      return;
    }

    let submissionData: Parameters<typeof addToFlowsheet>[0];

    if (entryType === "talkset") {
      submissionData = {
        message: "Talkset",
        entry_type: FlowsheetEntryType.talkset,
      };
    } else if (entryType === "breakpoint") {
      // Enforced here rather than by disabling Add: `breakpointHours` is a
      // render-time read with no hour-boundary re-render, so a disabled control
      // could outlive its station hour and lock out the next, legitimate one.
      //
      // One clock read for the whole branch. The check, the rejection copy, and
      // the message written on success all resolve from `now`, so they cannot
      // disagree about which station hour this submission is for -- independent
      // `new Date()` calls can straddle the :30 rounding boundary and name an
      // hour the check never looked at.
      const now = new Date();
      if (isStationHourBreakpointPresent(breakpointHours, now)) {
        setBreakpointRejection(
          breakpointGuardRejectionMessage(formatStationHourLabel(now))
        );
        return;
      }
      // The guard just passed for this hour, so a message still on screen is
      // from an earlier attempt. Left up it would impersonate this submission's
      // outcome whenever the write itself fails and the form stays on
      // Breakpoint.
      setBreakpointRejection(null);
      submissionData = {
        message: stationBreakpointMessage(now),
        entry_type: FlowsheetEntryType.breakpoint,
      };
    } else if (releaseType === "rotationRelease" && selectedRotationId > 0) {
      const release = rotationData?.find(
        (r) => r.rotation_id === selectedRotationId
      );
      if (!release) return;
      // Library-unlinked rotation rows have a synthesized negative
      // `release.id` (see `synthesizeAlbumId` in catalog/conversions.ts).
      // BS's POST /flowsheet rotation variant
      // (`FlowsheetCreateSongFromCatalog`) requires a real positive
      // `album_id`, so we fall back to the freeform variant for unlinked
      // rows. This trades the rotation linkage (sibling: dj-site#691) for
      // a non-error submit; recovering the linkage requires BS to accept
      // `rotation_id` without `album_id` (Option C, BS-side schema work).
      // Aligned with sibling dj-site#608's fix shape.
      if (rotationCannotSupplyArtist) {
        // The catalog-linked variant carries no `artist_name` — BS resolves it
        // from `album_id`, which on a compilation resolves straight back to the
        // credit the DJ just replaced, or on a no-credit release resolves to
        // nothing at all. Only the freeform variant preserves the performer
        // they typed. `rotation_id` rides that variant, so the rotation badge
        // survives the trade.
        submissionData = {
          artist_name: artistName,
          album_title: release.title,
          track_title: songTitle,
          rotation_id: release.rotation_id,
          request_flag: requestFlag,
          segue,
          record_label: labelName || release.label,
        };
      } else if (typeof release.id === "number" && release.id > 0) {
        submissionData = {
          album_id: release.id,
          track_title: songTitle,
          rotation_id: release.rotation_id,
          request_flag: requestFlag,
          segue,
          record_label: labelName || release.label,
          rotation_bin: release.rotation_bin,
        };
      } else {
        submissionData = {
          artist_name: release.artist?.name ?? "",
          album_title: release.title,
          track_title: songTitle,
          request_flag: requestFlag,
          segue,
          record_label: labelName || release.label,
        };
      }
    } else {
      // libraryRelease + otherRelease both fall through to the free-text
      // submission path. Plumbing a real `library_album_id` for the Library
      // case is tracked separately (the catalog-search picker lives in the
      // Modern theme); the Classic port preserves prior behavior here.
      submissionData = {
        artist_name: artistName,
        album_title: releaseTitle,
        track_title: songTitle,
        request_flag: requestFlag,
        segue,
        record_label: labelName,
      };
    }

    try {
      await addToFlowsheet({
        ...submissionData,
        ...(showId !== undefined && { show_id: showId }),
      }).unwrap();
      setAddRefusal(null);
      resetTrackFields();
      setEntryType("track");
      dispatch(flowsheetSlice.actions.resetSearch());
      onSuccess?.();
    } catch (error) {
      setAddRefusal(refusalSentenceOf(error));
      console.error("Failed to add entry:", error);
    }
  };

  const selectedBinReleases =
    rotationType !== "" ? releasesByBin[rotationType] : [];

  return (
    <form name="flowsheetEntry" method="POST" onSubmit={handleSubmit}>
      <fieldset disabled={!isLive} style={{ border: 0, margin: 0, padding: 0 }}>
        <div style={{ textAlign: "center", marginBottom: "8px" }}>
          <label className="label" htmlFor="addEntryType">Add a </label>
          <select
            id="addEntryType"
            name="addEntryType"
            value={entryType}
            onChange={(e) => {
              setEntryType(e.target.value as EntryType);
              // Load-bearing, not tidying: the message renders on its own
              // presence, so leaving it set would keep a breakpoint refusal on
              // screen under Track or Talkset, still naming an hour that may
              // no longer be the one in conflict.
              setBreakpointRejection(null);
              setAddRefusal(null);
              whosOn.clearRefusal();
            }}
            disabled={!isLive}
          >
            <option value="track">Track</option>
            <option value="talkset">Talkset</option>
            {whosOn.available &&
              orderedRoles.map((r) => (
                <option key={r.role} value={r.role}>
                  {r.menu}
                </option>
              ))}
            {/* Renders the exact string the submit path writes, rather than
                re-joining an hour label with the suffix, so the option cannot
                name an hour it will not log. */}
            {!finishing && (
              <option value="breakpoint">{stationBreakpointMessage()}</option>
            )}
          </select>
          {entryType !== "track" && (
            <>
              {" "}
              <input
                type="submit"
                value="Add"
                disabled={!isLive || isLoading || whosOn.isLoading || !canSubmit}
                aria-describedby={addDescribedBy}
              />
            </>
          )}
          {/* Submit-level rather than field-level, so it takes the centered
              `validation-message` slot the other Classic forms refuse a
              submission in -- not the Various Artists guard's
              `artist-error-message`, which the stylesheet scopes to sit
              directly under a 300px text input. */}
          {breakpointRejection && (
            <div
              id="breakpointGuardError"
              role="alert"
              className="validation-message visible"
            >
              {breakpointRejection}
            </div>
          )}
          {addRefusal && (
            <div
              id="addRefusal"
              role="alert"
              className="validation-message visible"
            >
              {addRefusal}
            </div>
          )}
          {whosOn.refusal && (
            <div
              id="whosOnRefusal"
              role="alert"
              className="validation-message visible"
            >
              {whosOn.refusal}
            </div>
          )}
        </div>

        {whosOnRole && (
          <div style={{ textAlign: "center", margin: "8px 0" }}>
            <label className="label" htmlFor="whosOnName">
              {whosOnCopy.nameLabel(whosOnRole)}{" "}
            </label>
            <input
              type="text"
              autoCorrect="off"
              id="whosOnName"
              name="whosOnName"
              maxLength={WHOS_ON_NAME_MAX_LENGTH}
              value={whosOnName}
              onChange={(e) => setWhosOnName(e.target.value)}
              disabled={!isLive}
            />
            <div className="field-hint">{whosOnCopy.publicNotice(whosOnRole)}</div>
          </div>
        )}

        {entryType === "track" && (
          <>
            <div style={{ textAlign: "center", margin: "8px 0" }}>
              <label className="label" htmlFor="releaseType">From </label>
              <select
                id="releaseType"
                name="releaseType"
                value={releaseType}
                onChange={(e) => setReleaseType(e.target.value as ReleaseType)}
                disabled={!isLive}
              >
                <option value="rotationRelease">Rotation</option>
                <option value="libraryRelease">WXYC Library</option>
                <option value="otherRelease">Other</option>
              </select>
            </div>

            {releaseType === "rotationRelease" && (
              <>
                <div style={{ textAlign: "center", marginBottom: "6px" }}>
                  <label className="label" htmlFor="rotationType">Bin </label>
                  <select
                    id="rotationType"
                    name="rotationType"
                    value={rotationType}
                    onChange={(e) => {
                      setRotationType(e.target.value as RotationType | "");
                      setSelectedRotationId(0);
                    }}
                    disabled={!isLive}
                  >
                    <option value=""></option>
                    <option value="heavy">Heavy</option>
                    <option value="medium">Medium</option>
                    <option value="light">Light</option>
                    <option value="singles">Singles</option>
                  </select>
                </div>
                {rotationType !== "" && (
                  <div
                    id="releaseDropdownTD"
                    style={{ textAlign: "center", marginBottom: "8px" }}
                  >
                    <select
                      name={`${rotationType}Release`}
                      value={selectedRotationId}
                      onChange={(e) =>
                        handleRotationSelect(parseInt(e.target.value))
                      }
                      disabled={!isLive}
                    >
                      <option value="0"></option>
                      {selectedBinReleases.map((release) => (
                        <option
                          key={release.rotation_id}
                          value={release.rotation_id}
                        >
                          {release.artist?.name ?? ""} - {release.title}
                        </option>
                      ))}
                    </select>
                  </div>
                )}
              </>
            )}

            <table className="flowsheet-entry-form">
              <tbody>
                {showArtistField && (
                  <tr id="artistTextboxRow">
                    <td>
                      <label htmlFor="artistName">Artist</label>
                    </td>
                    <td>
                      <input
                        type="text"
                        autoCorrect="off"
                        id="artistName"
                        name="artistName"
                        value={artistName}
                        onChange={(e) => setArtistName(e.target.value)}
                        disabled={!isLive}
                        aria-invalid={artistRefused}
                        aria-describedby={
                          artistRefused ? "artistNameError" : undefined
                        }
                      />
                      {rotationCreditIsRefused && !artistRefused && (
                        <div className="field-hint">
                          Compilation — name the artist on this track
                        </div>
                      )}
                      {artistRefused && (
                        <div
                          id="artistNameError"
                          role="alert"
                          className="artist-error-message"
                        >
                          {VARIOUS_ARTISTS_REJECTION_MESSAGE}
                        </div>
                      )}
                    </td>
                  </tr>
                )}
                <tr id="songTextboxRow">
                  <td>
                    <label htmlFor="songTitle">Song</label>
                  </td>
                  <td>
                    <input
                      type="text"
                      autoCorrect="off"
                      id="songTitle"
                      name="songTitle"
                      value={songTitle}
                      onChange={(e) => setSongTitle(e.target.value)}
                      disabled={!isLive}
                    />
                  </td>
                </tr>
                <tr id="regularReleaseRow">
                  <td>
                    <label htmlFor="releaseTitle">Release</label>
                  </td>
                  <td>
                    <input
                      type="text"
                      autoCorrect="off"
                      id="releaseTitle"
                      name="releaseTitle"
                      value={releaseTitle}
                      onChange={(e) => setReleaseTitle(e.target.value)}
                      disabled={
                        !isLive ||
                        (releaseType === "rotationRelease" &&
                          selectedRotationId > 0)
                      }
                    />
                    <div className="optional-hint">optional</div>
                  </td>
                </tr>
                <tr id="labelRow">
                  <td>
                    <label htmlFor="labelName">Label</label>
                  </td>
                  <td>
                    <input
                      type="text"
                      autoCorrect="off"
                      id="labelName"
                      name="labelName"
                      value={labelName}
                      onChange={(e) => setLabelName(e.target.value)}
                      disabled={!isLive}
                    />
                    <div className="optional-hint">optional</div>
                  </td>
                </tr>
              </tbody>
            </table>
            <div id="requestSubmitRow" style={{ textAlign: "center", margin: "8px 0" }}>
              <div>
                <label>
                  <input
                    type="checkbox"
                    name="segueAnswer"
                    checked={segue}
                    onChange={(e) => setSegue(e.target.checked)}
                    disabled={!isLive}
                  />{" "}
                  Segue
                </label>
                &nbsp;&nbsp;
                <label>
                  <input
                    type="checkbox"
                    name="requestAnswer"
                    checked={requestFlag}
                    onChange={(e) => setRequestFlag(e.target.checked)}
                    disabled={!isLive}
                  />{" "}
                  Request
                </label>
              </div>
              <div style={{ marginTop: "6px" }}>
                <input
                  type="submit"
                  id="submitButton"
                  value="Add"
                  aria-describedby={addDescribedBy}
                  disabled={!isLive || isLoading || !canSubmit}
                />
              </div>
            </div>
          </>
        )}
      </fieldset>
    </form>
  );
}
