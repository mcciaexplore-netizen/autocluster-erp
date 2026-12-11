import "server-only";
import { get, head } from "@/lib/storage";
import { blobAuth } from "../../blob";
import type { BlobInspector } from "./verify-uploaded";

/** The real Blob storage behind verifyUploadedAttachments: private files, read with the app's Blob token. */
export function vercelBlobInspector(): BlobInspector {
  return {
    async head(pathname) {
      const metadata = await head(pathname, blobAuth());
      return { pathname: metadata.pathname, url: metadata.url, size: metadata.size, contentType: metadata.contentType };
    },
    async firstBytes(pathname, count) {
      const blob = await get(pathname, { access: "private", useCache: false, ...blobAuth() });
      if (!blob || blob.statusCode !== 200 || !blob.stream) throw new Error("Blob unavailable");
      const reader = blob.stream.getReader();
      const signature: number[] = [];
      while (signature.length < count) {
        const { value, done } = await reader.read();
        if (done) break;
        signature.push(...value.slice(0, count - signature.length));
      }
      await reader.cancel();
      return new Uint8Array(signature);
    },
  };
}
