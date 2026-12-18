// 送信経路を合成バイト、端末の変換スタブ、Edge の呼び出し記録だけで検査する。
import assert from "node:assert/strict";
import { runInNewContext } from "node:vm";
import { build } from "esbuild";

const bundle = await build({
  entryPoints: ["src/lib/api.ts"], bundle: true, write: false, format: "iife", globalName: "api",
  plugins: [{ name: "synthetic", setup(b) {
    b.onLoad({ filter: /\/lib\/supabase\.ts$/ }, () => ({ contents: "export const supabase = fakeClient;" }));
  }}],
});
const sent = [];
let submits = 0, conversions = 0, activeUrls = 0, converted;
const context = {
  btoa, crypto, Response,
  fakeClient: { functions: { async invoke(name, { body }) {
    sent.push({ name, body });
    return { data: { draft: { kind: "resume" } }, error: null };
  } } },
  URL: {
    createObjectURL() { activeUrls++; return "blob:synthetic"; },
    revokeObjectURL() { activeUrls--; },
  },
  Image: class {
    naturalWidth = 2;
    naturalHeight = 2;
    async decode() {
      conversions++;
      if (converted === undefined) throw new Error("synthetic decode failure");
    }
  },
  document: { createElement: () => ({
    getContext: () => ({ drawImage() {} }),
    toBlob(callback, type) { callback(type === "image/jpeg" ? converted : null); },
  }) },
};
runInNewContext(bundle.outputFiles[0].text, context);
const file = (type, raw) => new File([Buffer.from(raw, "latin1")], "synthetic.pdf", { type });
const send = f => context.api.extractDocument(async action => { submits++; return action(); }, "resume", f);
async function rejected(f, message = /PDFか画像/) {
  const before = submits;
  await assert.rejects(send(f), message);
  assert.equal(submits, before);
  assert.equal(sent.length, before);
  assert.equal(activeUrls, 0);
}
async function accepted(f, mimeType, raw) {
  const before = submits;
  await send(f);
  assert.equal(activeUrls, 0);
  assert.equal(sent.length, before + 1);
  const { name, body } = sent.at(-1);
  assert.equal(name, "extract-document");
  assert.match(body.idempotencyKey, /^[a-f0-9-]{36}$/);
  assert.deepEqual({ ...body }, { kind: "resume", consent: true, mimeType,
    dataBase64: btoa(raw), idempotencyKey: body.idempotencyKey });
}

const jpeg = "\xff\xd8\xffsynthetic";
for (const [mime, raw] of [
  ["application/pdf", "%PDF"], ["image/png", "\x89PNG\r\n\x1a\n"],
  ["image/jpeg", jpeg], ["image/webp", "RIFF1234WEBP"],
]) {
  await accepted(file(mime, raw), mime, raw);
  await rejected(file(mime, raw.slice(0, 2)));
  await rejected(file(mime === "image/png" ? "application/pdf" : "image/png", raw));
}
await rejected(file("image/webp", "RIFF1234WAVE"));
await rejected(file("", "%PDF"));
await rejected(file("application/pdf", ""));
const max = 10 * 1024 * 1024;
const large = file("application/pdf", "%PDF" + "x".repeat(max - 3));
await rejected(large, /10MB/);

const heic = "\x00\x00\x00\x10ftypheic0000";
const heif = "\x00\x00\x00\x14ftypmif10000heix";
await rejected(file("image/heic", jpeg));
await rejected(file("image/jpeg", heic));
await rejected(file("image/heif", heif.replace("mif1", "avif")));
await rejected(file("image/heic", heic.replace("heic", "mp42") + "heic"));
assert.equal(conversions, 0);
for (converted of [undefined, null, file("image/png", jpeg), file("image/jpeg", heic)]) {
  await rejected(file("image/heic", heic));
}
converted = new Blob([large], { type: "image/jpeg" });
await rejected(file("image/heic", heic), /10MB/);
converted = file("image/jpeg", jpeg);
await accepted(file("image/heic", heic), "image/jpeg", jpeg);
await accepted(file("image/heif", heif), "image/jpeg", jpeg);
assert.equal(conversions, 7);
console.log("Synthetic document submission checks passed");
