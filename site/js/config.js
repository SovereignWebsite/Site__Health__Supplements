// The site's Google Web client "health-supplements", in project sovereign-web-platform, created by Dinis on 13 Dec 2026
// about 19:30Z (Site__Agent__GCP 4e7b09a); its only origin is https://supplements.health.sovereignweb.site.
// signInOpen stays false until cl-1.google.dev and cl-1.security.semgrep have passed the site and a person's first
// sign-in has passed with this client; until then sign-in works only for the first-sign-in check at /supplements/?check=1.
export const config = Object.freeze({
  clientId: '374618197906-7l0qf7vt267ekdps87d18rh380somqfg.apps.googleusercontent.com',
  signInOpen: false,
  // Keep the sign-in in this browser, sealed, for at most the token's hour (G17 v0.10.0 persist 'device').
  // Dinis, 14 Dec 2026, in cl-1.health.conductor's session (its decisions.md): ~00:35Z "yes, keep sign-in across
  // reloads on all sites" (f768ac6); ~01:43Z "Keep it in local storage, I think" (2b3cdbf).
  staySignedIn: true,
});
