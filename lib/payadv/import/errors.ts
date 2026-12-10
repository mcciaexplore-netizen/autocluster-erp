/**
 * A problem with an uploaded file that the person can fix ("the file is empty", "columns are
 * missing"). The pure import code throws this; the server actions turn it into a message. Kept apart
 * from UserFacingError (db/quote-writer) so the pure code does not need the database layer.
 */
export class ImportFileError extends Error {}
