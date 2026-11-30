# LHRE EV: seeded model

Source: `src/data/lhre2027.ts`. Load it from **File → New from LHRE EV template**.

## Architecture (from the team)

- **HV:** 132s3p Molicel RS50 (5 Ah) accumulator → inverter → one rear motor.
- **GLV:** custom 24 V Li-ion, 7s3p Molicel P45B (~20–29 V) → PDU → the rest of the car.
- **No DC-DC** between HV and GLV.

| Pack | Range | Nominal | Capacity | Energy |
| --- | --- | --- | --- | --- |
| Accumulator 132s3p | 370–554 V | 475 V | 15 Ah | 7.13 kWh |
| GLV 7s3p | 20.0–29.4 V | 25.2 V | 13.5 Ah | 340 Wh |

## Values to verify (all placeholders)

| Item | Placeholder | Where |
| --- | --- | --- |
| RS50 DC IR / continuous / pulse | 9 mΩ / 45 A / 60 A | accumulator → Cell |
| P45B DC IR / continuous | 9 mΩ / 45 A | GLV battery → Cell |
| Accumulator extra resistance (busbars, segment connectors, MSD) | 25 mΩ | accumulator |
| TS fuse rating | 200 A | TS main fuse |
| Inverter model / efficiency | 97% | Inverter |
| Motor efficiency / peak | 94% / 80 kW | Rear motor |
| Endurance average shaft power | 12 kW | Modes matrix |
| Acceleration shaft power | 72 kW (puts the pack at ~79 kW) | Modes matrix |
| Precharge resistor | 1.5 kΩ | Precharge resistor |
| AIR coil power (economised / pick-up) | 4.5 W / 13 W | AIR coils |
| Inverter LV logic | 18 W / 24 W | Inverter LV logic |
| Pump / radiator fans / accumulator fans | 45 / 60 / 16 W nominal | Cooling |
| PDU channel limits & wire gauges | see wire table | Reports → Wire table |
| 5 V sensor regulator | example only | delete it if the real design differs |
| Component locations | estimated from CAD screenshots | Car top / side views |

## Things the seeded model already shows

- **Endurance:** about 13.2 kW from the accumulator. Over the default 34.6-minute profile (5 min GLV, precharge, 2 min ready-to-drive, 27.5 min endurance) it uses 94% of usable energy. With the pack draining as it runs, charge falls from 90% to about 3% and the terminal voltage reaches **369 V, just under the 370 V cutoff (132 × 2.8 V), at the very end**. The GLV pack goes from 90% to 59%. Treat this as a red flag on the 12 kW average and the 90% starting charge, and check both against data logs.
- **Acceleration (short peak):** about 79 kW at 464 V terminal voltage and 171 A, which is 57 A per cell (above the 45 A continuous placeholder, 95% of the 60 A pulse). The 25 mm² motor phase cables (silicone, unbundled) run at 92% of continuous ampacity, and the TS fuse at 171 A is above 75% of its 200 A rating.
- **"Empty" SoC:** about 20 V on the GLV bus and a 354 V accumulator, which triggers brown-out and sag checks. This is a useful worst case.

## Vehicle outline

`src/canvas/CarUnderlay.tsx` is traced from the CAD screenshots: wheelbase ~1550 mm, track ~1200 mm, main hoop ~450 mm ahead of the rear axle, front hoop ~1250 mm, nose at ~2380 mm, plus front and rear wings when aero is shown. Adjust the constants at the top of the file if the frame changes.
