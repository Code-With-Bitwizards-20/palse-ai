# YouTube Resolver Worker

A minimal Cloudflare Worker that forwards `POST /resolve` requests to a keyless,
yt-dlp-compatible extraction API and returns stream URLs as JSON. It stores
nothing and needs no API key.

## Endpoints

- `POST /resolve` with body `{ "url": "https://www.youtube.com/watch?v=..." }`
- `GET /resolve?url=...`
- `OPTIONS` preflight and `Access-Control-Allow-Origin: *` are handled.

## Deploy for free (3 commands)

```bash
cd workers/youtube-resolver
npx wrangler login
npx wrangler deploy
```

After deploying, copy the printed URL (for example
`https://youtube-resolver.<your-subdomain>.workers.dev`) and set it in Vercel as
`YOUTUBE_RESOLVER_URL`. No trailing `/resolve` is needed.

## Optional

Change `PIPED_API_BASE` in `wrangler.toml` if the default public instance is
down or you want to use a different keyless extraction service that returns the
same Piped `/streams/{id}` shape.
