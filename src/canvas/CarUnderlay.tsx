/**
 * Stylised FSAE car outline drawn in flow coordinates (1 mm = MM_TO_PX px).
 * Traced from the LHRE CAD: wheelbase ~1550 mm, rear axle at x = 0, nose to the right.
 * Top view: (x, y) → (x, −y). Side view: (x, z) → (x, −z).
 */
import { ViewportPortal } from '@xyflow/react';
import { memo } from 'react';
import { MM_TO_PX } from './geometry';

const K = MM_TO_PX;

const WB = 1550; // wheelbase
const TRACK_R = 1180;
const TRACK_F = 1220;
const TIRE_R = 205;
const TIRE_W = 190;

type Pt = [number, number];
const path = (pts: Pt[], close = true) => pts.map((p, i) => `${i ? 'L' : 'M'}${p[0] * K},${-p[1] * K}`).join(' ') + (close ? ' Z' : '');
const mirror = (pts: Pt[]): Pt[] => [...pts, ...pts.slice().reverse().map(([x, y]) => [x, -y] as Pt)];

function Grid({ x0, x1, y0, y1, label }: { x0: number; x1: number; y0: number; y1: number; label: string }) {
  const lines = [];
  for (let x = Math.ceil(x0 / 500) * 500; x <= x1; x += 500)
    lines.push(
      <g key={`x${x}`}>
        <line x1={x * K} x2={x * K} y1={-y1 * K} y2={-y0 * K} stroke="var(--grid)" strokeWidth={1} />
        <text x={x * K + 3} y={-y0 * K - 4} fontSize={9} fill="var(--faint)" fontFamily="var(--font-mono)">
          {x}
        </text>
      </g>,
    );
  for (let y = Math.ceil(y0 / 500) * 500; y <= y1; y += 500)
    lines.push(
      <g key={`y${y}`}>
        <line y1={-y * K} y2={-y * K} x1={x0 * K} x2={x1 * K} stroke="var(--grid)" strokeWidth={1} />
        <text x={x0 * K + 3} y={-y * K - 3} fontSize={9} fill="var(--faint)" fontFamily="var(--font-mono)">
          {y}
        </text>
      </g>,
    );
  return (
    <g>
      {lines}
      <text x={x1 * K - 4} y={-y0 * K - 4} fontSize={10} textAnchor="end" fill="var(--faint)" fontFamily="var(--font-mono)">
        {label}
      </text>
    </g>
  );
}

