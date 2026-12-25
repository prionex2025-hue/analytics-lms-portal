import React, { useState } from "react";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { ParagraphQuestion } from "@/components/Students/test-engine/ParagraphQuestion";

const ControlledParagraphQuestion = ({ initial = "", wordLimit = 10, onChange = vi.fn() }) => {
  const [answer, setAnswer] = useState({ answer_text: initial });
  return (
    <ParagraphQuestion
      answer={answer}
      wordLimit={wordLimit}
      onChange={(next) => {
        setAnswer(next);
        onChange(next);
      }}
    />
  );
};

describe("ParagraphQuestion", () => {
  it("preserves spaces and line breaks between words while typing", async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    render(<ControlledParagraphQuestion onChange={onChange} />);

    await user.type(screen.getByLabelText("Your answer"), "hello world{enter}second line");

    expect(screen.getByLabelText("Your answer").value).toBe("hello world\nsecond line");
    expect(onChange).toHaveBeenLastCalledWith({
      selected_option: null,
      selected_options: [],
      answer_boolean: null,
      answer_text: "hello world\nsecond line",
    });
  });

  it("caps text at the word limit without discarding internal whitespace", async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    render(<ControlledParagraphQuestion initial="one two" wordLimit={3} onChange={onChange} />);

    await user.type(screen.getByLabelText("Your answer"), " three four");

    expect(screen.getByLabelText("Your answer").value).toBe("one two three");
    expect(onChange.mock.lastCall?.[0].answer_text).toBe("one two three");
  });
});
