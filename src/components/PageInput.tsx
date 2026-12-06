"use client";

import { useState } from "react";

interface PageInputProps {
  /** Current page, 1-indexed. */
  page: number;
  totalPages: number;
  onGoToPage: (page: number) => void;
}

/**
 * Page number field for the readers. Typing edits a draft, so the field can be cleared
 * to enter a new number; Enter or leaving the field goes to that page, and Escape or an
 * invalid number restores the current page without closing the reader. Readers render it with key={page} so the
 * draft resets whenever the page changes elsewhere.
 */
export function PageInput({ page, totalPages, onGoToPage }: PageInputProps) {
  const [draft, setDraft] = useState(String(page));

  const commit = () => {
    const target = parseInt(draft, 10);
    if (target >= 1 && target <= totalPages && target !== page) {
      onGoToPage(target);
    } else {
      setDraft(String(page));
    }
  };

  return (
    <input
      type="text"
      inputMode="numeric"
      pattern="[0-9]*"
      aria-label={`Page number, 1 to ${totalPages}`}
      value={draft}
      onChange={(e) => setDraft(e.target.value.replace(/\D/g, ""))}
      onFocus={(e) => e.target.select()}
      onBlur={commit}
      onKeyDown={(e) => {
        // Arrow keys move the caret here instead of turning pages.
        e.stopPropagation();
        if (e.key === "Enter") {
          e.currentTarget.blur();
        } else if (e.key === "Escape") {
          setDraft(String(page));
        }
      }}
      className="w-16 px-2 py-1 rounded text-center text-sm tabular-nums"
      style={{
        background: "rgba(255,255,255,0.1)",
        border: "1px solid rgba(255,255,255,0.1)",
      }}
    />
  );
}
