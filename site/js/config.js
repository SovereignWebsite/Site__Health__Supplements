// The site's Google Web client "health-supplements", in project sovereign-web-platform, created by Dinis on 13 Dec 2026
// about 19:30Z (Site__Agent__GCP 4e7b09a); its only origin is https://supplements.health.sovereignweb.site.
// signInOpen stays false until cl-1.google.dev and cl-1.security.semgrep have passed the site and a person's first
// sign-in has passed with this client; until then sign-in works only for the first-sign-in check at /supplements/?check=1.
export const config = Object.freeze({
  clientId: '374618197906-7l0qf7vt267ekdps87d18rh380somqfg.apps.googleusercontent.com',
  signInOpen: false,
  // Keep the sign-in in this tab across a reload, sealed, for at most the token's hour (G17 v0.9.0 persist 'tab').
  // Dinis, 14 Dec 2026 ~00:35Z, in cl-1.health.conductor's session (its decisions.md, f768ac6): "yes, keep sign-in
  // across reloads on all sites".
  staySignedIn: true,
});
