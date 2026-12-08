import {createContext,useContext,useEffect,useState,type ReactNode} from 'react'
import type {Session,User} from '@supabase/supabase-js'
import {supabase} from '../lib/supabase'
import type {Profile} from '../types'
interface AuthValue{session:Session|null;user:User|null;profile:Profile|null;loading:boolean;teamIdentityAvailable:boolean;refreshProfile:()=>Promise<void>;signOut:()=>Promise<void>}
const AuthContext=createContext<AuthValue|null>(null)
export function AuthProvider({children}:{children:ReactNode}){
 const[session,setSession]=useState<Session|null>(null),[profile,setProfile]=useState<Profile|null>(null),[loading,setLoading]=useState(true),[teamIdentityAvailable,setTeamIdentityAvailable]=useState(false)
 const loadProfile=async(userId:string)=>{if(!supabase)return;const{data,error}=await supabase.from('profiles').select('id,full_name,username,avatar_url,team_name,team_profile_url,created_at,updated_at').eq('id',userId).single();if(error?.code==='42703'){const{data:basic,error:basicError}=await supabase.from('profiles').select('id,full_name,username,avatar_url,created_at,updated_at').eq('id',userId).single();if(basicError)throw basicError;setTeamIdentityAvailable(false);setProfile(basic as Profile);return}if(error)throw error;setTeamIdentityAvailable(true);setProfile(data as Profile)}
 const refreshProfile=async()=>{if(!supabase)return;const{data:{user},error}=await supabase.auth.getUser();if(error)throw error;if(!user){setProfile(null);setTeamIdentityAvailable(false);return}await loadProfile(user.id)}
 useEffect(()=>{if(!supabase){setLoading(false);return}let mounted=true
  supabase.auth.getSession().then(async({data,error})=>{if(!mounted)return;if(error)console.error('Unable to read session:',error.message);setSession(data.session);if(data.session){try{await loadProfile(data.session.user.id)}catch(e){console.error('Unable to load profile:',e)}}if(mounted)setLoading(false)})
  const{data:{subscription}}=supabase.auth.onAuthStateChange((_event,next)=>{setSession(next);if(!next){setProfile(null);setTeamIdentityAvailable(false)}else queueMicrotask(()=>{void refreshProfile().catch(e=>console.error('Unable to load profile:',e))});setLoading(false)})
  return()=>{mounted=false;subscription.unsubscribe()}
 },[])
 const signOut=async()=>{if(!supabase)throw new Error('Supabase is not configured.');const{error}=await supabase.auth.signOut();if(error)throw error}
 return <AuthContext.Provider value={{session,user:session?.user??null,profile,loading,teamIdentityAvailable,refreshProfile,signOut}}>{children}</AuthContext.Provider>
}
export function useAuth(){const value=useContext(AuthContext);if(!value)throw new Error('useAuth must be used inside AuthProvider');return value}
