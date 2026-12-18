# Decisions and gotchas

Fork-specific divergences from upstream PsiTransfer, plus workarounds that look wrong until you know why.

## Fork maintenance

Upstream changes from `psi-4ward/psitransfer` must be reviewed and cherry-picked manually. Do not blindly `git merge upstream/master`. The upstream `.github/workflows/` files are not used; they reference the original author's GHCR and Docker Hub accounts and can be deleted or replaced.

## Admin auth: unified with multi-downloader

The admin auth stack is deliberately identical to multi-downloader's admin: the routes (`admin/login`, `admin/oidc/login`, `admin/oidc/callback`, `admin/logout`), the oauth.json schema (`enabled`, `discovery_url`, `client_id`, `client_secret`, `session_lifetime_days`, `external_url`, `password_login`, `admin_username`, `admin_password_hash`, `must_change_password`), the Authentication settings UI semantics (secret write-only, restart-required banner, `AUTH_RESET=1` as the lockout hatch, generated first-launch credentials printed to the container output, at-least-one-method validation, password login only disableable while OIDC is running), the enable rule (at least one usable method), and the login page layout. Change one, change both.

OIDC is configured from the admin panel and stored in `oauth.json` in the upload dir; `lib/oidc.js` reads it once at startup, so a restart applies changes. The flow is hand-rolled on global fetch (discovery, PKCE S256, state check; no new dependency), ported from social-downloader's authlib implementation. The ID token signature is not re-verified: it arrives over the client-authenticated token-endpoint TLS channel. IdP front-channel logout was dropped on purpose.

The upstream `adminPass` key in config.js is dead: nothing reads it anymore, admin access is oauth.json-based.

## Activity log and audit log

Admin activity events (upload, download, archive, expired, deleted, each with client IP and user agent where a request is involved) are appended to `.activity.jsonl` in the upload dir, capped to the newest 1000 entries at startup. Events flow through the existing eventBus; a new event type just needs an `eventBus.on` subscription in `lib/endpoints.js` and a verb/icon entry in `Admin.vue`.

The per-share download history in the admin share modal is not stored separately: it filters the activity log by sid client-side, so it reaches back at most 1000 events across all shares. If long-term per-share history ever matters, persist download records in the share metadata instead.

The audit log (`.audit.jsonl`, same mechanics via the shared `lib/jsonlLog.js` factory) is deliberately a separate file so bulk share traffic can never push security events out of the cap. Entries carry actor, client IP and user agent via the `audit(req, type, data)` helper in `lib/endpoints.js`; startup events (AUTH_RESET, credential generation) have no request and log without them. Settings changes log changed field names only, never values: the client secret and password must not land in the log. A new audit event type needs the `audit()` call, plus a text/icon entry (and optionally a tint class) in `Admin.vue`. The portable implementation guide is `admin-audit-logging.md` in the claude-files repo.

## End-to-end encrypted shares

Optional per share, toggled next to the password field. Everything happens in the browser (`app/src/common/crypto.js`); the backend has no encryption code and stores whatever bytes tus delivers.

The password never reaches the server. PBKDF2 (600k iterations, SHA-256, salt = share id) yields 64 bytes: the first half is the AES-GCM key, the second half (hex) is sent where the password used to go and the server argon2-hashes it like any password. This applies to every new share, encrypted or not. Shares uploaded before this change stored a hash of the raw password, so the download page retries a 401 once with the raw password; that fallback can be removed once no such shares remain (retention caps them at 8 weeks).

Files are encrypted in 5,000,000 byte chunks, each growing by the 16 byte GCM tag; nonce = 8 random bytes per file (`iv` in the metadata) + big-endian chunk index. Deterministic nonces make re-encrypting a chunk reproduce the same bytes, which is what lets a resumed tus upload ask for an arbitrary byte range. Stored sizes are therefore ciphertext sizes; the download page converts back.

