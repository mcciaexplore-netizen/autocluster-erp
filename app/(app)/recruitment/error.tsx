"use client";

/** Something went wrong on a Recruitment page. */
export default function RecruitmentError({ retry }: { error: unknown; retry: () => void }) {
  return (
    <div className="glass mx-auto my-10 max-w-md p-8 text-center">
      <h1 className="text-lg font-bold text-ink">This page could not load</h1>
      <p className="mt-2 text-sm text-muted">Please try again. If it keeps happening, tell your administrator.</p>
      <button type="button" className="btn btn-primary btn-sm mt-4" onClick={() => retry()}>Try again</button>
    </div>
  );
}