function TopView({ aero }: { aero: boolean }) {
  const stroke = 'var(--car-line)';
  const tube = 'var(--car-accent)';
  const frame: Pt[] = mirror([
    [-330, 250],
    [120, 300],
    [450, 340],
    [1250, 300],
    [1700, 240],
    [2000, 170],
  ]);
  const body: Pt[] = mirror([
    [-260, 260],
    [450, 330],
    [1300, 320],
    [1900, 230],
    [2250, 130],
    [2380, 60],
  ]);
  const sidepod: Pt[] = [
    [380, 360],
    [1350, 360],
    [1450, 470],
    [1250, 560],
    [450, 560],
  ];
  const wheel = (x: number, y: number) => (
    <rect
      key={`${x}${y}`}
      x={(x - TIRE_R) * K}
      y={-(y + TIRE_W / 2) * K}
      width={2 * TIRE_R * K}
      height={TIRE_W * K}
      rx={30 * K}
      fill="var(--car-fill)"
      stroke={stroke}
      strokeWidth={1.4}
    />
  );
  return (
    <g>
      <Grid x0={-800} x1={2800} y0={-900} y1={900} label="TOP · mm" />
      {/* axles + suspension */}
      <path d={path([[0, TRACK_R / 2 - TIRE_W / 2], [0, -(TRACK_R / 2 - TIRE_W / 2)]], false)} stroke={stroke} strokeDasharray="6 5" />
      <path d={path([[WB, TRACK_F / 2 - TIRE_W / 2], [WB, -(TRACK_F / 2 - TIRE_W / 2)]], false)} stroke={stroke} strokeDasharray="6 5" />
      {[1, -1].map((s) => (
        <g key={s}>
          <path d={path([[-120, s * 260], [0, s * 500], [150, s * 300]], false)} stroke={stroke} fill="none" />
          <path d={path([[WB - 160, s * 190], [WB, s * 520], [WB + 160, s * 200]], false)} stroke={stroke} fill="none" />
        </g>
      ))}
      {/* body */}
      <path d={path(body)} fill="var(--car-fill)" stroke={stroke} strokeWidth={1.4} opacity={0.9} />
      {[1, -1].map((s) => (
        <path key={s} d={path(sidepod.map(([x, y]) => [x, s * y] as Pt))} fill="var(--car-fill)" stroke={stroke} strokeWidth={1.2} />
      ))}
      {/* frame */}
      <path d={path(frame)} fill="none" stroke={tube} strokeWidth={2} />
      {[-330, 120, 450, 1250, 1700, 2000].map((x) => {
        const w = { [-330]: 250, 120: 300, 450: 340, 1250: 300, 1700: 240, 2000: 170 }[x]!;
        return <path key={x} d={path([[x, w], [x, -w]], false)} stroke={tube} strokeWidth={x === 450 || x === 1250 ? 3 : 1.6} />;
      })}
      <path d={path([[120, 300], [450, -340]], false)} stroke={tube} strokeWidth={1.2} />
      <path d={path([[1250, 300], [1700, -240]], false)} stroke={tube} strokeWidth={1.2} />
      {/* cockpit + driver */}
      <rect x={520 * K} y={-230 * K} width={760 * K} height={460 * K} rx={120 * K} fill="none" stroke={stroke} strokeDasharray="4 4" />
      <circle cx={600 * K} cy={0} r={115 * K} fill="none" stroke={stroke} />
      <circle cx={1300 * K} cy={0} r={130 * K} fill="none" stroke={stroke} strokeWidth={1.2} />
      {/* wheels */}
      {wheel(0, TRACK_R / 2)}
      {wheel(0, -TRACK_R / 2)}
      {wheel(WB, TRACK_F / 2)}
      {wheel(WB, -TRACK_F / 2)}
      {aero && (
        <g>
          {/* front wing */}
          {[0, 1, 2].map((i) => (
            <path key={i} d={path([[2290 + i * 90, 700], [2290 + i * 90, -700]], false)} fill="none" stroke={stroke} strokeDasharray={i ? '2 3' : undefined} />
          ))}
          <rect x={2220 * K} y={-720 * K} width={330 * K} height={1440 * K} rx={20 * K} fill="var(--car-fill)" fillOpacity={0.5} stroke={stroke} strokeWidth={1.3} />
          {[1, -1].map((s) => (
            <rect key={s} x={2200 * K} y={(s > 0 ? -740 : 720) * K} width={370 * K} height={20 * K} fill={stroke} />
          ))}
          {/* rear wing */}
          <rect x={-640 * K} y={-560 * K} width={420 * K} height={1120 * K} rx={18 * K} fill="var(--car-fill)" fillOpacity={0.5} stroke={stroke} strokeWidth={1.3} />
          {[1, -1].map((s) => (
            <rect key={s} x={-660 * K} y={(s > 0 ? -580 : 560) * K} width={460 * K} height={20 * K} fill={stroke} />
          ))}
          {/* undertray / side wings */}
          {[1, -1].map((s) => (
            <path key={s} d={path([[300, s * 560], [1380, s * 560], [1380, s * 700], [300, s * 700]].map(([x, y]) => [x, y] as Pt))} fill="none" stroke={stroke} strokeDasharray="3 4" />
          ))}
        </g>
      )}
      <text x={2650 * K} y={8} fontSize={11} fill="var(--faint)" fontWeight={600} letterSpacing={1}>
        FRONT →
      </text>
    </g>
  );
}

