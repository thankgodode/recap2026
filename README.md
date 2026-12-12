# 2026 Recap

Create a vertical year-in-review video from your own lineup of memories. Editing and **Export MP4** run on the device. **Export in background** sends the selected media to the computer hosting the app.

## Run locally

Use Node.js 24 and npm.

```bash
npm ci
npm run dev
```

Open the local address printed by Vite. To type-check and assemble a static production build, run `npm run build`. The build output is in `dist/`. Configure your static host to serve `index.html` for app routes such as `/create` when deploying.

## Make a recap

1. Choose **Start my recap**, or open **Try an example** to tap through a demo and choose **Make my recap** when you reach its cover.
2. Open **Memories** and choose **Use this story** to start with a chapter title, a quiet win, a screenshot with a story, and a note to 2027. You can also add your own memories and reorder the lineup. Regular portrait photos fill the frame. Square, wide, and very tall photos fit over a blurred backdrop. Use **Fit screenshot** to fit a screenshot manually or **Play clip** to check the video segment that will be used.
3. After your first photo or caption, choose **Reveal my 2026** to see it right away or **Add another memory** to keep going. You can also start the reveal from **Memories**. Tap through your filled memories, then choose one for a portrait cover. **Share cover** uses the phone’s share menu on supported browsers. You can also download the cover as a PNG.
4. Open **Review** to choose a color look and an effect. **Slow zoom** adds movement to photos, and **Light leak** adds a soft glow. **Easy Going** is selected by default. Open **Browse soundtracks** to listen to the bundled tracks, upload an MP3, M4A, or WAV under 30 MB, or choose **No music**. The choice carries through to the reveal, video preview, and both export modes. Bundled tracks loop for longer recaps, and the export fades the music out. If playback needs a tap, choose **Play with sound**. See the [soundtrack credits](public/soundtracks/credits.md) for sources and licenses.
5. After the export finishes, tap **Share video** to send the MP4 to your phone’s share menu. Choose WhatsApp or X if it appears, then finish posting in that app. If the share menu or a destination is unavailable, choose **Download MP4** and attach it from WhatsApp’s Updates tab or in the X post composer.

## Background export

Run the app on a computer with Chrome or Chromium installed and leave that computer awake while it renders.

```bash
npm run build
npm run serve -- --host 127.0.0.1 --port 5173
```

For phone testing on the same network, add `--lan YOUR_WIFI_IP --lan-port 5174` to the serve command and open that address from the phone.

Direct file sharing on a phone requires HTTPS and a browser that supports Web Share. To use HTTPS on the private Wi-Fi preview, supply a certificate trusted by the phone with the private Wi-Fi IP in its subject alternative names. Then open `https://YOUR_WIFI_IP:5174`.

```bash
npm run serve -- --lan YOUR_WIFI_IP --lan-port 5174 --lan-cert /path/to/cert.pem --lan-key /path/to/key.pem
```

Select **Export in background**. Once the upload finishes, you can switch apps or lock your phone. Open **Background export** at the top of the same browser to find the MP4. The host keeps completed files for up to one hour. On-device export pauses when the browser suspends the tab.

The prototype uses up to the first 30 seconds of one uploaded clip. A recap with a 30-second clip and two photos is 40 seconds long. Three photo memories run for 15 seconds, and longer lineups allow at least three seconds per memory. The export is a 720 × 1280 H.264 MP4 with captions and optional AAC background music. The original clip audio is muted. Drafts live during the editor session.

## Project layout

- `src/memories.ts` defines prompt choices, visual presets, and the example.
- `src/Editor.tsx` handles memory inputs with TanStack Form. TanStack Router handles navigation and browser history.
- `src/MemoriesBoard.tsx` shows the memory lineup and prompt ideas.
- `src/Reveal.tsx` presents the tap-through story and the cover made by `src/recapCover.ts`.
- `src/Review.tsx` handles preview, generation progress, and saving or sharing the result.
- `src/video.ts` renders frames to Canvas and encodes the MP4 locally. The review and export use the same renderer.
- `server/serve.mjs` runs the local background export host.

The sample images in `public/demo/` were generated for this prototype.
