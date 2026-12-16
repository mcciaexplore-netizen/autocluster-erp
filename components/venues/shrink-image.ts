/**
 * Shrinks a big photo (a phone's 4000-pixel JPEG, say) before it is sent, so uploads are quick and stay well
 * under the server's limit. Browser only. A photo that is already small is sent as it is; if the browser can't
 * read the file, it is sent as it is too and the server decides (it checks the real file type).
 */
const MAX_EDGE = 1600;
const KEEP_BELOW = 700 * 1024;

export async function shrinkImage(file: File): Promise<File> {
  try {
    const bitmap = await createImageBitmap(file, { imageOrientation: "from-image" });
    const longest = Math.max(bitmap.width, bitmap.height);
    if (longest <= MAX_EDGE && file.size <= KEEP_BELOW && file.type !== "image/png") {
      bitmap.close();
      return file;
    }
    const scale = Math.min(1, MAX_EDGE / longest);
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(bitmap.width * scale));
    canvas.height = Math.max(1, Math.round(bitmap.height * scale));
    const ctx = canvas.getContext("2d");
    if (!ctx) {
      bitmap.close();
      return file;
    }
    ctx.fillStyle = "#ffffff"; // a PNG with see-through parts becomes JPEG on white
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    bitmap.close();
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/jpeg", 0.85));
    if (!blob) return file;
    return new File([blob], `${file.name.replace(/\.[^.]+$/, "") || "hall"}.jpg`, { type: "image/jpeg" });
  } catch {
    return file;
  }
}
