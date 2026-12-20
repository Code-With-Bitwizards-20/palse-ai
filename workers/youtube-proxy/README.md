# Free YouTube CORS proxy Worker

A small, stateless Cloudflare Worker. It adds CORS headers and forwards
requests from the browser to YouTube and `googlevideo.com`. It is not an
application backend. It needs no API key and fits in Cloudflare's free tier.

## Deploy in three commands

```sh
npm i -g wrangler
wrangler login
cd workers/youtube-proxy && wrangler deploy
```

Wrangler prints the Worker URL, for example
`https://youtube-proxy.your-subdomain.workers.dev`.

## Use it

Set the URL in Vercel as `NEXT_PUBLIC_YOUTUBE_PROXY_URL`, or paste it in the
Studio CORS Proxy field. The Worker accepts:

- `GET /?url=<encoded-target>`
- `POST /?url=<encoded-target>`
- `OPTIONS /` with status 204
- The `@project516/yt-dlp-wasm` protocol (`X-Ytdlp-Headers` request header and
  `X-Ytdlp-Status`, `X-Ytdlp-Reason`, `X-Ytdlp-Response-Headers` response
  headers), used by the in-browser extractor.

For YouTube targets the Worker restores `Origin: https://www.youtube.com` and
`Referer: https://www.youtube.com/`. The `x-yt-origin` and `x-yt-referer`
headers are renamed back to `Origin` and `Referer` if the browser sends them.

## Warning

This is an open proxy. Anyone who knows the URL can use it to fetch other
sites. Keep the URL private if you can, or put Cloudflare rate limiting in
front of it. Cloudflare Workers also use shared datacenter IPs, so YouTube may
sometimes ask for a sign-in check.