Downloads cannot be plain links: the page fetches the ciphertext in one streaming request (not Range requests, because one-time files are deleted when the first response finishes), decrypts chunk by chunk and hands the bytes to `public/assets/sw.js`, a service worker that answers a fake URL under `assets/sw/` with a streamed attachment response. The worker only needs scope over that fake URL, which the existing `/assets` static mount provides; it never controls the page. Chunks move over a MessageChannel with one `pull` per chunk, so a slow disk throttles the fetch instead of filling memory. Service workers require HTTPS or localhost.

The server can only serve ciphertext, so archive download, preview and the copy-link button are hidden for encrypted shares, and admin downloads of such files yield ciphertext (the share carries an `e2e` badge). File names, sizes and comments stay plaintext.

## Visual design comes from the design bible

The UI follows the archivists-instrument style from the private design-bible repo (`styles/archivists-instrument`), extracted from social-downloader. `public/assets/styles.css` opens with that style's token sheet copied in verbatim (only the font paths differ); never hardcode a color, radius, shadow, or duration that has a token there, and check the style folder's checklist.md before calling a UI change done. The JetBrains Mono woff2 files in `public/assets/fonts/` are copies of social-downloader's vendored fonts (OFL licensed, license file alongside). The login page keeps its multi-downloader-identical layout; only the surface styling changed.

The style's global reset zeroes every margin, so vertical rhythm comes only from `gap` on layout containers: the page wrappers (`.upload-app` etc., grid, 24px), the upload columns (`.col-sm-7`/`.col-sm-5`, flex column, 16px) and `.panel-body` (flex column, 14px). Anything not a direct child of one of these stacks with zero space. In Vue templates this bites conditional wrappers: a plain `div(v-if=...)` between the page grid and its sections swallows the gap, so such wrappers must restate the grid (see `.upload-main`). Elements written against Bootstrap margins (`.form-group`, error paragraphs) only have margins where a rule in styles.css grants them.

## Frontend cache busting

Vite emits the bundle as `[name]-[hash].js` files plus `.vite/manifest.json` in `public/app/`. `viteAssets()` in `lib/endpoints.js` resolves each entry's real file name (and its CSS, including CSS pulled in by imported chunks) from that manifest; `pugVars.assets` is a getter, so every render re-checks the manifest mtime and a rebuild lands without a backend restart. Without a manifest the un-hashed names are used as a fallback so an unbuilt checkout still serves whatever bundle it has.

Cache headers follow from the names: only files matching the hashed pattern get `immutable, max-age=1y` (a regex guard in the static mount, so the fallback names can never get pinned in a cache). `public/assets/` is not part of the Vite build; it gets `max-age=7d` and the references to `styles.css` and the favicons in `head.pug` carry `?v=appVersion`, which changes every Docker build (`BUILD_VERSION`), so edits there show up on the next deploy. The font files are the only unbusted assets; they are content that never changes, and worst case they lag 7 days.

Entry CSS must be linked from the manifest in each pug shell (`each css in assets.<page>.css`). Vue `<style>` blocks compile into these files and are NOT loaded by the entry script; before the manifest wiring, `upload.css` was emitted but never linked and component styles silently missed production while the Vite dev server injected them locally.

## Client IPs behind Caddy

`req.ip` is the Docker network address unless `PSITRANSFER_TRUST_PROXY` is set. The value is passed to Express `trust proxy` as a string, so use proxy-addr values like `uniquelocal` (private subnets, set in docker-compose.yml), not `1` or `true`.

## Bucket lock metadata key: `buckedLocked`

The lock flag is stored as `buckedLocked` (upstream misspelling of "bucketLocked") in each file's `.json` metadata on disk. Do not rename it; existing stored files would silently lose their lock. Both `lib/db.js` and the resume check in `lib/endpoints.js` read this exact key.

## SID alphabet

Share link IDs use a custom 30-char alphabet (`abcdefghjkmnpqrstvwxyz23456789`) rather than hex, to avoid visually ambiguous characters (0/o, 1/i/l). Defined in `app/src/common/shareCode.js` (shared with the code boxes), generated in `app/src/Upload/store/upload.js`. Server-side validation (`lib/utils.js` `isSafeBucketFid`) does not restrict the character set beyond safe-basename checks, so no server change was needed.

## Share codes: uppercase on screen, lowercase on disk

