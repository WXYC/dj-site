"use client";

import Image from "next/image";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { isCatalogTrackSearchUiEnabled } from "@/lib/features/catalog/flags";
import { noteCatalogSearchEdit } from "@/lib/features/catalog/searchUsage";

export default function SearchForm() {
  const router = useRouter();
  // The query lives in the URL of whatever screen this is mounted on, which is
  // what `usePathname()` answers -- there is nothing for a caller to pass. An
  // earlier draft took the path as an optional prop defaulting to
  // `/dashboard/catalog`, which meant a third mount site that forgot it would
  // navigate the reader off their own screen on the first keystroke: exactly
  // the bug this form was being generalised to fix, reintroduced by omission.
  // `scheduleWeekHooks.ts` writes its query the same way.
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const searchQuery = searchParams.get("searchString") || "";
  const exclusive = searchParams.get("exclusive") === "true";
  const [tipsOpen, setTipsOpen] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    inputRef.current?.focus();
  }, []);

  // Tubafrenzy's card catalog is a live search: results update as the DJ
  // types (300ms debounce, matching LiveSearchEngine). The query lives in the
  // URL so results stay shareable and survive reloads.
  const pushQuery = (raw: string, opts?: { exclusive?: boolean }) => {
    const params = new URLSearchParams();
    const trimmed = raw.trim();
    if (trimmed) {
      params.set("searchString", trimmed);
    }
    const wantExclusive = opts?.exclusive ?? exclusive;
    if (wantExclusive) {
      params.set("exclusive", "true");
    }
    const qs = params.toString();
    router.replace(qs ? `${pathname}?${qs}` : pathname);
  };

  const handleInput = (value: string) => {
    noteCatalogSearchEdit();
    if (debounceRef.current) clearTimeout(debounceRef.current);
    debounceRef.current = setTimeout(() => pushQuery(value), 300);
  };

  useEffect(() => {
    return () => {
      if (debounceRef.current) clearTimeout(debounceRef.current);
    };
  }, []);

  return (
    <>
      <div style={{ textAlign: "center" }}>
        <table
          cellPadding={10}
          border={0}
          style={{ width: "75%", margin: "0 auto", borderSpacing: "1px" }}
        >
          <tbody>
            <tr>
              <td style={{ textAlign: "center", verticalAlign: "top" }}>
                <span className="title">Search the&nbsp;&nbsp;</span>
                {/* unoptimized: see next.config.mjs images.unoptimized comment */}
                <Image
                  src="/img/wxyc-logo-classic.gif"
                  alt="WXYC logo"
                  width={148}
                  height={35}
                  unoptimized
                  priority
                  style={{ border: 0 }}
                />
                <span className="title">&nbsp;&nbsp;Library</span>
              </td>
            </tr>
            <tr>
              <td style={{ textAlign: "center" }}>
                <span className="search-input-container">
                  <input
                    type="text"
                    autoCorrect="off"
                    id="searchInput"
                    name="searchString"
                    placeholder="Type to search 56,000+ releases..."
                    defaultValue={searchQuery}
                    ref={inputRef}
                    onChange={(e) => handleInput(e.target.value)}
                  />
                </span>
                <a
                  href="#"
                  id="searchInfoIcon"
                  title="Search tips"
                  onClick={(e) => {
                    e.preventDefault();
                    setTipsOpen(true);
                  }}
                >
                  ?
                </a>
              </td>
            </tr>
            <tr>
              <td style={{ textAlign: "center" }}>
                <button
                  type="button"
                  id="browseExclusiveBtn"
                  className="browse-exclusive-btn"
                  onClick={() => {
                    if (inputRef.current) inputRef.current.value = "";
                    pushQuery("", { exclusive: true });
                  }}
                >
                  Browse Exclusive Albums
                </button>
              </td>
            </tr>
            <tr>
              <td style={{ textAlign: "center", verticalAlign: "top" }}>
                <span id="messageArea" className="title">
                  &nbsp;
                </span>
              </td>
            </tr>
          </tbody>
        </table>
      </div>

      {tipsOpen && (
        <div
          className="modal-overlay wxyc-flex"
          onClick={(e) => {
            if (e.target === e.currentTarget) setTipsOpen(false);
          }}
        >
          <div className="modal-content smalltext">
            <button
              type="button"
              className="modal-close"
              aria-label="Close"
              onClick={() => setTipsOpen(false)}
            >
              &times;
            </button>
            <h3 className="modal-title">Search Tips</h3>
            <ul>
              <li>
                Results must match every word you type, unless you use{" "}
                <b>OR</b> or <b>NOT</b>. Records by an artist whose other name is
                close to what you typed can show up too.
              </li>
              <li>
                Words match the start of a word in an artist name or album
                title. <b>Example:</b> <em>stereola</em> finds Stereolab.
              </li>
              <li>
                Words of three letters or more also match inside a word, and in
                labels.
              </li>
              <li>
                For plain words, an artist or album named exactly what you typed
                comes first, then whole-word matches in artist names and album
                titles, then the rest.
              </li>
              <li>
                <b>artist:</b>, <b>album:</b> or <b>label:</b> (in lower case)
                searches only there, as in <em>artist:stereolab</em>. It applies
                to one word; use quotes for more:{" "}
                <em>artist:&quot;juana molina&quot;</em>.
              </li>
              <li>
                Quotes search for whole words together, in that order:{" "}
                <em>&quot;cat power&quot;</em>.
              </li>
              <li>
                <b>OR</b> finds either side, as in{" "}
                <em>stereolab OR &quot;cat power&quot;</em>. <b>NOT</b> leaves
                out the next word or quoted phrase, as in{" "}
                <em>stereolab NOT peng</em>. Both must be in capitals.
              </li>
              {/* The backend reads `track:` as a plain word while track search is off. */}
              {isCatalogTrackSearchUiEnabled() && (
                <li>
                  Plain words and quoted phrases also find song titles and
                  credits. <b>track:</b> searches only those, as in{" "}
                  <em>track:&quot;la paradoja&quot;</em>.
                </li>
              )}
              <li>
                <b>*</b> and a leading <b>-</b> have no special meaning.
              </li>
              <li>
                A search using <b>OR</b>, <b>NOT</b>, quotes or a field such as{" "}
                <b>artist:</b> can have at most 16 words or terms.
              </li>
              <li>
                If plain words find nothing, close spellings are tried, so small
                typos can still find results.
              </li>
              <li>
                Click <b>Browse Exclusive Albums</b> to discover releases not
                available on streaming services.
              </li>
            </ul>
          </div>
        </div>
      )}
    </>
  );
}
