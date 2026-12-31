import { createElement, Fragment } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { FileDropzone } from "@/components/common/file-dropzone";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: () => {} }) }));

describe("the upload box", () => {
  it("a click opens the file picker even when the page gives no id: the box is the label of its own input", () => {
    const props = { value: [], onChange: () => {}, onUploaded: () => {} } as unknown as React.ComponentProps<typeof FileDropzone>;
    const html = renderToStaticMarkup(createElement(Fragment, null, createElement(FileDropzone, props), createElement(FileDropzone, props)));
    const inputs = [...html.matchAll(/<input[^>]*\bid="([^"]+)"/g)].map((m) => m[1]);
    const labels = [...html.matchAll(/<label[^>]*\bfor="([^"]+)"/g)].map((m) => m[1]);
    expect(inputs).toHaveLength(2);
    expect(new Set(inputs).size).toBe(2);
    expect(labels).toEqual(inputs);
  });
});
