import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import { supabaseSG } from "@/lib/supabase";
import type { User as SupabaseUser } from "@supabase/supabase-js";

interface UserProfile {
  id: string;
  name: string;
  email: string;
  role: "admin" | "user";
  avatar_url: string | null;
}

interface AuthContextValue {
  user: UserProfile | null;
  isAuthenticated: boolean;
  isLoading: boolean;
  login: (email: string, password: string) => Promise<{ error: string | null }>;
  logout: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | undefined>(undefined);

async function fetchProfile(supabaseUser: SupabaseUser): Promise<UserProfile | null> {
  const { data, error } = await supabaseSG
    .from("profiles")
    .select("id, display_name, email, role, avatar_url")
    .eq("id", supabaseUser.id)
    .single();

  if (error || !data) return null;

  return {
    id: data.id,
    name: data.display_name || supabaseUser.email?.split("@")[0] || "User",
    email: data.email || supabaseUser.email || "",
    role: data.role || "user",
    avatar_url: data.avatar_url,
  };
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<UserProfile | null>(null);
  const [isLoading, setIsLoading] = useState(true);

  useEffect(() => {
    // Get initial session
    supabaseSG.auth.getSession().then(({ data: { session } }) => {
      if (session?.user) {
        fetchProfile(session.user).then((profile) => {
          setUser(profile);
          setIsLoading(false);
        });
      } else {
        setIsLoading(false);
      }
    });

    // Listen for auth changes — setTimeout(0) avoids Supabase deadlock
    const {
      data: { subscription },
    } = supabaseSG.auth.onAuthStateChange((_event, session) => {
      setTimeout(() => {
        if (session?.user) {
          fetchProfile(session.user).then(setUser);
        } else {
          setUser(null);
        }
      }, 0);
    });

    return () => subscription.unsubscribe();
  }, []);

  const login = useCallback(async (email: string, password: string) => {
    const { error } = await supabaseSG.auth.signInWithPassword({
      email,
      password,
    });
    return { error: error?.message ?? null };
  }, []);

  const logout = useCallback(async () => {
    await supabaseSG.auth.signOut();
    setUser(null);
  }, []);

  const value = useMemo(
    () => ({ user, isAuthenticated: !!user, isLoading, login, logout }),
    [user, isLoading, login, logout],
  );

  return (
    <AuthContext.Provider value={value}>
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error("useAuth must be used within AuthProvider");
  return ctx;
}
