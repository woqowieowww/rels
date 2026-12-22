import {useId} from 'react';

const carriageWindows = 'M14 183h18v31H14z M47 184h28v17H47z M85 184h28v17H85z M123 184h28v17h-28z M161 184h28v17h-28z';

export function RailArtwork() {
 const id = useId();
 const dots = `${id}-dots`;
 const grain = `${id}-grain`;
 const hills = `${id}-hills`;
 const sleepers = `${id}-sleepers`;

 return (
  <svg className="rail-artwork" width="1200" height="320" viewBox="0 0 1200 320" preserveAspectRatio="xMaxYMid slice" aria-hidden="true" focusable="false">
   <defs>
    {/* Magic UI Dot Pattern and Noise Texture adapted for a static print. */}
    <pattern id={dots} width="16" height="16" patternUnits="userSpaceOnUse">
     <circle cx="2" cy="2" r="0.9" fill="currentColor"/>
    </pattern>
    <filter id={grain}>
     <feTurbulence type="fractalNoise" baseFrequency="0.7" numOctaves="3" stitchTiles="stitch"/>
     <feColorMatrix type="saturate" values="0"/>
    </filter>
    <path id={hills} d="M0 159q63-8 118-38t129-12q55 20 102 15t105-40q57-34 120-13t125 48q32 15 88-2t108-44q88-36 168 6t137 30v122H0Z"/>
    <pattern id={sleepers} y="244" width="23" height="14" patternUnits="userSpaceOnUse">
     <path d="M3 13 13 1" fill="none" stroke="currentColor" strokeWidth="1.5"/>
    </pattern>
   </defs>

   <rect width="1200" height="320" className="rail-artwork-wash"/>
   <rect width="1200" height="320" filter={`url(#${grain})`} opacity="0.13"/>

   <use href={`#${hills}`} className="rail-artwork-hills"/>
   <use href={`#${hills}`} fill={`url(#${dots})`} opacity="0.24"/>
   <path className="rail-artwork-landscape" d="M0 187q68-19 114-9t110-8l98-30q38-12 93 9t95 16q50-7 111-23t113 8q64 28 142-5t157-15q76 18 167-6"/>

   <g className="rail-artwork-wires">
    <path d="M0 123q86 3 154-13 156 45 308-15 144 53 288 13 147 45 291-9 72 27 159 17M0 132h1200"/>
    <path d="M154 242V91m0 19h38l-12 22m-32 110h12 M462 242V76m0 19h38l-12 37m-32 110h12 M750 242V89m0 19h38l-12 24m-32 110h12 M1041 242V80m0 19h38l-12 33m-32 110h12"/>
    <path d="M220 124v8m80-5v5m80-13v13m145-19v19m79-8v8m80-10v10m130-9v9m79-5v5m80-13v13m136-15v15m59-14v14"/>
   </g>

   <path className="rail-artwork-rails" d="M0 245h1200M0 257h1200M0 277h1200M0 287h1200"/>
   <path d="M0 244h1200v14H0Z" fill={`url(#${sleepers})`} opacity="0.53"/>
   <path className="rail-artwork-branch" d="M0 287h169q50 0 88-15t95-15h848"/>

   <g className="rail-artwork-wheels">
    <path d="M346 230h17v5h-17z M562 230h17v5h-17z"/>
    {[168, 188, 304, 324, 384, 404, 520, 540, 601, 621, 748, 768, 857, 877].map(x => <circle key={x} cx={x} cy="236" r="8"/>)}
   </g>
   <g className="rail-artwork-train">
    <path d="M141 233v-56q0-11 13-11h178q14 0 14 11v56Z M357 233v-56q0-11 13-11h178q14 0 14 11v56Z"/>
    <path d="M573 233v-56q0-11 14-11h236q46 0 78 22l49 34q8 5 2 11Z"/>
   </g>
   <g className="rail-artwork-windows">
    <path d={carriageWindows} transform="translate(141)"/>
    <path d={carriageWindows} transform="translate(357)"/>
    <path d="M587 183h18v31h-18z M620 184h28v17h-28z M658 184h28v17h-28z M696 184h28v17h-28z M734 184h28v17h-28z M772 184h18v30h-18z M829 178q39 3 66 22l20 14h-48Z"/>
   </g>
   <path className="rail-artwork-stripe" d="M142 219h203v8H142Z M358 219h203v8H358Z M574 219h264l-20-52h6l40 52h81l9 8H574Z"/>
   <path className="rail-artwork-details" d="M150 175h187m29 0h187m29 0h226M985 243v-38m0-12v-7m-6 57h12"/>
   <circle className="rail-artwork-signal" cx="985" cy="199" r="5"/>
  </svg>
 );
}
