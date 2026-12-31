/**
 * While a file is still uploading, a form must not be saved: it would be saved without the file, and nobody would be told.
 * Which buttons wait: every one that could save. Leaving, closing, taking something off, and choosing from a list or a tab never wait.
 */
export const UPLOAD_WAIT_TEXT = "The file is still uploading. Please wait until it finishes, then save.";

const FREE = /^(cancel|close|dismiss|remove|back|go back|clear)\b/i;

export interface PressedButton {
  /** The words on the button, or its aria-label when it has only an icon. */
  label: string;
  role: string | null;
  /** It opens a menu, a list or a folded part of the page. */
  opens: boolean;
}

export const waitsForUpload = (b: PressedButton): boolean => !b.role && !b.opens && !FREE.test(b.label.trim());
