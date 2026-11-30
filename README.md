# Power Visualizer

[![CI](https://github.com/Rolandw31/power-visualizer/actions/workflows/ci.yml/badge.svg)](https://github.com/Rolandw31/power-visualizer/actions/workflows/ci.yml)

An interactive power-flow calculator and harness visualizer for large electrical systems. You can model an EV, an autonomous boat or a humanoid robot as sources, converters, distribution, protection and loads joined by real wires, then see live voltage, current, power, losses and design-rule violations as you edit.

The first model is the **LHRE EV (2026–27)**: a 132s3p Molicel RS50 accumulator driving one inverter and a rear motor, plus a 7s3p Molicel P45B 24 V GLV pack feeding the PDU.

## What it does

| View | What you get |
| --- | --- |
| **Schematic** | A drag-and-drop power tree. Drag from a component's output ● to another's input ● to add a wire. Wires animate in the direction current flows, get thicker with more amps, and are colour-coded by voltage domain (HV, 3-phase AC, 24 V GLV, 5 V…). Click a chip on a card to toggle a contactor or cycle a load between off, nominal and peak. |
| **Car top / side** | The same system drawn over the FSAE car outline (aero package can be toggled). Drag markers to where the parts physically sit, and wire lengths are recalculated from the routed distance. |
| **Flow** | A Sankey diagram from each source through the tree to the loads, with cell heating, wire, contact, conversion and motor losses split out. |
| **Modes & energy** | Operating modes (GLV only, precharge, ready to drive, endurance, acceleration, regen) as a matrix of every load and switch. A duty profile is simulated with the packs draining as it runs, giving energy used, a voltage and charge trace, and the time each problem first appears. |
| **Reports** | Power budget per mode, wire table (worst case across modes), fuse and PDU-channel sizing, BOM with wire lengths per gauge, and every check in every mode. Exports to CSV or prints to PDF. |
| **Harness** | Import harness / signal-list JSON. Fields are auto-mapped and can be remapped. Signals are matched to components and can be turned into wires in one click. |

Checks run on every edit: wire ampacity (with insulation and bundle derating), voltage-drop percentage, fuse and channel trip and margin, fuses rated above the wire they protect, cell continuous and pulse current, pack sag below cutoff, converter UVLO and overload, load under- and over-voltage, and the FSAE 80 kW accumulator limit. Modes marked as *short peak* use pulse ratings and turn ampacity overruns into warnings instead of errors.

## Quick start

```bash
npm install
npm run dev          # browser: http://localhost:5173
npm test             # solver unit tests
```

**Install as a desktop app (works today):** `npm run build && npm run preview`, open http://localhost:4173 in Edge or Chrome, then use ⋯ → *Apps* → *Install Power Visualizer*. You get a standalone window that works offline and opens and saves project files in place.

Native desktop app (Tauri 2, about 10 MB instead of Electron's 100 MB+):

```bash
npm run desktop:dev    # needs the Tauri CLI (see note below)
npm run desktop:exe    # plain cargo build → src-tauri/target/release/power-visualizer.exe
npm run desktop:build  # installer (.msi / NSIS) via the Tauri CLI
```

Outputs: `src-tauri/target/release/power-visualizer.exe` (portable, ~8 MB) and installers under `src-tauri/target/release/bundle/{msi,nsis}/`.

> **Windows note.** Windows *Smart App Control* blocks every unsigned executable: the Tauri CLI, the build scripts `cargo` compiles, and the app itself. Builds fail with "An Application Control policy has blocked this file (os error 4551)". It must be off on the build machine. Teammates running the unsigned installer while it's on will be blocked too, so distribute through the web app or code-sign the installer.

Requirements: Node 20+, and for the desktop build a Rust stable toolchain plus the MSVC C++ build tools (`winget install Rustlang.Rustup Microsoft.VisualStudio.2022.BuildTools`).

## Checks

```bash
npm run check   # type-check, lint and unit tests
npm run e2e     # UI smoke tests in a real browser (uses the running dev server, or starts one)
```

The smoke tests drive Microsoft Edge locally, so nothing extra is downloaded. CI runs both on every push, with Playwright's Chromium.

## Keyboard

| Key | Action |
| --- | --- |
| `1`–`7` | Switch view |
| `Alt`+`1`–`9` | Switch operating mode |
| `Del` / `Backspace` | Delete selection |
| `Ctrl`+click · `Shift`+drag | Add to the selection · box-select (also picks up the wires of the selected parts) |
| `Ctrl`+`A` | Select everything on the canvas |
| Right-click a wire | Insert a fuse or splice, route it through a connector, delete |
| Right-click a part | Duplicate, select its whole branch, delete |
| `Ctrl`+`Z` / `Ctrl`+`Y` | Undo / redo |
| `Ctrl`+`D` | Duplicate component |
| `Ctrl`+`S` / `Ctrl`+`Shift`+`S` / `Ctrl`+`O` | Save / save as / open |
| `Esc` | Clear selection |

## Project layout

```
src/
  model/      domain-agnostic data model, wire & battery physics, component library, layout
  solver/     power-flow solver (+ tests) and duty-profile energy integration
  data/       seeded systems (LHRE EV template, blank)
  store/      app state (Zustand) with undo/redo, autosave, memoised solve
  canvas/     React Flow canvas, custom nodes, animated wire edges, car underlay
  panels/     top bar, library, inspector, status bar
  views/      Sankey, modes & energy, reports, harness import
  io/         file open/save (Tauri + browser fallback), CSV/PNG export, harness JSON parser
src-tauri/    desktop shell (dialogs + filesystem only, all logic stays in TS)
docs/         architecture, solver maths, data model, vehicle data, roadmap
```

See [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) to get oriented, [docs/SOLVER.md](docs/SOLVER.md) for the maths, and [docs/LHRE_CAR.md](docs/LHRE_CAR.md) for the placeholder values that still need verifying against datasheets.