function SideView({ aero }: { aero: boolean }) {
  const stroke = 'var(--car-line)';
  const tube = 'var(--car-accent)';
  const Z0 = 100; // frame bottom
  const tubeLine = (a: Pt, b: Pt, w = 1.6) => <path d={path([a, b], false)} stroke={tube} strokeWidth={w} />;
  return (
    <g>
      <Grid x0={-800} x1={2800} y0={0} y1={1400} label="SIDE · mm" />
      <path d={path([[-900, 0], [2900, 0]], false)} stroke={stroke} strokeWidth={1.5} />
      {/* body */}
      <path
        d={path(
          [
            [-280, 120],
            [-280, 420],
            [450, 520],
            [1250, 640],
            [1950, 470],
            [2380, 160],
            [2300, 70],
            [400, 60],
          ],
          true,
        )}
        fill="var(--car-fill)"
        stroke={stroke}
        strokeWidth={1.3}
        opacity={0.9}
      />
      {/* frame */}
      {tubeLine([-330, Z0], [2000, Z0])}
      {tubeLine([-330, 480], [450, 520])}
      {tubeLine([450, 520], [1250, 600])}
      {tubeLine([1250, 600], [2000, 430])}
      {tubeLine([2000, Z0], [2000, 430])}
      {tubeLine([-330, Z0], [-330, 480])}
      {tubeLine([450, Z0], [450, 1100], 3)}
      {tubeLine([1250, Z0], [1250, 680], 3)}
      {tubeLine([450, 1100], [-150, 500])}
      {tubeLine([-330, Z0], [450, 520], 1.2)}
      {tubeLine([450, Z0], [1250, 600], 1.2)}
      {tubeLine([1250, Z0], [2000, 430], 1.2)}
      {/* driver */}
      <circle cx={560 * K} cy={-900 * K} r={125 * K} fill="none" stroke={stroke} strokeWidth={1.3} />
      <path d={path([[590, 760], [700, 450], [1250, 420], [1750, 300]], false)} stroke={stroke} fill="none" strokeDasharray="4 4" />
      <circle cx={1300 * K} cy={-620 * K} r={20 * K} fill={stroke} />
      {/* wheels */}
      {[0, WB].map((x) => (
        <g key={x}>
          <circle cx={x * K} cy={-TIRE_R * K} r={TIRE_R * K} fill="var(--car-fill)" stroke={stroke} strokeWidth={1.5} />
          <circle cx={x * K} cy={-TIRE_R * K} r={TIRE_R * 0.58 * K} fill="none" stroke={stroke} />
        </g>
      ))}
      {aero && (
        <g>
          <path
            d={path([
              [-640, 640],
              [-640, 1180],
              [-180, 1120],
              [-160, 760],
              [-260, 640],
            ])}
            fill="var(--car-fill)"
            fillOpacity={0.6}
            stroke={stroke}
            strokeWidth={1.3}
          />
          <path d={path([[2180, 40], [2580, 40], [2580, 230], [2240, 200]])} fill="var(--car-fill)" fillOpacity={0.6} stroke={stroke} strokeWidth={1.3} />
          <path d={path([[300, 40], [1380, 40], [1380, 260], [300, 160]])} fill="none" stroke={stroke} strokeDasharray="3 4" />
        </g>
      )}
      <text x={2650 * K} y={-20} fontSize={11} fill="var(--faint)" fontWeight={600} letterSpacing={1}>
        FRONT →
      </text>
    </g>
  );
}

/**
 * Physical-view background. `kind` picks the drawing: 'fsae-car' is the LHRE car outline;
 * anything else (e.g. 'none') gets a plain millimetre grid so other systems still have a frame.
 */
export const CarUnderlay = memo(function CarUnderlay({ view, kind, options }: { view: 'top' | 'side'; kind: string; options: Record<string, boolean> }) {
  const aero = options.aero ?? true;
  const car = kind === 'fsae-car';
  return (
    <ViewportPortal>
      <svg
        style={{ position: 'absolute', left: 0, top: 0, overflow: 'visible', pointerEvents: 'none', zIndex: -1 }}
        width={1}
        height={1}
      >
        {!car ? (
          view === 'top' ? (
            <Grid x0={-1000} x1={3000} y0={-1500} y1={1500} label="TOP · mm" />
          ) : (
            <Grid x0={-1000} x1={3000} y0={0} y1={2000} label="SIDE · mm" />
          )
        ) : view === 'top' ? (
          <TopView aero={aero} />
        ) : (
          <SideView aero={aero} />
        )}
      </svg>
    </ViewportPortal>
  );
});

