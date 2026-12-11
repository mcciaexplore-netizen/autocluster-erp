/**
 * Browser side of the file-storage layer: sends a file straight to storage with a ticket from the server
 * (see handleUpload in lib/storage). Swap the body here when the storage service changes.
 */
export { upload } from "@vercel/blob/client";
