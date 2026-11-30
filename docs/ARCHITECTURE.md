# Architecture

## Principles

1. **Domain-agnostic core.** `src/model` and `src/solver` know about sources, converters, wires and loads, never about "accumulators" or "FSAE". Vehicle-specific content lives in `src/data/*` (seed projects) and `src/canvas/CarUnderlay.tsx` (the outline drawing). A boat or robot is a new seed file plus, optionally, a new underlay.
2. **One source of truth.** The whole system is a single JSON-serialisable `Project` (see `src/model/types.ts`). Everything you see is derived from it. The project is the save-file format.
3. **Solve on every edit.** The solver is pure and fast (~1 ms for 40 nodes). Results are memoised per `(project object, mode)` in `solveCached` (`src/store/useProject.ts`), so every component that calls it during one render shares the same result.
4. **Logic in TypeScript, shell is thin.** The Tauri side (`src-tauri`) only provides native file dialogs and filesystem access. The app runs unchanged in a browser and as an installable PWA.

## Data flow

```
user edit ──► store.mutate(fn)  ──► new Project (structuredClone + fn)
                  │                       │
                  ├─ undo stack (past/future snapshots, 150 deep)
                  ├─ autosave to localStorage (debounced 400 ms)
                  ▼
           solveCached(project, mode) ──► SolveResult { nodes, wires, sources, issues, totals }
                  │
     ┌────────────┼────────────┬───────────────┬──────────────┐
  canvas nodes  wire edges  inspector     reports/sankey   status bar
```

- `mutate(fn, { record: false })` is used for continuous gestures: dragging (after a single `checkpoint()` at drag start), mode switching and SoC changes. This gives one undo step per gesture.
- React Flow nodes are kept in local state so React Flow can own `measured` and `dragging`. They are rebuilt from the project whenever `project.components` changes. Edges are derived directly with `useMemo`.

## Views and coordinates

| View | Node position source | Notes |
| --- | --- | --- |
| Schematic | `component.schematic` (px) | Auto-layout in `model/layout.ts`: a left-to-right tree, with large fan-outs split into two staggered columns. Wires use harness-style bus routing (`canvas/WireEdge.tsx`). |
| Car top | `component.physical` (x, y), mm → px via `MM_TO_PX` (0.5) | Screen y = −y_mm (driver's left is up). |
| Car side | `component.physical` (x, z) | Screen y = −z_mm. |

Physical frame for the FSAE seed: origin is the rear axle centreline on the ground; x points forward, y to the driver's left, z up. Auto wire length = `(|Δx|+|Δy|+|Δz|) × routingFactor + slackMm`.

## Folder guide

| Path | Responsibility |
| --- | --- |
| `model/types.ts` | The data model. Change it first, then add a migration to `io/validate.ts` so old files still load. |
| `model/wire.ts` | Gauges (AWG + metric), copper resistance with temperature, the thermal ampacity model, return-path defaults. |
| `model/battery.ts` | Pack OCV(SoC), internal resistance, energy. |
| `model/library.ts` | Palette templates and default parameters. |
| `model/domains.ts` | Voltage-domain classes and colours. |
| `solver/solve.ts` | Power-flow solve and every design check. See [SOLVER.md](SOLVER.md). |
| `solver/energy.ts` | Duty-profile integration (Wh per source, margins, heat). |
| `store/useProject.ts` | Zustand store: project, history, selection, UI prefs, toasts. |
| `canvas/*` | React Flow canvas, nodes (`PowerNode` card with zoom level-of-detail, `PinNode` car marker), animated `WireEdge`, `CarUnderlay`. |
| `panels/*` | App chrome: top bar (views, file menu, SoC), mode strip, palette, inspector, status bar. |
| `views/*` | Non-canvas views: Sankey, modes and energy matrix, reports, harness import. |
| `io/validate.ts` | Validation and migration for every project that's loaded (opened files and the local autosave). It drops or repairs bad records and reports each repair. |
| `io/*` | Open/save (Tauri → File System Access API → download fallback), CSV/PNG export, harness JSON heuristics. |

## Physical-view underlay

`project.underlay = { kind, options }` picks the outline behind the top and side views. `'fsae-car'` draws the LHRE car (`options.aero` toggles the wings), and any other kind draws a plain millimetre grid. To support a boat or robot, add a drawing for a new kind in `canvas/CarUnderlay.tsx`. The model itself stays vehicle-free.

## Adding things

- **A new component kind:** extend `ComponentKind` and the `Component` union, add a solver branch in both passes and in the checks, a palette entry, an inspector parameter block, `iconFor` and `subtitle`.
- **A new check:** add it to the checks section of `solve.ts`. Give it a stable `code`, a `targetType` and `targetId` so clicking the issue selects the culprit, and add a test.
- **A new vehicle or system:** add `src/data/<name>.ts` exporting `create<Name>Project()`, add it to the File menu, and optionally add an underlay drawing.
