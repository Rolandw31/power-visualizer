# Roadmap

## Done (v0.1)

- [x] Domain-agnostic model: sources, converters (switching/linear), inverter, motor, distribution, protection, loads (P/I/R)
- [x] Budget + wire-drop solver with 15 design checks and unit tests
- [x] Schematic canvas: drag and drop, connect, animated current flow, domain colours, zoom level-of-detail, auto-arrange
- [x] Car top and side views with the FSAE outline (aero toggle) and auto wire lengths from placement
- [x] Operating modes matrix, short-peak modes, duty-profile simulation with SoC drain-down
- [x] Thermal ampacity model (one model for AWG + metric), project-wide LV return path, file validation and migration, CI
- [x] Performance and state: Immer structural sharing, per-item selectors, mode and battery state as view state, per-view viewports, lazy-loaded views
- [x] Harness editing: right-click a wire to insert a fuse or splice or route it through an inline connector; connectors with pins, per-contact ratings and contact resistance; multi-select and multi-edit; pan to the selection; readable, decluttered car-view labels and right-angle wire runs
- [x] Sankey power flow with loss breakdown
- [x] Reports: power budget, wire table, fuses and channels, BOM, all checks; CSV export and print to PDF
- [x] Harness JSON import with heuristic field mapping, component matching and wire creation
- [x] Undo/redo, autosave, open/save files, PNG export, light/dark themes
- [x] Installable PWA (offline); Tauri 2 desktop app (exe + MSI/NSIS installers)

## Next

- [ ] **Harness JSONs:** import LHRE's two real files and tune the importer to their schema (connector and pin aware; create wires for power nets automatically)
- [ ] **Datasheet pass** on everything in [LHRE_CAR.md](LHRE_CAR.md)
- [ ] **Connectors, next steps:** track return-conductor pins, place connectors physically (and split auto lengths at them), import connector and pin data from the harness JSONs
- [ ] **Ground / return network** as its own graph (chassis bonds, star points, ground offset at each load)
- [ ] **Parallel feeds and meshes:** a modified nodal analysis solver (Newton–Raphson for constant-power loads), so redundant supplies, diode-OR and bus ties work
- [ ] **Transients:** precharge RC curve, inrush, fuse I²t versus time-current curves, and duty-cycle-weighted wire heating
- [ ] **Thermal:** wire temperature rise from I²R and bundle size; temperature-dependent cell IR
- [ ] **Telemetry overlay:** load a CSV log and replay measured currents on the diagram
- [ ] **Routing:** wire paths drawn along frame tubes in the car view; harness branches and bundles
- [ ] **More templates:** autonomous boat, humanoid robot, a generic 48 V system, with their own underlay outlines
- [ ] **Native desktop builds:** a CI job (GitHub Actions + tauri-action) producing signed installers
- [ ] **Collaboration:** shared projects or version history (git-friendly JSON is already the file format)
