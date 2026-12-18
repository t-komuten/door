// 原本は送信の準備中だけ扱う。Edge は単体で配置できるよう同じ署名を独立に検査する。
const MAX_BYTES = 10 * 1024 * 1024;
const FORMAT_ERROR = "PDFか画像（PNG/JPEG/WebP）で送ってください。";

function checkSize(size: number) {
  if (size > MAX_BYTES) throw new Error("ファイルが大きすぎます（10MBまで）。");
}

function matches(bytes: Uint8Array, mime: string): boolean {
  const head = String.fromCharCode(...bytes.subarray(0, 12));
  switch (mime) {
    case "application/pdf": return head.startsWith("%PDF");
    case "image/png": return head.startsWith("\x89PNG\r\n\x1a\n");
    case "image/jpeg": return head.startsWith("\xff\xd8\xff");
    case "image/webp": return head.startsWith("RIFF") && head.slice(8) === "WEBP";
    default: return false;
  }
}

function isHeif(bytes: Uint8Array): boolean {
  // ftyp の major brand と compatible brands。minor version や後続の box は読まない。
  const tag = (i: number) => String.fromCharCode(...bytes.subarray(i, i + 4));
  if (bytes.length < 16 || tag(4) !== "ftyp") return false;
  const end = new DataView(bytes.buffer, bytes.byteOffset).getUint32(0);
  if (end < 16 || end > bytes.length || end % 4 !== 0) return false;
  let supported = false;
  for (let i = 8; i < end; i += 4) {
    if (i === 12) continue;
    const brand = tag(i);
    if (brand === "avif" || brand === "avis") return false;
    if (["heic", "heix", "hevc", "hevx", "mif1", "msf1"].includes(brand)) supported = true;
  }
  return supported;
}

async function convertHeif(file: Blob): Promise<Blob> {
  const canvas = document.createElement("canvas");
  const url = URL.createObjectURL(file);
  try {
    const image = new Image();
    image.src = url;
    await image.decode();
    canvas.width = image.naturalWidth;
    canvas.height = image.naturalHeight;
    const context = canvas.getContext("2d");
    if (!context) throw new Error(FORMAT_ERROR);
    context.drawImage(image, 0, 0);
    return await new Promise<Blob>((resolve, reject) => {
      canvas.toBlob(blob => blob ? resolve(blob) : reject(new Error(FORMAT_ERROR)), "image/jpeg");
    });
  } finally {
    URL.revokeObjectURL(url);
    canvas.width = canvas.height = 0;
  }
}

async function readBytes(blob: Blob) {
  try {
    return new Uint8Array(await blob.arrayBuffer());
  } catch {
    throw new Error(FORMAT_ERROR);
  }
}

export async function prepareDocument(file: Blob) {
  checkSize(file.size);
  let bytes = await readBytes(file);
  let mimeType = file.type;
  if (mimeType === "image/heic" || mimeType === "image/heif") {
    if (!isHeif(bytes)) throw new Error(FORMAT_ERROR);
    let jpeg: Blob;
    try {
      jpeg = await convertHeif(file);
      if (jpeg.type !== "image/jpeg") throw new Error(FORMAT_ERROR);
    } catch {
      throw new Error(FORMAT_ERROR);
    }
    checkSize(jpeg.size);
    bytes = await readBytes(jpeg);
    mimeType = jpeg.type;
  }
  if (!matches(bytes, mimeType)) throw new Error(FORMAT_ERROR);
  let bin = "";
  for (let i = 0; i < bytes.length; i += 0x8000)
    bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return { mimeType, dataBase64: btoa(bin) };
}
