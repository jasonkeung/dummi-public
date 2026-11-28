import { createContext, useContext } from 'react';
import { getClient } from '../supabase';

const SupabaseContext = createContext(null);
const supabase = getClient();

export function useSupabase() {
  return useContext(SupabaseContext);
}

export function SupabaseProvider({ children }) {
  const auth = {
    async signInWithGoogle(redirectTo) {
      const { error } = await supabase.auth.signInWithOAuth({
        provider: 'google', options: { redirectTo },
      });
      if (error) throw error;
    },
    async signOut() {
      const { error } = await supabase.auth.signOut();
      if (error) throw error;
    },
  };
  return <SupabaseContext.Provider value={{ supabase, auth }}>{children}</SupabaseContext.Provider>;
}
