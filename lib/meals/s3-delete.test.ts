import { DeleteObjectCommand, ListObjectVersionsCommand } from "@aws-sdk/client-s3";
import { describe, expect, it } from "vitest";
import { deleteAllVersions } from "./s3-delete";

function fakeS3(pages: object[]) {
  const deleted: { Key?: string; VersionId?: string }[] = [];
  const listed: object[] = [];
  let i = 0;
  return {
    deleted,
    listed,
    send: async (cmd: unknown) => {
      if (cmd instanceof ListObjectVersionsCommand) {
        listed.push(cmd.input);
        return pages[i++];
      }
      if (cmd instanceof DeleteObjectCommand) {
        deleted.push({ Key: cmd.input.Key, VersionId: cmd.input.VersionId });
        return {};
      }
      throw new Error("unexpected command");
    },
  };
}

describe("deleteAllVersions", () => {
  it("deletes every version and delete marker of the file, across pages, and nothing else", async () => {
    const s3 = fakeS3([
      {
        IsTruncated: true,
        NextKeyMarker: "imports/meal-employees.jsonl",
        NextVersionIdMarker: "v2",
        Versions: [
          { Key: "imports/meal-employees.jsonl", VersionId: "v1" },
          { Key: "imports/meal-employees.jsonl", VersionId: "v2" },
          { Key: "imports/meal-employees.jsonl.bak", VersionId: "x1" },
        ],
      },
      { IsTruncated: false, DeleteMarkers: [{ Key: "imports/meal-employees.jsonl", VersionId: "m1" }] },
    ]);
    const n = await deleteAllVersions(s3 as never, "bucket", "imports/meal-employees.jsonl");
    expect(n).toBe(3);
    expect(s3.deleted.map((d) => d.VersionId)).toEqual(["v1", "v2", "m1"]);
    expect(s3.deleted.every((d) => d.Key === "imports/meal-employees.jsonl")).toBe(true);
    expect(s3.listed[1]).toMatchObject({ KeyMarker: "imports/meal-employees.jsonl", VersionIdMarker: "v2" });
  });

  it("falls back to a plain delete when nothing is listed", async () => {
    const s3 = fakeS3([{ IsTruncated: false }]);
    expect(await deleteAllVersions(s3 as never, "bucket", "k")).toBe(0);
    expect(s3.deleted).toEqual([{ Key: "k", VersionId: undefined }]);
  });
});
