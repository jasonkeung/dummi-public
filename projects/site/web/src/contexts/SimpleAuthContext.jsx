import { createContext, useContext, useEffect, useState } from 'react';
import { useSupabase } from './SupabaseContext';

const SimpleAuthContext = createContext(null);

export function useSimpleAuth() {
  const context = useContext(SimpleAuthContext);
  if (!context) throw new Error('useSimpleAuth must be used within SimpleAuthProvider');
  return context;
}

export function SimpleAuthProvider({ children }) {
  const { supabase, auth } = useSupabase();
  const [user, setUser] = useState(null);
  const [loading, setLoading] = useState(Boolean(supabase));

  useEffect(() => {
    if (!supabase) return undefined;

    const { data: { subscription } } = supabase.auth.onAuthStateChange((_event, session) => {
      setUser(session?.user ?? null);
      setLoading(false);
    });
    return () => subscription.unsubscribe();
  }, [supabase]);

  async function signIn() {
    if (!supabase) return;
    const { origin, pathname, search } = window.location;
    try {
      await auth.signInWithGoogle(`${origin}${pathname}${search}`);
    } catch (error) {
      console.error('Google sign-in failed.', error);
    }
  }

  async function signOut() {
    if (!supabase) return;
    try {
      await auth.signOut();
    } catch (error) {
      console.error('Sign-out failed.', error);
    }
  }

  async function readSession() {
    if (!supabase) return null;
    const { data, error } = await supabase.auth.getSession();
    return error ? null : data.session;
  }

  async function getAccessToken() {
    return (await readSession())?.access_token ?? null;
  }

  async function refreshAuth() {
    const session = await readSession();
    setUser(session?.user ?? null);
    return session?.user ?? null;
  }

  const value = {
    user,
    loading,
    isAuthenticated: Boolean(user),
    isConfigured: Boolean(supabase),
    signIn,
    signOut,
    getAccessToken,
    refreshAuth,
  };
  return <SimpleAuthContext.Provider value={value}>{children}</SimpleAuthContext.Provider>;
}
