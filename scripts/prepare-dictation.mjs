// Package the pinned open English model at build time. Students only fetch same-origin files.
import { createHash } from "node:crypto";
import { createWriteStream } from "node:fs";
import { copyFile, mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { pipeline } from "node:stream/promises";
import { createGzip } from "node:zlib";
import { unzipSync } from "fflate";
import { pack } from "tar-stream";

const name = "vosk-model-small-en-us-0.15";
const url = "https://alphacephei.com/vosk/models/" + name + ".zip";
const sha = "30f26242c4eb449f948e42cb302dd7a686cb29a3423a8367f99ff41780942498";
const cache = "node_modules/.cache/recruvia";
const out = "public/dictation";
const archive = out + "/" + name + ".tar.gz";

async function modelZip() {
    const valid = bytes => bytes && createHash("sha256").update(bytes).digest("hex") === sha;
    const cached = await readFile(cache + "/" + name + ".zip").catch(() => null);
    if (valid(cached)) return cached;
    for (let attempt = 1; attempt <= 3; attempt++) {
        try {
            const res = await fetch(url, { signal: AbortSignal.timeout(90000) });
            if (!res.ok) throw new Error("Model download returned " + res.status);
            const bytes = new Uint8Array(await res.arrayBuffer());
            if (!valid(bytes)) throw new Error("Speech model checksum mismatch");
            await writeFile(cache + "/" + name + ".zip", bytes);
            return bytes;
        } catch (error) {
            if (attempt === 3) throw error;
        }
    }
}

await mkdir(out, { recursive: true });
await mkdir(cache, { recursive: true });
await copyFile("node_modules/vosk-browser/dist/vosk.js", out + "/vosk-0.0.8.js");
const license = await readFile("node_modules/pdfjs-dist/LICENSE", "utf8");
const uuid = await readFile("node_modules/uuid/LICENSE.md", "utf8");
await writeFile(out + "/NOTICE.txt", [
    "vosk-browser 0.0.8 by Ciaran O'Reilly · https://github.com/ccoreilly/vosk-browser",
    "Vosk API and English model by Alpha Cephei · " + url,
    "The model is repackaged as a gzip-compressed tar archive. Apache License 2.0.",
    license, uuid,
].join("\n"));
const files = unzipSync(await modelZip());
const tar = pack();
const writing = pipeline(tar, createGzip({ level: 4 }), createWriteStream(archive + ".part"));
for (const [path, contents] of Object.entries(files)) {
    if (!path.startsWith(name + "/") || path.includes("..")) throw new Error("Unexpected speech model path");
    const header = { name: "model/" + path.slice(name.length + 1), mtime: new Date("2024-01-01") };
    if (path.endsWith("/")) tar.entry({ ...header, type: "directory", mode: 0o755 });
    else tar.entry(header, Buffer.from(contents));
}
tar.finalize();
await writing;
await rename(archive + ".part", archive);
console.log("Local dictation assets prepared.");
