import { useEffect, useMemo, useRef } from "react";

export function ParagraphQuestion({ answer, onChange, disabled, wordLimit = 250 }) {
  const words = useMemo(() => {
    const text = answer?.answer_text || "";
    const clean = text.trim();
    return clean ? clean.split(/\s+/).length : 0;
  }, [answer?.answer_text]);

  const acceptedTextRef = useRef(answer?.answer_text || "");
  const limitReachedRef = useRef(false);

  useEffect(() => {
    if ((answer?.answer_text || "") !== acceptedTextRef.current) {
      acceptedTextRef.current = answer?.answer_text || "";
      limitReachedRef.current = false;
    }
  }, [answer?.answer_text]);

  const handleChange = (value) => {
    const matches = [...value.matchAll(/\S+/g)];
    const previous = acceptedTextRef.current;

    if (limitReachedRef.current) {
      // At the limit, allow deletions and in-place edits, but block typing
      // extra characters onto the final word (which would otherwise keep
      // growing the last word without increasing the word count).
      if (value.length > previous.length || matches.length > wordLimit) {
        return;
      }
      limitReachedRef.current = false;
    } else if (matches.length > wordLimit) {
      // Crossing the limit in one edit (e.g. a large paste): keep only the
      // first wordLimit words while preserving their original spacing.
      const lastAllowed = matches[wordLimit - 1];
      value = value.slice(0, lastAllowed.index + lastAllowed[0].length);
      limitReachedRef.current = true;
    }

    acceptedTextRef.current = value;
    onChange({
      selected_option: null,
      selected_options: [],
      answer_boolean: null,
      answer_text: value,
    });
  };

  return (
    <div className="space-y-2">
      <textarea
        disabled={disabled}
        rows={7}
        value={answer?.answer_text || ""}
        onChange={(event) => handleChange(event.target.value)}
        placeholder="Write your answer"
        aria-label="Your answer"
        className="min-h-44 resize-y py-3 leading-7 w-full rounded-lg border border-input bg-card px-3.5 text-base text-text-primary outline-none transition-colors placeholder:text-text-secondary/70 focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 disabled:cursor-not-allowed disabled:opacity-60"
      />
      <p aria-live="polite" className={`text-right text-xs tabular-nums ${words >= wordLimit ? "font-medium text-danger" : "text-text-secondary"}`}>
        {words}/{wordLimit} words
      </p>
    </div>
  );
}
