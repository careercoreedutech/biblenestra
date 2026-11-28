// APPEARANCE (dev update v1, item 14): the real app entry. It reads the saved Default / White / Black choice and
// sets the palette BEFORE App (and so every screen and StyleSheet) is required. Only imports the leaf modules.
import React, { useEffect, useState } from 'react';
import { View } from 'react-native';
import { readAppearancePref, schemeFor } from '../design/appearance';
import { setResolvedScheme, isDarkScheme, isDefaultScheme } from '../design/palette';

export default function Boot() {
  const [boot, setBoot] = useState(null); // { App, pref, scheme }

  useEffect(() => {
    let alive = true;
    (async () => {
      const pref = await readAppearancePref();
      const scheme = schemeFor(pref);
      setResolvedScheme(scheme);
      // Required lazily so the palette above is in place before any screen module creates its styles.
      const App = require('../../App').default;
      if (alive) setBoot({ App, pref, scheme });
    })();
    return () => { alive = false; };
  }, []);

  if (!boot) {
    // Same page colour as the chosen palette, so there is no flash before the app appears.
    return <View style={{ flex: 1, backgroundColor: isDarkScheme() ? '#000000' : isDefaultScheme() ? '#F8F1E7' : '#FFFFFF' }} />;
  }
  const App = boot.App;
  return <App />;
}