The share code is the sid itself; there is no separate code. Generated sids are lowercase and the share directories on disk are named by them. The UI only displays codes in capitals (CSS `text-transform`, in both the entry boxes and the read-only display) and lowercases a code before using it. The SID alphabet has no o/0, i/l/1 or u, so the capitals have no look-alikes.

URLs are case-insensitive through one backend rule: `GET /:sid` redirects to the lowercase sid when the exact sid is unknown but the lowercase one exists. Nothing else on the server knows about case. The `.json`, `/files/` and archive routes still need the exact sid; every link the app generates is lowercase, so only hand-typed URLs reach the redirect.

The "Open a share" panel checks a code with `GET /<code>.json` before navigating: 200 means an open share, 401 a password-protected one, 404 no share. It is placed outside the upload-password gate so someone without upload rights can still open a share.

The entry boxes are Reka UI's `PinInput` (`app/src/common/ShareCode.vue`). Two things are deliberate: `otp` mode is off, because it sets `autocomplete="one-time-code"` and phones would offer SMS codes; and a capture-phase paste handler runs before Reka's own, because Reka spreads the first N pasted characters across the boxes and a pasted share link would become `https:/`. `extractCode()` in `common/shareCode.js` takes the last path segment instead.

The boxes assume generated codes: `SID_LENGTH` (7) boxes. Upstream's `?sid=` parameter on the upload page can still create a share with any id, which the read-only display handles but the entry boxes cannot take, and an id with capitals would not be found by the lowercasing lookup.

## Vue 3 migration

Upgraded from Vue 2 + Webpack to Vue 3 + Vite. What that changed:

- Vue filters were removed in Vue 3; the date formatting the Admin page used them for is now a component method in Admin.vue
- The `$root` pattern still works: all components access translations via `this.$root.lang` and config state via `this.$root.configFetched`, since `$root` refers to the root component instance
- `Vue.set()` and `this.$set()` are gone; Vue 3 makes all objects reactive via Proxy, so direct assignment (`this.obj[key] = val`) is reactive
- Icon names follow the `oh-vue-icons` convention: solid icons prefixed `fa-` (`name="fa-check"`), regular icons prefixed `fa-reg-` (`name="fa-reg-file"`). Registration happens in `app/src/icons.js`
- vue-awesome's `spin=""` / `:spin="true"` becomes `animation="spin"` in oh-vue-icons
- The deprecated `slot="name"` attribute is replaced with `v-slot:name` on `<template>` (affects PreviewModal.vue)

## `:disabled` on `<a>` elements

Vue 3 only treats `disabled` as a boolean attribute on form elements. On `<a>` tags, `:disabled="false"` sets the attribute to the string `"false"` rather than removing it. The CSS rule uses `[disabled="true"]` (not `[disabled]`) so it only applies when the value is explicitly true.

## Frontend build output and lock file

`public/app/` is gitignored; the Docker build always compiles it fresh. For local backend dev (`npm run dev`), either run `cd app && npm run dev` for the proxied Vite dev server, or run `cd app && npm run build` first.

After changing `app/package.json`, run `cd app && npm install` to regenerate `app/package-lock.json` before building the Docker image; the Dockerfile uses `npm ci`.

## archiver is ESM-only

archiver 8 ships as an ES module with no CommonJS build, and the backend is CommonJS. `require('archiver')` works only because Node 22.12+ can `require()` an ES module that has no top-level await; if a future archiver adds one, the require throws at startup. Version 8 also dropped the `archiver('zip')` factory, so the code uses `new ZipArchive()`.

## minimatch override

`package.json` overrides `minimatch` to `latest`. archiver pulls it in through readdir-glob, which pins an older range with known DoS advisories. Only `archive.glob()` and `archive.directory()` reach that code and nyshare uses neither, so forcing the newer major is safe; readdir-glob only uses the `Minimatch` class, which the newer version still exports. npm only applies a changed override when it re-resolves the package: run `npm update minimatch` after touching it. Drop the override once readdir-glob catches up.

## Known constraints

- "Download all as ZIP" does not support resuming
