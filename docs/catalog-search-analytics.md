# Catalog search analytics

One anonymous PostHog event, `catalog_search_settled`, records how the catalog search is used in both experiences. The DJ site shares its PostHog project with the DJ phone app, so the name must stay distinct from both surfaces' events.

## When it is sent

- Once a search's answer has arrived and nothing has been edited for 2 seconds (`CATALOG_SEARCH_SETTLE_MS`), or at once when the DJ acts on a result: opens a release or artist, or adds to the bin or the queue. A DJ who leaves the screen sooner without acting sends nothing.
- The same search, filters and sort are not sent twice in a row, including across leaving and reopening the catalog.
- `CATALOG_SEARCH_SAMPLE_RATE` in `lib/features/catalog/constants.ts` (default 1.0) sets the share that is sent.
- It is a no-op when PostHog is not initialised.

## Properties

| Property | Values |
| --- | --- |
| `experience` | `modern`, `classic` |
| `row_count` | rows with text; 0 for a search by filters or sort alone |
| `fields` | the distinct "in" menu values of those rows, sorted: `album`, `all`, `artist`, `label`, `track` |
| `has_quotes`, `has_or`, `has_not`, `has_typed_prefix` | booleans; `has_or` and `has_not` cover typed operators and the row menu |
| `genre_count`, `format_count` | integers |
| `tags` | the distinct tag filters, sorted: `H`, `L`, `M`, `S`, `exclusives` (not on streaming), `missing` |
| `sort`, `sort_is_default` | the sort value; whether it is `relevance` |
| `result_bucket` | `0`, `1`, `2-10`, `11-50`, `51+`, `error` |
| `matched_track` | whether any shown row matched on a song title |
| `repeat_in_session` | whether the same text and "in" values were settled earlier since the page loaded, with a different search sent just before |

`repeat_in_session` ignores the row operators, the filters and the sort, so adding a filter or re-sorting the search just sent is not a repeat, and returning to an earlier search after another one is, whatever the filters. A search by filters alone is never a repeat.

`has_typed_prefix` covers a prefix still in the text and one the search box has moved into the "in" menu. The second stops counting once the menu is changed or the box is emptied.

The classic catalog has one box, so `fields` is `["all"]`, `sort` is `relevance`, and its answer is at most 50 rows, so it never reports `51+`. Under a rotation filter, `result_bucket` counts the rows loaded so far.

## Privacy

The search text, record names, ids and anything derived from them are never sent. `repeat_in_session` comes from a set of hashes held in memory; nothing is stored and no hash is sent. A catalog page's address can hold the typed search, so `before_send` in `lib/posthog.ts` removes every address, path, title, referrer and campaign-parameter property from this event, in the current, previous-pageview, initial and session-entry forms; host, library, browser and device properties stay. That applies to this event only.

## Where it lives

`lib/features/catalog/searchUsage.ts` derives the properties and keeps the record of what was sent; `src/hooks/catalogSearchUsageHooks.ts` connects each experience to it.
