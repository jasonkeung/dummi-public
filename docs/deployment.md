# Coolify deployment

Create two new Coolify applications for this repository on `main`. Keep the
existing applications and routes on the server. Start with fresh hostnames so
that both deployments can be verified independently.

| Application | Build strategy | Base directory | Dockerfile | Port | Health path |
| --- | --- | --- | --- | --- | --- |
| Web | Dockerfile | `/` | `/projects/site/web/Dockerfile` | 80 | `/healthz` |
| API | Dockerfile | `/projects/media/backend` | `/Dockerfile` | 8000 | `/health` |

Configure these watch paths for the web application:

```text
projects/site/web/**
packages/design-system/**
package.json
package-lock.json
.npmrc
```

The API application watches `projects/media/backend/**`. Use a GitHub App
source with access to this repository for automatic deployment. Keep
deployments manual until the initial smoke tests pass, then enable Deploy on
push on each resource. GitHub's protected `main` and required CI check gate
updates before the push reaches Coolify.

## Configuration and smoke checks

The web image serves Games and the Design Field Guide without a backend.
Set the following browser-visible build arguments to enable the Media and
signed-in Games features:

- `VITE_API_URL` is the new API's HTTPS origin, without a trailing slash.
- `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY` are the Supabase project URL
  and its browser-safe publishable key.

Set the API's environment at runtime. Use
[its environment template](../projects/media/backend/.env.example) for the
required names (`DATABASE_URL` for the Coolify PostgreSQL instance, `SUPABASE_URL`
plus `SUPABASE_JWT_SECRET` or `SUPABASE_ANON_KEY` for Auth JWT verification).
Set `MEDIA_WEB_ORIGINS` to the new web origin. Apply
[standalone_schema.sql](../projects/media/backend/migrations/standalone_schema.sql)
to the PostgreSQL database, configure the OAuth return URL in Supabase Auth, and
configure the scoped R2 bucket before enabling Media. Keep API service credentials
out of build arguments.

Request the web root, `/games/wordle`, `/design`, `/media`, the Media manifest,
and both health endpoints. Verify sign-in and one synthetic game history write
and Media catalog read. The background Media worker uses `DATABASE_URL` (on the
same `coolify` Docker network as PostgreSQL) and is configured and deployed
separately after Media storage and the job schema are ready.

## Canonical Media cutover

Keep public Media at `https://drive.jasonkeung.com/`. The app selects the
root Media route only on that hostname; preserve the original host when
proxying it. The apex site points users to Drive, and localhost and temporary
test hostnames still use `/media`. The Drive proxy must serve `/` and
`/assets/*`, including `/assets/manifest-media-drive.json` and
`/assets/media-icon.svg`. The Drive manifest starts at and is scoped to `/`.

Before switching traffic, allow `https://drive.jasonkeung.com/` as a web
OAuth return URL and include `https://drive.jasonkeung.com` in
`MEDIA_WEB_ORIGINS`. The macOS app uses the same Drive origin, the verified
HTTPS API origin, and its separate `com.jasonkeung.dummimedia://auth/callback`
redirect. Leave the existing production route in place until the replacement
deployment and its configuration are verified.
