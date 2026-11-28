import React from 'react';
import GamesHeader from '../GamesHeader';
import connectionsHtml from './connections.html?raw';

// The game itself is the original standalone "Our Connections" HTML/CSS/JS,
// embedded byte-for-byte via srcDoc so it runs exactly as designed instead of
// being ported into the app's component/theme system.
export default function OurConnectionsV2App() {
  return (
    // jk-game-shell sizes off 100svh (falls back to 100vh) so mobile
    // Safari's toolbars can never crop it — still scrollable (not
    // overflow-hidden) as a fallback if content ever doesn't fit, but
    // overscroll-none kills the rubber-band bounce.
    <div className="jk-games jk-game-shell flex flex-col overflow-y-auto overscroll-none">
      <div className="shrink-0">
        <GamesHeader backTo="/games" backLabel="← Games" crumb="Our Connections V2" />
      </div>
      <iframe
        srcDoc={connectionsHtml}
        sandbox="allow-scripts"
        title="Our Connections V2"
        className="w-full flex-1 border-0"
      />
    </div>
  );
}
