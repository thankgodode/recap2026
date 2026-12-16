# 2026 Recap

Create a vertical year-in-review video from your own lineup of memories. Editing runs on the device. **Export in background** sends the selected media to the video export server.

## Run locally

Use Node.js 24 and npm. Install Chrome or Chromium on the computer rendering the videos.

```bash
npm ci
npm run build:backend
npm run serve
```

Open the local address printed by the server. The combined local preview and renderer build is in `dist-backend/`. `npm run dev` provides an editing preview. Run `npm test` to check the public API’s access rules and upload limit per client.

## Separate frontend and API hosts

Serve the static site at `https://hornbil.xyz` and the export API at `https://api.hornbil.xyz`. The browser sends uploads directly to the API.

### Frontend on Vercel or a static host

Set `VITE_EXPORT_API_ORIGIN=https://api.hornbil.xyz` in the frontend host’s build environment. Use `npm run build` and publish `dist/`. The Vercel configuration handles direct visits to `/create`. On another static host, configure `/create` to serve `index.html`. The static build excludes the private renderer page.

### Export API on Oracle

On the VM, use Node.js 24 and install Chrome or Chromium for the VM’s architecture. Run these commands as a non-root user from a copy of the project.

```bash
npm ci
npm run build:backend
npm run serve -- --public-origin https://api.hornbil.xyz --frontend-origin https://hornbil.xyz
```

Caddy uses [deploy/Caddyfile](deploy/Caddyfile) to serve HTTPS on `api.hornbil.xyz` and forward `/api/exports` to `127.0.0.1:5175`. The renderer listens at `127.0.0.1:5173`. Keep both Node ports private. When deploying, point `api.hornbil.xyz` directly at the VM and allow public traffic on ports 80 and 443 so Caddy can obtain and renew the certificate. Keep the API’s DNS record unproxied if using Cloudflare DNS, so Caddy can see each client’s IP.

The API allows the exact origin supplied as `--frontend-origin`. Set it to the actual frontend origin if testing with a Vercel preview domain. Caddy supplies the client IP from its connection. Each IP can start up to three uploads in ten minutes. The limit applies to new upload attempts. Status checks and downloads remain available during the limit.

## Make a recap

1. Choose **Start my recap**, or open **Try an example** to tap through a demo and choose **Make my recap** when you reach its cover.
2. Open **Memories** and choose **Use this story** to start with a chapter title, a quiet win, a screenshot with a story, and a note to 2027. You can also add your own memories and reorder the lineup. Regular portrait photos fill the frame. Square, wide, and very tall photos fit over a blurred backdrop. Use **Fit screenshot** to fit a screenshot manually or **Play clip** to check the video segment that will be used.
3. After your first photo or caption, choose **Reveal my 2026** to see it right away or **Add another memory** to keep going. You can also start the reveal from **Memories**. Tap through your filled memories, then choose one for a portrait cover. **Share cover** uses the phone’s share menu on supported browsers. You can also download the cover as a PNG.
4. Open **Review** to choose a color look and an effect. The default **Highlight reel** opens with a short year card and adds a quick accent at each cut. With two or more photos or screenshots, a mosaic zooms into one memory near the middle of the video. **Slow zoom** adds movement to photos, and **Light leak** adds a soft glow. **Easy Going** is selected by default. Open **Browse soundtracks** to listen to the bundled tracks, upload an MP3, M4A, or WAV under 30 MB, or choose **No music**. The choice carries through to the reveal, video preview, and exported MP4. Bundled tracks loop for longer recaps, and the export fades the music out. If playback needs a tap, choose **Play with sound**. See the [soundtrack credits](public/soundtracks/credits.md) for sources and licenses.
5. Choose **Export in background**. When the video is ready, use **Download background MP4** to save it. You can attach the downloaded video from WhatsApp’s Updates tab or in the X post composer.

## Background export

Leave the hosting computer awake while it renders.

For phone testing on the same network, add `--lan YOUR_WIFI_IP --lan-port 5174` to the serve command and open that address from the phone.

Sharing the PNG cover directly from a phone requires HTTPS and a browser that supports Web Share. To use HTTPS on the private Wi-Fi preview, supply a certificate trusted by the phone with the private Wi-Fi IP in its subject alternative names. Then open `https://YOUR_WIFI_IP:5174`.

```bash
npm run serve -- --lan YOUR_WIFI_IP --lan-port 5174 --lan-cert /path/to/cert.pem --lan-key /path/to/key.pem
```

Once the upload finishes, you can switch apps or lock your phone. Open **Background export** at the top of the same browser to find the MP4. The host keeps completed files for up to one hour and can discard the oldest result sooner when its 12-job history fills.

The prototype uses up to the first 30 seconds of one uploaded clip. A recap with a 30-second clip and two photos is 40 seconds long. Three photo memories run for 15 seconds, and longer lineups allow at least three seconds per memory. The export is a 720 × 1280 H.264 MP4 with captions and optional AAC background music. The original clip audio is muted. Drafts live during the editor session.

## Project layout

- `src/memories.ts` defines prompt choices, visual presets, and the example.
- `src/Editor.tsx` handles memory inputs with TanStack Form. TanStack Router handles navigation and browser history.
- `src/MemoriesBoard.tsx` shows the memory lineup and prompt ideas.
- `src/Reveal.tsx` presents the tap-through story and the cover made by `src/recapCover.ts`.
- `src/Review.tsx` handles preview, export progress, and downloading the result.
- `src/video.ts` renders frames to Canvas. The review uses it to preview the video and the background renderer uses it to encode the MP4.
- `server/serve.mjs` runs the private renderer and the optional loopback API listener behind Caddy.

The sample images in `public/demo/` were generated for this prototype.
