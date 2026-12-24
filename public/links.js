/**
 * Builds an app's address for the door you came in by. Opened as
 * <this site>.<anything>, its neighbours are <app>.<anything>, so the same
 * page works at home and away. An app's own `url`, or its folder's `domain`,
 * wins over that.
 */
export function appUrl(app, host, { domain, folders }) {
  if (app.url) return app.url;
  const labels = (host ?? '').toLowerCase().replace(/:\d+$/, '').split('.');
  const named = labels.length >= 3 && labels.every((l) => /^[a-z0-9-]+$/.test(l)) && /[a-z]/.test(labels.at(-1));
  const fixed = folders.find((f) => f.id === app.folder)?.domain;
  return `https://${app.id}.${fixed ?? (named ? labels.slice(1).join('.') : domain)}${app.path}`;
}
