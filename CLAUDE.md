# Power Visualizer: notes for AI assistants

Interactive power-flow calculator and harness visualizer (React 19 + TypeScript + Vite 8 + React Flow v13 + Zustand + Tailwind v4; Tauri 2 shell). The first target is the LHRE FSAE EV, but the core must stay domain-agnostic (EVs, boats, robots).

## Commands

- `npm run dev`: web app at http://localhost:5173
- `npm test`: Vitest solver tests (keep them green; add a test for every new check)
- `npm run typecheck`: `tsc` on the app (TypeScript 7)
- `npm run build`: production build (also feeds Tauri and the PWA)
- `npm run check`: type-check + lint + unit tests in one go
- `npm run e2e`: Playwright UI smoke tests (`e2e/*.e2e.ts`) in the installed Edge; reuses the dev server on 5173. Add one for every new interaction that unit tests can't reach

Node lives at `C:\Program Files\nodejs`, and Rust at `%USERPROFILE%\.cargo\bin`. These may not be on PATH in a fresh shell.

## Rules of the road

- Read `docs/ARCHITECTURE.md` before structural changes and `docs/SOLVER.md` before touching `src/solver`.
- `src/model` and `src/solver` must not mention FSAE or LHRE. Vehicle content goes in `src/data` and `canvas/CarUnderlay.tsx`.
- The `Project` JSON is the file format. When you change `model/types.ts`, add a migration to `io/validate.ts` (it validates every opened file and the autosave) and a test in `io/validate.test.ts`.
- Vehicle drawings are selected by `project.underlay.kind`; never add vehicle fields to `ProjectSettings`.
- Store edits go through `useProject().mutate(fn)` (Immer; one undo step). Continuous gestures call `checkpoint()` once, then `mutate(fn, { record: false })`. Never mutate `project` outside `mutate`, since Immer freezes it.
- The viewed mode and battery state are **view state** (`useProject().modeId`, `socOverride`), not part of `Project`. `solve(project, modeId, opts)` takes them explicitly.
- Inline connectors (`project.connectors`, `wire.via`) are **not** graph nodes: many separate circuits pass through one. A `distribution` component with style `connector` is a junction (one net).
- Selection can be a component, wire, connector or `multi`. Read it with `selectionSets()`, build it with `selectionOf()`, and turn an issue into one with `issueSelection()`. Use `focus(sel)` when the canvas should pan to it.
- Per-item UI (canvas nodes, edges) subscribes with `useComponent` / `useNodeResult` / `useWire` / `useWireResult` / `useSeverity`, never the whole `project`.
- React Flow is **v13**: `onNodesChange` receives a changeset (`changes.applyTo(nodes)`), and `ViewportPortal` renders above nodes unless given a negative z-index.
- Use the Tailwind theme tokens in `src/index.css` (`bg-panel`, `text-muted`, `border-line`, …) so light and dark themes both work.
- Smart App Control was turned **off** on this PC (2026-11-29) so `npm run desktop:build` / `desktop:exe` work. If you see "os error 4551", it has been re-enabled; don't try to bypass it.
- The parent folder `LHRE/` is an SVN working copy; this project uses its own git repo.
