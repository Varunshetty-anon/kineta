// Built-in service endpoints. These are PUBLIC identifiers, safe to ship inside the app:
// - the Supabase publishable key only works together with per-user Row Level Security (every table + the
//   kineta-media bucket only let a signed-in user touch their own rows/files);
// - the Spotify Client ID is a public PKCE client id (no secret exists for it).
// Real secrets (the Groq API key, the Supabase secret key) never live in the app: Groq is called through the
// `kineta-ai` Edge Function, which holds the key as a server-side secret.
export const CONFIG = {
  supabaseUrl: 'https://eafcuwjfhsbpkcopmnch.supabase.co',
  supabaseKey: 'sb_publishable_ci7heMTGTgdTAVVoaPumrQ_hCwaXASh',
  aiFunction: 'kineta-ai',
  mediaBucket: 'kineta-media',
  // Kineta's Spotify app (developer.spotify.com, redirect http://127.0.0.1:43827/callback). Empty = not set up yet.
  spotifyClientId: '35febf7eca5442cdad6e42e9015f881a'
}
