# Git Attribution Audit

Audit date: 2026-11-17 · Branch audited: all local refs, all `origin/*` refs, all `refs/pull/*/head`.

## Question

Why did the GitHub "Contributors" panel show a `claude` account next to `Terence-0310`, and is any
authorship metadata wrong?

## Findings

### Authors and committers (all local refs, `git shortlog -sne --all`)

| Identity | Commits | Role |
|---|---|---|
| `Terence-0310 <…@gmail.com>` (personal email) | 122 | author + committer |
| `Terence-0310 <…@users.noreply.github.com>` | 53 | author + committer |
| `dependabot[bot]` | 9 | author (dependency PRs) |
| `GitHub <noreply@github.com>` | — | committer only (PR merges via the web UI) |

No commit has Claude, Anthropic or anyone else as **author** or **committer**. Every authored
change belongs to the repository owner (or Dependabot).

### Co-author trailers

31 commits carry a `Co-authored-by: Claude … <noreply@anthropic.com>` trailer
(30 × "Claude Opus 4.8", 1 × "Claude Opus 5.5"). They were added automatically by Claude Code,
which appends that trailer by default when it creates a commit. GitHub links the trailer email to
its `claude` account and counts co-authored commits on the default branch as contributions, which
is how `claude` appeared in the Contributors list.

**Where those 31 commits live today:** only on the local branch `backup/before-remove-claude`
(tip `abf235d`). Verified with `git branch -a --contains <sha>` for each one:

- no `origin/*` branch contains any of them;
- none of the 20 pull-request refs on GitHub (`refs/pull/1..20/head`, fetched and scanned
  2026-11-17) contains any of them.

So the history on GitHub was already rewritten before this audit (that branch is the pre-rewrite
backup). Classification: **Case A** (automatic trailer, not an intended co-author), already
corrected on the remote.

### GitHub API (2026-11-17)

`GET /repos/Terence-0310/TERENCE/contributors`:

```
Terence-0310     139  User
dependabot[bot]    1  Bot
```

`claude` is **not** returned.

### Follow-up (2026-11-17, later the same day): the sidebar still shows `claude`

The repository page's sidebar still listed **Contributors 2: Terence-0310, claude**, even after
several new pushes to `main` (PRs #21–#25). The statement above, that the cache "refreshes on its
own after new pushes", was **wrong**. The re-investigation found:

| Check | Result |
|---|---|
| `GET /contributors?anon=1` | `Terence-0310` (159), `dependabot[bot]` (1) — no `claude` |
| `GET /stats/contributors` (recomputed on request: HTTP 202 → 200) | `Terence-0310`, `dependabot[bot]` — no `claude` |
| All 56 remote refs (`git ls-remote`): 25 branches, 25 `refs/pull/*/head`, 7 `refs/pull/*/merge`; no tags | 0 commits with a Claude/Anthropic trailer |
| Author/committer emails on every remote ref | only the owner's two addresses, Dependabot, `noreply@github.com` (web merges) |
| **The 31 pre-rewrite commits, fetched by SHA** (`GET /commits/<sha>`) | **31/31 still stored by GitHub** (HTTP 200) |
| PRs associated with those commits (`/commits/<sha>/pulls`) | none |

**Root cause:** the old commits are *unreachable*: no branch, tag or PR points at them. GitHub
has not garbage-collected them yet, and the repository page's contributor list still counts
their `Co-authored-by: Claude` trailers. Nothing in the repository can be changed to remove
them, and there is no API for an owner to run GC. Following GitHub's documented procedure for
data removed by a history rewrite, **GitHub Support** must run garbage collection and clear the
cached views. The 31 SHAs are listed in `TERENCE-backups/claude-trailer-commits.txt` (outside
the repository) for that request.

### Resolution (2026-11-18): repository moved to a fresh repository with the same history

The owner chose not to wait for Support. The repository was moved:

1. The old repository was **renamed** to `Terence-0310/TERENCE-archive` and **archived**
   (read-only, private, not deleted; reversible via Settings → Unarchive).
2. A new private `Terence-0310/TERENCE` was created and the 16 non-Dependabot branches were
   pushed to it. **Every branch has the same commit SHAs as before**, so content, authors and
   dates are unchanged; only the unreachable pre-rewrite objects were left behind.
3. Verification on the new repository: **0 of the 31** old commits exist (`GET /commits/<sha>`
   no longer returns them; the archive, as a control, still does). `/contributors` and
   `/stats/contributors` list only `Terence-0310` and `dependabot[bot]`.

What was lost with the move: the history of PRs #1–#25 (descriptions, discussion, CI runs) and
the GitHub Actions run history. All of it is still readable in `TERENCE-archive`. The repository
had no forks, stars, issues, secrets, webhooks or deploy keys. Dependabot branches were not
copied; Dependabot recreates its PRs from `.github/dependabot.yml`.

Honesty note: the move removes stale metadata the owner had already decided to drop from the
history. It does not change who wrote what. Parts of this project were written with AI
assistance (see `IMPROVEMENT_REPORT.md`), and the owner should say so if asked.

### Hooks and configuration

- `core.hooksPath = .husky/_`; `.husky/pre-commit` runs gitleaks + lint-staged. No hook, commit
  template or `prepare-commit-msg` script adds trailers.
- Git identity: `user.name=Terence-0310`, `user.email=<noreply GitHub address>` (global config).

## What was changed

| Change | Where | Effect |
|---|---|---|
| `attribution: { commit: "", pr: "", sessionUrl: false }` and `includeCoAuthoredBy: false` | `~/.claude/settings.json` (user settings, not in the repo) | Claude Code stops adding `Co-authored-by` trailers and PR footers to future commits/PRs on this machine |

Commits created during this audit (`c3c5261`…) have no trailers. Verify with:

```bash
git log origin/main..HEAD --format='%h %an [%(trailers:key=Co-authored-by,valueonly)]'
```

## What was NOT changed (and why)

- **No history rewrite, no force-push.** The remote history is already clean; rewriting again would
  only invalidate SHAs for nothing.
- **`backup/before-remove-claude` (tip `abf235d`) was deleted on the owner's request**
  (2026-11-17). It was local only and never pushed, so GitHub is unaffected. Its commits remain
  recoverable from the bundle below.
- A full bundle of every ref was saved before any change:
  `D:\Hutech\DACN\TERENCE-backups\terence-all-2026-11-17.bundle` (`git bundle verify` → okay).

## Honest attribution note

Removing the trailer fixes a metadata default; it does not change who did the work. Parts of this
project were written with AI assistance (Claude Code). The portfolio documents describe that
truthfully (see `IMPROVEMENT_REPORT.md`): the owner directed the work, reviewed and integrated the
changes, and must be able to explain every part of the system in an interview.

## Commit convention

Conventional Commits, matching the existing history: `feat`, `fix`, `refactor`, `perf`, `test`,
`docs`, `security`, `chore`, `ci`, `style`, each with an optional scope — e.g.
`fix(tcoin): credit top-ups in the order's own transaction`.
