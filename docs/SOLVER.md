# Solver: budget + wire drop

`src/solver/solve.ts` is a DC power-flow solver for radial (tree) networks, which is how vehicle harnesses are actually built: every component has exactly one feed.

## Topology

1. Keep the `power` wires whose two endpoints exist. `signal` wires are drawn but not solved.
2. Each node's first incoming wire is its **feed**. Any later feeds are ignored and flagged `parallel-feed`. Wires into a source are ignored and flagged `into-source` (charging is not modelled).
3. A breadth-first search from every source gives the solve order. Nodes it never reaches are flagged `unconnected`.
4. Nominal domain voltages are assigned without regard to mode: source → pack nominal voltage, converter → V_out, inverter → `m·V_dc/√2` (marked AC), and everything else inherits from its parent. These drive the colour coding.

## Iteration

Fixed-point iteration over two passes, until the largest relative change in any node current is below 1e-7 (usually 5–10 iterations, capped at 200).

**Downward pass (voltages)**, using the previous iteration's currents:

| Node | Rule |
| --- | --- |
| Source | `V_oc = S · OCV_cell(SoC)`, `V_term = V_oc − I·R_pack`, `R_pack = S·R_cell/P + R_extra` |
| Wire (DC) | `V_child = V_parent − I·R_loop`. `R_loop` counts both legs when `returnPath = 'wire'`. |
| Wire (AC) | no drop is propagated; the drop is reported as `√3·I·R` |
| Converter | output `V_out` if `V_in ≥ minVin`, otherwise UVLO (output dead) |
| Inverter | output `m·V_in/√2` (line-to-line RMS) if `V_in ≥ minVin` |
| Distribution | `V_out = V_in − I·R_contact` |
| Protection | closed in this mode → `V_in − I·R`; open → downstream dead |

**Upward pass (currents and power)**:

| Node | Rule |
| --- | --- |
| Load, constant P | `I = P/V` (draws more as voltage sags); drops out if `V < 0.5·minV` (UVLO) |
| Load, constant I | `I = I_set` |
| Load, resistance | `I = V/R` |
| Motor | `P_e = P_mech/η` (motoring) or `P_mech·η` (regen, negative); AC-fed: `I = P_e/(√3·V_LL·pf)`, where `pf` is the feeding inverter's power factor |
| Switching converter | `P_in = P_out/η + P_q`, `I = P_in/V_in` |
| Linear regulator | `I_in = I_out + P_q/V_in` |
| Inverter | `P_in = P_out/η + P_q` (motoring), `P_out·η + P_q` (regen) |
| Distribution | `I = ΣI_children + P_q/V`, plus contact `I²R` |
| Protection | `I = ΣI_children`, plus contact `I²R` |
| Wire | `I` = child current; loss `I²R_loop` (DC) or `3·I²R` (AC); sending-end power = child `P_in` + loss |

## Checks

| Code | Rule | Severity |
| --- | --- | --- |
| `ampacity` | wire `|I|` > derated ampacity (error), > 80% (warning) | short-peak modes downgrade the error to a warning |
| `drop` | DC drop % > `settings.maxDropPct` | warning |
| `channel-trip` / `channel-margin` | wire `|I|` vs inline fuse / PDU channel rating (> 100% error, > 80% warning) | |
| `unprotected` | protection rating > ampacity of the wire it feeds | warning |
| `trip` / `derate` | fuse current > rating / > derate × rating | error / warning |
| `cell-current` | per-cell current vs continuous (or pulse, in short-peak modes) rating | |
| `sag` | terminal voltage below S × cutoff | error |
| `power-limit` | source output above `powerLimitKW` (FSAE 80 kW) | error |
| `uvlo`, `ovin`, `overload` | converter and inverter input range, output rating | |
| `undervoltage`, `overvoltage`, `brownout` | load terminal voltage vs its min/max | error |
| `no-convergence` | iteration cap hit (usually a collapsing constant-power supply) | error |
| `pin-current` | current per contact through an inline connector vs its contact rating (> 100% error, > 80% warning) | short-peak modes downgrade the error |
| `pin-conflict` / `pin-range` / `pin-count` | a connector pin used by two wires, a pin number beyond its positions, more pins assigned than it has | warning / warning / error |

### Ampacity

One thermal model covers every gauge (`model/wire.ts › thermalAmpacity`). In steady state, a single insulated conductor in free air sheds its I²R heat through its outer surface:

```
I² · R'(T_max) = h(D) · π · D · (T_max − T_ambient)
h(D) = 17 W/m²K · (D / 1.8 mm)^-¼        D ≈ 1.25·d_conductor + 0.5 mm
```

- `T_max` is the insulation rating (PVC 80 °C, XLPE/TXL 105 °C, silicone/Radox 150 °C), and `T_ambient` is `settings.ambientC`.
- `h` is calibrated so AWG 18 at 105 °C / 30 °C ambient carries 16 A, the common chassis-wiring figure. The same model then gives AWG 10 ≈ 53 A (table: 55 A) and treats AWG and metric sizes consistently.
- Run ampacity = single-conductor value × bundle derate (unless the wire is marked unbundled) × parallel conductors.
- The dropdown shows reference ampacities at 105 °C / 30 °C.
- This is a design estimate; the cable maker's derating curves win.

Copper resistance for voltage drop is `ρ₂₀(1 + 0.00393·(T − 20))/A` at `settings.conductorTempC`.

### Return path

A wire's return path is `wire` (dedicated return: loop = 2 × length) or `chassis` (return resistance neglected). When a wire doesn't set one, high-voltage runs use `wire`, since they must be isolated from chassis, and low-voltage runs use `settings.lvReturnPath`.

### Inline connectors

A connector is not a node of the power graph: separate circuits pass through it without being joined. Each wire lists the connectors it passes through (`wire.via`, with the pins its supply conductor uses). For each pass:

- Contact resistance `R_c = contactMilliohm / n_pins` is added in series with the run (`n_pins` = pins listed, else one per parallel conductor). With a dedicated return wire the return is assumed to cross the same connector, so `R_c` counts twice.
- Current per contact = `|I| / n_pins`, checked against `pinRatingA`.
- Contact heat is reported per connector and in the power balance under contacts, not wire loss.

The return conductor's own pins are not tracked yet, so pin conflicts only see supply pins.

## Energy: duty-profile simulation

`solver/energy.ts` steps through the profile in intervals of at most 10 s (capped at 600 steps for very long profiles). Each interval:

1. Solve the mode at the packs' **current** SoC (`solve(project, mode, { soc })`).
2. Integrate energy `P_term · Δt`, plus heat per component and wire.
3. Drain each pack by coulomb counting: `ΔSoC = I·Δt / (capacity_Ah·P)`. Regen raises SoC.
4. Record the first occurrence of every error or warning, with its time.

Voltage therefore sags through the run, and end-of-event brown-outs or cutoff violations appear when they actually happen. The final state is checked too. Each source reports Wh used against usable energy (`nominal Wh × usableFraction`), start and end SoC, minimum terminal voltage, average and peak power, and a trace for the chart.

## Known limitations (see ROADMAP)

- Radial networks only. Meshes, parallel feeds, redundant supplies and diode-OR aren't solved.
- There is no transient analysis. Precharge is shown as the initial (worst-case) current through the resistor, and inrush and fuse I²t aren't modelled.
- The OCV curve is a generic Li-ion shape, and battery internal resistance doesn't depend on temperature or SoC.
- Return paths are lumped into the loop resistance rather than modelled as a separate ground network.
