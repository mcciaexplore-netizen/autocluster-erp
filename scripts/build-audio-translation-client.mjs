// Builds the Audio Translation browser bundle: public/audio-translation-app/app.js (+ compress-audio.js,
// the storage layer's browser upload and mediabunny) into public/audio-translation-app/app.bundle.js.
// Same esbuild settings as the original app's scripts/build-client.js. The built file is committed, as it was
// in the original, so nothing needs to run before `next dev` or `next build`. Rebuild after editing app.js:
//   npm run audio:build
import path from "node:path";
import { build } from "esbuild";

const root = path.dirname(import.meta.dirname);
const dir = path.join(root, "public", "audio-translation-app");

await build({
  absWorkingDir: root,
  entryPoints: [path.join(dir, "app.js")],
  bundle: true,
  platform: "browser",
  format: "iife",
  outfile: path.join(dir, "app.bundle.js"),
});
console.log("Wrote public/audio-translation-app/app.bundle.js");
