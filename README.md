# ReelDrill

**Can you recover a film after losing the editing laptop?** A cloud folder can contain every familiar filename and still be missing the soundtrack. ReelDrill rehearses the recovery from a trusted cut list in a fresh workspace.

![Fireworks over the sea link from Midnight in Mumbai](public/1.jpg)

[Watch the 51-second walkthrough](demo/ReelDrill-Demo.mp4) · [Download the interactive replay](demo/index.html) · [Pass report](demo/rescue.json) · [Blocked report](demo/lost.json)

Download the HTML file and open it in a browser for an offline replay of four recorded runs. The live studio runs fresh checks. All sample artwork, animation and synthesized firework effects were created for this project. No personal footage is included.

## Run the live studio

Install Node.js 20 or newer and FFmpeg with ffprobe, libx264 and AAC. On a Mac with Homebrew you can use `brew install node ffmpeg`. For custom locations, export FFMPEG and FFPROBE as absolute executable paths.

```sh
npm test
npm start
```

Open http://127.0.0.1:4178. The server has no production npm dependencies. Select **Run recovery drill**, then **Hear the burst** at 00:04. Inspect the second row to compare hashes. Download the report before starting another drill. A new run never modifies the originals.

| Scenario | Evidence | Expected outcome |
| --- | --- | --- |
| Lost clip + missing audio | A silent copy has the right picture. A third file is absent. Two renamed backups match. | 3/3, export |
| No audio backup | Withhold the only exact middle clip | 2/3, block |
| Corrupted file + two gaps | Truncate the first working copy, then recover the other two | 2/3, block |
| Intact archive | Supply all three valid files under the expected names | 3/3, export without search |

## Agent decisions

1. Probe and fully decode primary clips. Compare each to an independently stored SHA-256 record.
2. Plan the search from observed gaps. The optional model sees clip indices and issue categories only. A validated permutation determines which original to seek first. Model text cannot approve a clip or supply executable commands.
3. Search alternate names, reuse checked files by digest, and hold any unresolved clip. A visually identical but silent file fails.
4. When every original matches, normalize each segment, assemble a 960×540 H.264/AAC preview, decode the complete result and check duration and audio stream presence. Stream progress to the studio. Keep the latest 16 report IDs during the process lifetime.

The default planner uses evidence rules. To enable AI, run a trusted local OpenAI-compatible chat endpoint and start the app with:

```sh
PLANNER_URL=http://127.0.0.1:18810/v1/chat/completions npm start
```

The recorded drills used a local model via llama-server. For a compatible GGUF model you already have, one example is `llama-server -m /path/to/model.gguf --host 127.0.0.1 --port 18810 --reasoning off -c 2048`. Check the Agent log for the planner actually used. A malformed plan or timeout switches to evidence rules. The model is optional and weights are excluded.

## Try your own footage privately

Use trusted, short local MP4 files. Name the original clips in the desired alphabetical order, for example 01.mp4, 02.mp4. Record the manifest while all originals are healthy. Keep that manifest separate. Create two backup directories under backups called primary and other. Alternate copies may be renamed.

```sh
node tools/drill.mjs record ./originals ./cut.json
node tools/drill.mjs check ./cut.json ./backups ./preview.mp4
```

Use a fresh output filename each time. The second command writes preview.mp4.json and exits 2 for unresolved clips. This CLI uses no injected failures. Leave model settings unset for local-only processing. The studio's web interface is dedicated to the sample film.

## Fly.io Sprite and Box

This is a deployment path. The included demo and reports were recorded locally. A real Sprite run with a connected Box account is still required to demonstrate the integration. The Box preflight stops on failure and the deployment bundle omits local archive media.

1. Use a dedicated Sprite and a Fly organization with available compute. Sign in with `fly auth login`. Set ORG and NAME to your organization and new Sprite name. Create the Sprite with `fly sprites create -o "$ORG" "$NAME" --skip-console`. Use the Fly dashboard to connect Box and grant access to this Sprite. Use the narrowest available permissions and only sample data.
2. In a dedicated Box account or sandbox, upload the two files in archive/primary to one empty folder and the two in archive/other to another. Preserve names and bytes. Export BOX_PRIMARY_ID and BOX_OTHER_ID as the two numeric folder IDs. Keep credentials out of the repo.
3. Make sure the Sprite has Node 20+, ffmpeg and ffprobe. If needed, install FFmpeg in the Linux Sprite with `sudo apt-get update && sudo apt-get install -y ffmpeg`. The deploy script expects a writable /home/sprite and a new, unused HTTP service. Optionally connect OpenRouter and export OPENROUTER_MODEL with a model available to your account. Check costs first.
4. Run `bash tools/deploy.sh` from this folder with the four variables exported. Set FLY_BIN=flyctl if needed. It discovers the Box gateway via sprite-env, reads the demo files, requires a successful recovery and a correctly blocked drill, and registers the HTTP service only on success. It leaves URL visibility unchanged.
5. Check the Sprite URL and agent log, confirm Box connector appears, and download a fresh report. A connector failure never silently uses local files. Test the live service before sharing it. An existing public Sprite remains public, so start with a private one.

## Limits and reproducibility

The preview verifies the selected clips and simple concatenation. It cannot certify an editor project, fonts, transitions, silent samples inside an existing audio track, or future cloud availability. A re-encode fails exact verification by design. Keep independent redundant backups. The local CLI supports up to 30 short clips, reads files into memory and limits each media command to 60 seconds. Use dedicated demo folders under 100 entries. The Box adapter allowlists sample names and caps each download at 20 MB. Do not expose personal media through this prototype.

To rebuild just the sample fixture on a disposable checkout, run `npm install` then `npm run media`. This replaces the sample clips, hashes and thumbnails. The viewing copy and offline replay are separately packaged examples. The web server does not feed them into the recovery engine.
