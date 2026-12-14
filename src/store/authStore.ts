// authStore.ts
import { create } from 'zustand';
import type { Session, User } from '@supabase/supabase-js';
import { supabase } from '../api/supabase';
import type { Usuario } from '../features/solicitud/types/solicitud';
import { AREAS_MARKETING } from '../features/marketing/utils/acceso';

interface AuthState {
  user:           User | null;
  session:        Session | null;
  isLoading:      boolean;
  userRole:       number | null;
  areaMarketing:  boolean;
  usuarioProfile: Usuario | null;
  setSession:     (session: Session | null) => Promise<void>;
  setLoading:     (loading: boolean) => void;
  logout:         () => void;
  fetchUserRole:  (userId: string) => Promise<void>;
  initialize:     () => Promise<void>;
  refreshProfile: () => Promise<void>;
}

export const useAuthStore = create<AuthState>((set, get) => ({
  user:           null,
  session:        null,
  isLoading:      true,
  userRole:       null,
  areaMarketing:  false,
  usuarioProfile: null,

  setSession: async (session) => {
    set({ session, user: session?.user ?? null });
    if (session?.user?.id) {
      await get().fetchUserRole(session.user.id);
    } else {
      set({ usuarioProfile: null, areaMarketing: false })
    }
    set({ isLoading: false });
  },

  setLoading: (loading) => set({ isLoading: loading }),

  logout: () => {
    supabase.auth.signOut();
    set({ user: null, session: null, isLoading: false, userRole: null, areaMarketing: false, usuarioProfile: null });
  },

  fetchUserRole: async (userId: string) => {
    try {
      const [rolRes, profileRes, areaRes] = await Promise.all([
        supabase.from('usuario_rol').select('rol').eq('usuario', userId).maybeSingle(),
        supabase.from('usuario').select('*').eq('id', userId).maybeSingle(),
        supabase.from('area_usuario').select('area_id').eq('usuario_id', userId).eq('estado', 1),
      ]);

      // ¿Pertenece a un área con acceso al Dashboard de Marketing?
      const ids = (areaRes.data ?? []).map(a => a.area_id as number);
      const areas = ids.length ? await supabase.from('area').select('nombre').in('id', ids) : null;
      const areaMarketing = (areas?.data ?? []).some(a => AREAS_MARKETING.includes(a.nombre as string));

      if (rolRes.error) console.error('Error fetching user role:', rolRes.error);
      if (profileRes.error) console.error('Error fetching usuario profile:', profileRes.error);

      set({
        userRole:       rolRes.data?.rol ?? null,
        areaMarketing,
        usuarioProfile: (profileRes.data as Usuario | null) ?? null,
      });
    } catch (error) {
      console.error('Error:', error);
      set({ userRole: null, areaMarketing: false, usuarioProfile: null });
    }
  },

  initialize: async () => {
    const { data: { session } } = await supabase.auth.getSession();
    await get().setSession(session);

    supabase.auth.onAuthStateChange(async (_event, session) => {
      await get().setSession(session);
    });
  },

  refreshProfile: async () => {
    const userId = get().user?.id;
    if (!userId) return;
    const { data, error } = await supabase
      .from('usuario')
      .select('*')
      .eq('id', userId)
      .maybeSingle();
    if (!error && data) {
      set({ usuarioProfile: data as Usuario });
    }
  },
}));
