# ctOS

A desktop for your homelab. Every app you run is on one page: open it in a window, see whether it is up, and read its live numbers.

![The ctOS desktop with app icons, a status window and live numbers](docs/desktop.jpg)

It is a small Node server with no dependencies and no build step.

> **It has no login of its own.** Anyone who can open the page sees your app names, their status and these numbers. Keep it on your home network or VPN, or put a login in front of it. Never expose it to the internet as it is.

## Try it

You need Node 22 or newer.

```bash
npm run dev    # http://localhost:3090, with stand-in apps and made-up numbers
npm test
```

## Run it

Copy `example/` to a folder of your own, such as `config/`, and edit `config.json`. Then:

```yaml
services:
  ctos:
    build: .
    network_mode: host # so it can reach apps on 127.0.0.1
    restart: unless-stopped
    volumes:
      - ./config:/config:ro
      - ./secrets:/run/secrets/ctos:ro
      - ctos-data:/data
volumes:
  ctos-data:
```

It listens on `127.0.0.1:3090`, ready for your reverse proxy. The container runs as user 1000, so that user must be able to read both folders.

## Settings

Everything about your homelab lives in the config folder:

| File | Purpose |
| --- | --- |
| `config.json` | Apps, folders and widgets |
| `icons/` | Optional. Your own `.svg` or `.png` icons, used before the bundled ones |
| `widgets/` | Optional. Your own widget types |
| `about.html` | Needed only if `about` is set. The body of your own page |

Main keys in `config.json`:

| Key | Default | Purpose |
| --- | --- | --- |
| `name` | `ctOS` | Name shown on the page |
| `server` | `the server` | What messages call your server |
| `domain` | none | Where your apps live, for example `home.example.com` |
| `search` | DuckDuckGo | Web search address. The words go on the end |
| `about` | none | Title of your own page. Leave it out to hide the page |

`${NAME}` anywhere in the file is replaced by that environment variable, so a private value can stay out of it.

### Apps

```json
{ "id": "mealie", "name": "Mealie", "desc": "Recipes", "icon": "mealie.svg", "probe": "http://127.0.0.1:9925/api/app/about" }
```

`probe` is the address the server checks. Links work out their own address: if you open ctOS at `lab.home.example.com`, Mealie opens at `mealie.home.example.com`. If you open it by IP address, links use `domain`. Set `url` when an app lives somewhere else.

| Optional key | What it does |
| --- | --- |
| `url` | Full address to open |
| `path` | Page to open, if not `/` |
| `folder` | `id` of the folder it goes in |
| `dock` | `true` pins it to the dock |
| `window` | `false` always opens a new tab, `true` always opens a window. Without it, the server reads the app's own frame rules |

Apps that refuse to be framed open in a new tab. ctOS does not work around that rule, because it protects the app.

### Folders

```json
{ "id": "gpu", "name": "AI tools", "desc": "Local models", "optional": true }
```

`optional` is for machines that sleep: their apps show "Off" and never count as down. `note` adds a line of text, and `domain` gives the folder's apps their own domain.

### Widgets

```json
{ "type": "immich", "id": "family", "title": "Family photos", "url": "http://127.0.0.1:2283", "app": "immich" }
```

`id` defaults to the type, so set it when you use a type twice. `app` is the app the card opens, and defaults to `id`. `every` changes how often it loads, in seconds.

Each key is one file in the secrets folder, named `<widget id>_<key>`:

| Type | Shows | Keys | Options |
| --- | --- | --- | --- |
| `speedtest-tracker` | Internet speed | none | `title` |
| `immich` | Photo and video count | `api_key`, with the `server.statistics` permission | `title` |
| `pihole` | Share of DNS blocked | `api_key`, an app password | `title` |
| `beszel` | Memory and storage of one machine | `username`, `password` | `system`, `disk` |

## Write a widget

Add one file to `widgets/` in your config folder. This is a complete one, `widgets/mealie.js`:

```js
export default {
  every: 300, // seconds
  cards: [{ id: 'recipes', title: 'Recipes' }],
  async load({ json, secret }) {
    const headers = { authorization: `Bearer ${await secret('token')}` };
    const { total } = await json('/api/recipes?perPage=1', { headers });
    return { recipes: { value: total, note: 'in the family book' } };
  },
};
```

- **A card can return** `value`, `unit`, `digits`, `note`, `meter` (0 to 100 draws a bar) and `series` (`[[time, value], ...]` draws a chart).
- **`secret(key)`** reads a key. If it is missing, the card says so.
- **`options`** is the widget's entry in `config.json`.
- **`record(name, value)`** remembers a number over time, for apps that only report the latest one.
- **`memory`** keeps things like a sign-in between runs.

If the app stops answering, the card keeps the last good number and says when it is from. Widgets are code that runs on your server, so only add ones you trust.

## Environment

| Variable | Default | Purpose |
| --- | --- | --- |
| `HOST`, `PORT` | `127.0.0.1`, `3090` | Where it listens |
| `CONFIG_DIR` | `/config` | Your settings |
| `SECRETS_DIR` | `/run/secrets/ctos` | One file per key |
| `DATA_FILE` | `/data/history.json` | Recent history. Safe to lose |

Keys stay on the server, and error details go to its log instead of the browser.

## Credits

App icons come from [Dashboard Icons](https://github.com/homarr-labs/dashboard-icons) and [selfh.st icons](https://github.com/selfhst/icons), and belong to their projects. The font is Inter Tight, under the SIL Open Font License (`public/fonts/OFL.txt`).

ctOS is available under the [MIT License](LICENSE).
