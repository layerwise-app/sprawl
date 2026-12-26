/** The things on the rail, drawn for this app in flat color. */
import type { Ink } from '~/config';

const color = (ink: Ink) => `var(--ink-${ink})`;

/** A marker lying on its side. The cap comes off when it is picked up. */
export function Marker({ ink, short }: { ink: Ink; short?: boolean }) {
  const w = short ? 58 : 112;
  return (
    <svg width={w} height='19' viewBox={`0 0 ${w} 19`} aria-hidden='true'>
      {/* The tip, under the cap */}
      <path d='M20 4 L12 6.2 V12.8 L20 15 Z' fill='#C7CED2' />
      <path d='M12 6.4 L5.5 7.6 L3 11.6 L12 12.6 Z' fill={color(ink)} />
      <rect x='20' y='2' width={w - 20} height='15' fill='#FCFDFD' />
      <rect x='20' y='13' width={w - 20} height='4' fill='#D3D9DC' />
      <rect x='20' y='2' width='9' height='15' fill={color(ink)} />
      {!short && (
        <>
          <rect x='40' y='6' width='34' height='2' fill={color(ink)} />
          <rect x='40' y='10' width='20' height='1.6' fill='#9AA4AA' />
          <rect x={w - 7} y='2' width='7' height='15' fill={color(ink)} />
        </>
      )}
      <path
        d={`M20 2 H${w} M20 17 H${w} M${w - 0.4} 2 V17`}
        stroke='#7D878D'
        strokeWidth='0.9'
        fill='none'
      />
      <g className='cap'>
        <path d='M2 2.5 H30 V16.5 H2 Q0 9.5 2 2.5 Z' fill={color(ink)} />
        <rect x='3' y='4' width='26' height='1.8' fill='#fff' opacity='0.45' />
        <path d='M7 2.5 V0.6 H34 V3 H30' fill={color(ink)} />
      </g>
    </svg>
  );
}

export function Eraser({ short }: { short?: boolean }) {
  const w = short ? 50 : 72;
  return (
    <svg width={w} height='29' viewBox={`0 0 ${w} 29`} aria-hidden='true'>
      <rect x='0.5' y='1' width={w - 1} height='16' fill='#2A2E33' />
      <rect x='4' y='4' width={w - 8} height='2' fill='#6B757C' />
      <rect x='2.5' y='17' width={w - 5} height='12' fill='#7C868C' />
      <path
        d={`M2.5 21 H${w - 2.5} M2.5 25 H${w - 2.5}`}
        stroke='#59636A'
        strokeWidth='1'
      />
    </svg>
  );
}

export function Spray() {
  return (
    <svg width='34' height='58' viewBox='0 0 34 58' aria-hidden='true'>
      <path d='M9 21 H25 L30 31 V58 H4 V31 Z' fill='#E6F0F4' stroke='#7D878D' />
      <path d='M4.5 40 H29.5 V57.5 H4.5 Z' fill='#B4D3DF' />
      <rect x='7' y='33' width='3' height='21' fill='#fff' opacity='0.8' />
      <rect x='11' y='14' width='12' height='8' fill='#2A2E33' />
      <path d='M6 3 H26 L29 9 V14 H11 V9 H6 Z' fill='#2A2E33' />
      <rect x='2' y='4' width='4' height='5' fill='var(--ink-red)' />
      <path d='M9 14 L7 21' stroke='#2A2E33' strokeWidth='3' />
    </svg>
  );
}

/** 3 magnets stuck to the rail. */
export function Magnets() {
  return (
    <svg width='50' height='27' viewBox='0 0 50 27' aria-hidden='true'>
      {(['green', 'red', 'blue'] as const).map((ink, i) => (
        <g key={ink} transform={`translate(${12 + i * 13} 14)`}>
          <circle r='12' fill={color(ink)} stroke='#fff' strokeWidth='1' />
          <path
            d='M-8 -3 A8.6 8.6 0 0 1 -3 -8'
            stroke='#fff'
            strokeWidth='1.8'
            fill='none'
            opacity='0.55'
          />
        </g>
      ))}
    </svg>
  );
}

export function PoweredBy() {
  return (
    <a
      className='badge'
      href='https://layerwise.app'
      target='_blank'
      rel='noopener noreferrer'
    >
      <img
        src='https://layerwise.app/powered-by.png'
        alt='Powered by Layerwise'
        width={174}
        height={28}
        loading='lazy'
      />
    </a>
  );
}
