import React, { useState } from "react";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import { FillBlankQuestion } from "@/components/Students/test-engine/FillBlankQuestion";

const ControlledFillBlank = () => {
  const [answer, setAnswer] = useState({ answer_text: "" });
  return <FillBlankQuestion answer={answer} onChange={setAnswer} />;
};

describe("FillBlankQuestion", () => {
  it("allows spaces between words while trimming only leading whitespace", async () => {
    const user = userEvent.setup();
    render(<ControlledFillBlank />);

    const input = screen.getByLabelText("Your answer");
    await user.type(input, "  New York");

    expect(input.value).toBe("New York");
  });
});
