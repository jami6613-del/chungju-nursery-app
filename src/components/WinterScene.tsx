import React from "react";

/** The same clock drives both turns. Each player faces the middle of the yard. */
function SnowballPlayer({ right = false }: { right?: boolean }) {
  return (
    <g className={right ? "snow-player snow-player--right" : "snow-player"}
      transform={right ? "translate(200 0) scale(-1 1)" : undefined}>
      <g transform="translate(67 92)">
        <path fill="#8da5e0" opacity=".7" d="M-12 -1H11V1H7V2H-9V1H-12Z" />
        <g className="snow-step">
          <g transform="translate(-16 -36)">
            {/* Boots and padded coat */}
            <path fill="#222d50" d="M9 28h14v5h2v3h-8v-4h-3v4H6v-4h3z" />
            <path fill="#885450" d="M8 33h5v2H8zm10 0h5v2h-5z" />
            <path fill="#ffcc7a" d="M9 33h3v1H9zm10 0h3v1h-3z" />
            <g className="snow-coat">
              <path fill="#282a4a" d="M10 20h12v3h2v6h-1v2H8v-2H7v-6h3z" />
              <path fill="var(--coat)" d="M11 21h10v3h2v5h-2v1H10v-1H9v-5h2z" />
              <path fill="var(--shadow)" d="M9 26h3v2h10v1H10zm9-2h1v5h-1z" />
              <path fill="#fff0b5" d="M19 25h1v1h-1zm0 2h1v1h-1z" />
              <path fill="#293050" d="M22 23h4v-2h4v1h1v4h-2v1h-6v-2h-1z" />
              <path fill="var(--coat)" d="M22 24h5v2h-5z"/>
              <path fill="var(--scarf)" d="M27 22h2v1h1v2h-3z"/>
              {/* Hair, cheeks and eyes */}
              {right && <path fill="#492f3f" d="M8 13H4v3H2v6h2v2h4v-2h2v-6H8z" />}
              <path fill="#302640" d="M6 11h20v3h1v5h-2v2h-3v2H10v-2H7v-2H5v-6h1z"/>
              <path fill="#714033" d="M7 13h16v3h-2v-2h-4v2h-4v3H9v-2H7z"/>
              <path fill="#ffcca5" d="M10 16h3v-2h4v-1h3v1h5v2h1v3h-2v1h-2v1H13v-2h-3z"/>
              <path fill="#ffe1bc" d="M17 15h8v3h-8z"/>
              <path fill="#352538" d="M15 15h2v3h-2zm8 0h2v3h-2zm-6 3h1v1h3v-1h1v1h-1v1h-3v-1h-1z"/>
              <path fill="#fff" d="M15 15h1v1h-1zm8 0h1v1h-1z"/>
              <path fill="#f6857d" d="M12 18h4v1h-4zm11 0h3v1h-3z"/>
              {/* Striped bobble hat */}
              <path fill="#253053" d="M4 14V9h2V6h2V5h3V2h2V0h5v2h2v3h3v1h2v3h2v5z"/>
              <path fill="var(--coat)" d="M7 10V7h2V6h13v1h2v3zm-2 0h21v3H5z"/>
              <path fill="var(--shadow)" d="M5 12h6v1H5zm2-3h18v1H7zm0-2h3v2H7z"/>
              <path fill="#fffbea" d="M13 2h1V1h3v1h2v2h-2v1h-4V4h-1V2zm-3 5h3v1h-3zm2 3h13v1H12z"/>
              <path fill="var(--light)" d="M6 10h5v1H6zm8-3h2v1h-2zm4 0h2v1h-2z"/>
              {/* Scarf with trailing ends */}
              <path fill="#32294a" d="M9 20h4v1h10v3h-7v3h-4v-3H9v-1H5v-2H3v-2h4v1z"/>
              <path fill="var(--scarf)" d="M10 21h3v1h9v1h-7v3h-2v-3h-3zm-4-1h1v1h3v1H6z"/>
              <path fill="#fff6bc" d="M15 22h2v1h-2zm-2 2h2v1h-2z"/>
              {/* Back mitten winds up, front mitten follows through. */}
              <g className="snow-mitten">
                <path fill="#273050" d="M6 21h4v2h2v4H9v1H5v-1H3v-5h3z"/>
                <path fill="var(--coat)" d="M8 22h2v2h1v2H7v-2h1z"/>
                <path fill="var(--scarf)" d="M4 23h3v1h1v2H7v1H5v-1H4z"/>
                <path className="snow-held" fill="white" stroke="#7696c9" strokeWidth=".9" d="M3 22v-3h1v-1h3v1h1v3z"/>
              </g>
            </g>
          </g>
        </g>
      </g>
      <g className="snow-toss">
        <path fill="#fff" stroke="#5176ae" strokeWidth=".85" d="M-3-1h1v-1h1v-1h3v1h1v4H2v1h-4V2h-1z"/>
        <path fill="#c0e9ff" d="M-2 1h4v1h-4z"/>
      </g>
      <g transform="translate(152 90)">
        <g className="snow-puff" fill="#fff" stroke="#96bff1" strokeWidth=".6">
          <path d="M-4 0v-3h-2v-3h4v2h2v-2h4v3h2v3zM-9-9h2v2h-2zm8-4h2v3h-2zm7 4h3v2H6zm4 4h2v2h-2z"/>
        </g>
      </g>
    </g>
  );
}

export const WinterAtmosphere = React.memo(function WinterAtmosphere({ landscape = false }: { landscape?: boolean }) {
  return (
    <div className={landscape ? "winter-weather winter-weather--scenic" : "winter-weather"} aria-hidden="true">
      {landscape && (
        <div className="winter-yard">
          <svg className="snow-game" viewBox="0 0 200 100" shapeRendering="crispEdges" focusable="false">
            <SnowballPlayer />
            <SnowballPlayer right />
          </svg>
        </div>
      )}
      <span className="winter-snow winter-snow--far" />
      <span className="winter-snow winter-snow--mid" />
      <span className="winter-snow winter-snow--near" />
    </div>
  );
});
