import { appUrl } from '../public/links.js';

export const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);

const page = (title, site, body) => `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title)} · ${esc(site)}</title>
<link rel="stylesheet" href="/page.css">
</head>
<body>
<main>
<h1>${esc(title)}</h1>
${body}
</main>
</body>
</html>
`;

/** Plain list of every link. Works without scripts, for recovery and bookmarks. */
export function mapPage(config, host) {
  const list = (folder) =>
    `<ul class="links">\n${config.apps
      .filter((a) => a.folder === folder)
      .map((a) => `<li><a href="${esc(appUrl(a, host, config))}" target="_top">${esc(a.name)}</a><span>${esc(a.desc)}</span></li>`)
      .join('\n')}\n</ul>`;
  const folders = config.folders.map((f) => `<h2>${esc(f.name)}</h2>\n${f.note ? `<p>${esc(f.note)}</p>\n` : ''}${list(f.id)}`);
  return page('Map', config.name, ['<p>Every link as a plain list, for bookmarks and for when the desktop misbehaves.</p>', '<h2>Apps</h2>', list(null), ...folders].join('\n'));
}

/** The owner's own page. `html` is their about.html, trusted like the rest of their settings. */
export const aboutPage = (config, html) => page(config.about, config.name, html);
