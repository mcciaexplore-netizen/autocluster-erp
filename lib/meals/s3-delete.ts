import { DeleteObjectCommand, ListObjectVersionsCommand, type S3Client } from "@aws-sdk/client-s3";

/**
 * Deletes every version and delete marker of one S3 object. The ERP's bucket keeps old versions (AWS-SETUP.md 7), so a plain
 * delete only hides the meal transfer file; this removes it for real. Other objects that merely start with the same name stay.
 * Returns how many versions went.
 */
export async function deleteAllVersions(client: Pick<S3Client, "send">, bucket: string, key: string): Promise<number> {
  let removed = 0;
  let KeyMarker: string | undefined;
  let VersionIdMarker: string | undefined;
  do {
    const page = await client.send(new ListObjectVersionsCommand({ Bucket: bucket, Prefix: key, KeyMarker, VersionIdMarker }));
    for (const v of [...(page.Versions ?? []), ...(page.DeleteMarkers ?? [])]) {
      if (v.Key !== key || !v.VersionId) continue;
      await client.send(new DeleteObjectCommand({ Bucket: bucket, Key: key, VersionId: v.VersionId }));
      removed++;
    }
    KeyMarker = page.IsTruncated ? page.NextKeyMarker : undefined;
    VersionIdMarker = page.IsTruncated ? page.NextVersionIdMarker : undefined;
  } while (KeyMarker);
  // Without versioning the object is listed with VersionId "null" and deleted above; this covers a listing that showed nothing.
  if (removed === 0) await client.send(new DeleteObjectCommand({ Bucket: bucket, Key: key }));
  return removed;
}
