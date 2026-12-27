# Source-specific snapshot retention

The refresh job previously collected only the current response from each feed,
then replaced the generated snapshot whenever *any* valid article existed.
A timeout, valid empty feed or partially invalid response could erase a whole
source, while the status file incorrectly reported success.

On live refresh, previously published, non-demo records are retained per
enabled source. Fresh records take precedence for the same ID/canonical URL.
For a source with fresh records, the combined, newest-first window is bounded
to 100 records (matching the existing per-source RSS parser limit). A source
with zero valid published records retains the previous window. Explicitly
disabled sources are excluded; no speculative entries, modified publication
dates, or fabricated source results are added. The existing cross-source
deduplication and topic association still apply. Old records displaced by real
new records remain available in Git history. This is a rolling dashboard,
not a substitute for a separate permanent research archive.

A partially refreshed snapshot reports `partial-using-last-good` and per-source
health, fresh/retained counts and last valid fetch time. A completely failed
refresh does not rewrite the last-good generated snapshot; only the status
receipt changes. Snapshot `asOf` / status `lastUpdated` identify the data
snapshot, not a guarantee every source was freshly fetched. No provider request
is performed during offline recovery. The radar view indicates source
degradation; the editorial Daily Briefing archive is untouched.

## Historical recovery on 2026-12-27

Anchors verified by reading Git objects:
- current 24cbdb3dadd46477efd43f6b1deb85a201c9abd3: 405 records,
  timestamp 2026-12-27T12:32:53.654Z.
- previous f4bd671a0226205ab2918aeeeda3bc551a1dcb59: 504 records.
- historical 800-record snapshot f18e61950d70cb9ccf408cc0959326ac48fce28f.

Offline recovery, with the latest existing representation winning for an ID:
```sh
git show f18e61950d70cb9ccf408cc0959326ac48fce28f:src/data/news.generated.json > /tmp/frontier-history-800.json
git show f4bd671a0226205ab2918aeeeda3bc551a1dcb59:src/data/news.generated.json > /tmp/frontier-history-504.json
node scripts/restore-news-snapshot.cjs src/data/news.generated.json src/data/news-status.json /tmp/frontier-history-800.json /tmp/frontier-history-504.json
```
Run this only against the pinned affected snapshot (or review a new baseline
and recovery inputs first). The result is 800 unique records: 395 restored
(arXiv AI 100, LG 99, RO 95; DeepMind 98; TechCrunch 2; Wired 1).
The original publication timestamps and source URLs are preserved. The
latest snapshot timestamp remains unchanged because this was not a new fetch.
History recovery does not establish the current health of the actual RSS
endpoints or re-download any papers.

## Verification
- Six new feed regression cases include an actual refresh entrypoint with
  injected deterministic feed failures; no external API or network used.
- Existing product test that depended on the first live news record still
  being dated before October 11 failed at the pinned base. The test fixture
  now fixes the synthetic date explicitly (the original assertions remain).
- Static build and nine test suites pass. The independent branch does not
  trigger scheduled refresh or deployment; main-only workflows unchanged.
