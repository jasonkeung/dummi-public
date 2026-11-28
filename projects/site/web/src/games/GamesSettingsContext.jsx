import React, { createContext, useCallback, useContext, useState } from 'react';
import { getTheme, setTheme as persistTheme } from './store';

const GamesSettingsContext = createContext(null);

// Wraps every /games route so the theme picked on the profile page applies
// instantly to whichever game the user navigates to next, without each page
// having to re-read localStorage on mount.
export function GamesSettingsProvider({ children }) {
  const [theme, setThemeState] = useState(() => getTheme());

  const setTheme = useCallback((next) => {
    setThemeState(persistTheme(next));
  }, []);

  return (
    <GamesSettingsContext.Provider value={{ theme, setTheme }}>
      {children}
    </GamesSettingsContext.Provider>
  );
}

export function useGamesSettings() {
  const ctx = useContext(GamesSettingsContext);
  if (!ctx) throw new Error('useGamesSettings must be used within GamesSettingsProvider');
  return ctx;
}
