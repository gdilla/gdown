# Leaf risk rubric

How risky a change is, by **what it can break**, never by how many lines it has.
`/preflight` reads the machine copy of this file, `.claude/preflight-policy.json`.
This file is the source of truth: if the two disagree, this file is right and the
policy is stale.

Leaf is a local desktop editor. There is no server, no accounts and no deploy. The
two things a change can really damage are **the user's files** and **what the app
is allowed to do on the user's machine**. The tiers follow from that.

## 1. Tiers

A file's tier is the highest tier any rule gives it. It is never classified lower.

### HIGH — a human reads the diff hunk by hunk

A mistake here can corrupt or lose a user's document, or widen what the app can do.

| Path | Why |
| --- | --- |
| `src/stores/autoSave.ts` | The one owner of writes to disk (ADR-0001): serialisation, revisions, conflict checks. |
| `src/liveDocument.ts` | Hands the open document between the editors and tab state. A mistake loses edits or writes one tab into another. |
| `src/utils/markdownConverter.ts` | Decides the bytes written when a rich-editor document is saved. |
| `src/utils/frontmatter.ts` | Splits and joins front matter for every save. |
| `src/utils/imagePathResolver.ts` | Decides the image paths written into saved markdown. |
| `src/utils/documentLimits.ts` | Decides which files must never load in the rich editor. A mistake lets a CSV or plain-text file be rewritten as markdown on save. |
| `src-tauri/src/commands/fs.rs` | Atomic writes, symlink and permission safety, the open-size limit. |
| `src-tauri/src/commands/export.rs` | Runs Pandoc as a subprocess and writes, renames and removes files at chosen paths. |
| `src-tauri/capabilities/**` | Tauri permissions: what the webview may ask the system to do. |
| `src-tauri/tauri.conf.json` | App identity, security settings, asset scope. |
| `.github/**` | CI and repository settings decide what counts as passing. |
| `vitest.config.ts`, `eslint.config.js`, `.husky/**` | They define the gate: which tests run, the lint rules, the pre-commit hook. |
| `docs/agents/risk-rubric.md`, `.claude/preflight-policy.json` | Editing these changes the gate itself. |

### MEDIUM — read the changed hunks

Everything not listed as HIGH or LOW. This includes the editors (`Editor.vue`,
`SourceEditor.vue`), the other stores, the Tiptap extensions, the rest of the Rust
commands, and the dependency files (`package.json`, `pnpm-lock.yaml`,
`pnpm-workspace.yaml`, `src-tauri/Cargo.toml`, `src-tauri/Cargo.lock`).

An unknown path is MEDIUM: unknown is not safe.

Two things raise a file above its path's tier, because the risk is in what the
diff does and not in the file's name:

- **A new backend command or subprocess is HIGH.** Any added line under
  `src-tauri/src/` containing `#[tauri::command]` or `Command::new`. Tauri
  capability files do not change when a custom command is added, so this is
  where the app's reach really widens. Over the last 60 commits this fired on 4,
  each of which added or changed backend commands.
- **A deleted test or fixture is MEDIUM**, not LOW. A removed test is a guard
  that stopped existing.

### LOW — the verdict block is enough

| Path | Why |
| --- | --- |
| `src/__tests__/**` | Tests and fixtures, added or edited. The worst case is a bad test. |
| `**/*.md`, `docs/**` (except this rubric) | Prose. |
| `**/*.css` | Styling. `colorLiterals.test.ts` already guards theme tokens. |
| `.claude/**` (except the policy file) | Local agent setup, not shipped. |

## 2. Rules that hold whatever the tier

These come from `CLAUDE.md` ("Escalation Policy") and are not replaced by this file:

- A new dependency, a Tauri permission change, a new store or extension pattern, or
  anything touching the switch between the rich and the source editor needs the
  owner's say-so before it is built.
- A change to `src/utils/markdownConverter.ts` is checked against `main` on plain
  prose before review: open, make a trivial edit, save, and compare bytes. Text
  such as `x^2+y^2`, `H~2~O`, `a==b`, `[^1]`, `/home/~user` must come back unchanged.

## 3. What each verdict asks of the reader

- **LOW:** read the verdict block.
- **MEDIUM:** read the files it cites, changed hunks only.
- **HIGH:** do not accept on the verdict alone. Walk the diff, and for a change to
  how content reaches disk, try it in the app on a throwaway file.

## 4. Gates

`pnpm verify:pr` is the gate (typecheck, lint, Clippy, rustfmt, Vitest, Rust tests,
Vite build). In the policy it is recorded as two results, `build` and
`tests_scoped`, both taken from that one run. A gate that was not run is not a
passed gate.
