const {
  test,
  expect,
  login,
  text,
  button,
  click,
  capture,
} = require("./fixture.cjs");
const title = "Orchid Arithmetic";
const questions = [
  ["What is 6 plus 7?", "Thirteen", "Twelve"],
  ["What is 3 times 3?", "Nine", "Six"],
];

async function publish(page) {
  const next = () => button(page, "Next").click();
  await page.goto("/admin/tests");
  await button(page, "Create Test").click();
  await page.getByPlaceholder("e.g. End Semester Theory").fill(title);
  await page.locator("#test-total-marks").fill("2");
  await click(page, "Select a subject");
  await click(page, "Quantitative aptitude");
  await next();
  // Publish Immediately accepts the current minute only. Avoid a minute rollover.
  await page.locator("#test-starts-at").waitFor();
  const now = new Date();
  if (now.getSeconds() >= 50)
    await new Promise((done) => setTimeout(done, 61000 - (Date.now() % 60000)));
  const localTime = (minutes) =>
    new Date(Date.now() + 60000 * (minutes - new Date().getTimezoneOffset()))
      .toISOString()
      .slice(0, 16);
  await page.locator("#test-starts-at").fill(localTime(0));
  await page.locator("#test-ends-at").fill(localTime(120));
  await next();
  await expect(
    page.getByText(/assigned to all students in Computer Science/),
  ).toBeVisible();
  await next();
  for (const [i, [prompt, correct, wrong]] of questions.entries()) {
    if (i) await click(page, "+ Add New Question");
    await page
      .getByPlaceholder("Type your question here...")
      .nth(i)
      .fill(prompt);
    await page
      .getByPlaceholder("Option 1", { exact: true })
      .nth(i)
      .fill(correct);
    await page.getByPlaceholder("Option 2", { exact: true }).nth(i).fill(wrong);
    await click(page, "Select correct option");
    await click(page, correct);
  }
  await next();
  await expect(page.getByText(/All checks passed/)).toBeVisible();
  await next();
  await click(page, "Open Test");
  await next();
  await text(page, "Save as Draft").first().click();
  await click(page, "Publish Immediately");
  await click(page, "Continue to Publish");
  await expect(page.getByText(/affect 2 students. Continue/)).toBeVisible();
  const created = page.waitForResponse(
    (r) =>
      r.url().endsWith("/api/admin/tests") && r.request().method() === "POST",
  );
  await button(page, "Confirm Publish").click();
  expect((await created).status()).toBe(201);
  await expect(page.getByRole("row").filter({ hasText: title })).toContainText(
    "Live",
  );
  await capture(page, "Published exam");
}

test("Publish, sit, grade and review a two-question exam across student and admin sessions", async ({
  page: student,
  browser,
  stack,
}) => {
  const admin = await browser.newPage({
    baseURL: stack.url,
    viewport: { width: 1440, height: 960 },
  });
  const errors = [];
  admin.on("pageerror", (e) => errors.push(e.message));
  admin.on("response", (r) => {
    if (r.status() >= 500) errors.push(r.status() + " " + r.url());
  });
  const testTraffic = [];
  admin.on("response", async (r) => {
    if (!r.url().includes("/api/admin/tests?")) return;
    const data = await r.json().catch(() => null);
    testTraffic.push({
      time: new Date().toISOString(),
      url: new URL(r.url()).search,
      date: r.headers().date,
      cacheControl: r.headers()["cache-control"],
      requestId: r.headers()["x-request-id"],
      hasExam: JSON.stringify(data).includes(title),
    });
  });
  const reportTraffic = [];
  student.on("response", async (r) => {
    if (!r.url().includes("/api/reports?")) return;
    const data = await r.json().catch(() => null);
    reportTraffic.push({
      time: new Date().toISOString(),
      date: r.headers().date,
      cacheControl: r.headers()["cache-control"],
      requestId: r.headers()["x-request-id"],
      tests: data?.overall?.totalTests,
    });
  });
  let resultURL;
  try {
    await test.step("Admin creates two MCQs and publishes to two students", async () => {
      await login(admin, stack, "admin@example.com", "/admin/login");
      await expect(text(admin, "Total Students")).toBeVisible();
      await publish(admin);
    });
    await test.step("Student agrees to instructions before entry", async () => {
      await login(student, stack, "s1001@example.com");
      await expect(text(student, title).first()).toBeVisible();
      await click(student, "Continue");
      await click(student, "Continue Test");
      const start = button(student, "Agree and Start Exam");
      await expect(start).toBeDisabled();
      await student.getByRole("checkbox").click();
      await start.click();
      await expect(student.getByRole("timer")).toBeVisible();
    });
    await test.step("Change an answer, wait for autosave, reload and check the latest choice", async () => {
      const saved = student.waitForResponse(
        (r) =>
          r.url().endsWith("/answer") &&
          r.request().method() === "POST" &&
          r.request().postData()?.includes("Thirteen"),
      );
      await click(student, "Twelve");
      await click(student, "Thirteen");
      expect((await saved).ok()).toBeTruthy();
      await student.reload();
      await expect(
        student.getByRole("radio", { name: "Thirteen" }),
      ).toBeChecked();
      await expect(text(student, "1/2 done")).toBeVisible();
      await capture(student, "Answer restored after reload");
    });
    await test.step("Submit one right and one wrong answer, cancel once, then confirm", async () => {
      await student
        .getByRole("article")
        .getByRole("button", { name: "Next" })
        .click();
      await click(student, "Six");
      await expect(text(student, "All changes saved")).toBeVisible();
      await button(student, "Submit Test").click();
      await expect(text(student, "All 2 questions answered.")).toBeVisible();
      await click(student, "Cancel");
      await expect(student.getByRole("radio", { name: "Six" })).toBeChecked();
      await button(student, "Submit Test").click();
      await expect(text(student, "Confirm Test Submission")).toBeVisible();
      await button(student, "Submit Test").last().click();
      await expect(text(student, "Assessment Submitted")).toBeVisible();
      await capture(student, "Submission receipt");
    });
    await test.step("Verify grading, answer privacy and the displayed score during the live window", async () => {
      const response = student.waitForResponse(
        (r) => r.url().includes("/api/results/") && r.status() === 200,
      );
      await click(student, "View Detailed Results");
      const result = await (await response).json();
      await test
        .info()
        .attach("Graded summary", {
          body: JSON.stringify(
            {
              score: result.score,
              marks: result.total_marks,
              percentage: result.percentage,
              accuracy: result.accuracy,
              review: result.can_review_answers,
            },
            null,
            2,
          ),
          contentType: "application/json",
        });
      expect(result).toMatchObject({
        score: 1,
        total_marks: 2,
        percentage: 50,
        accuracy: 50,
        can_review_answers: false,
      });
      expect(
        result.question_breakdown.map((row) => row.correct_answer),
      ).toEqual([null, null]);
      await expect(text(student, "Review locked")).toBeVisible();
      resultURL = student.url();
      await capture(student, "Locked results");
      const summary = (await student.locator("body").innerText()).replace(
        /\s+/g,
        " ",
      );
      expect
        .soft(
          summary.match(/Total score .*? Overview/)?.[0],
          "Locked results should still show the earned mark and percentage",
        )
        .toMatch(/1 of 2 marks Percentage 50%/);
      expect
        .soft(
          summary.match(/Accuracy .*? Attempted/)?.[0],
          "Accuracy should match the graded submission",
        )
        .toContain("50% 1 correct out of 2");
    });
    await test.step("Compare student and admin reports, including the absent student", async () => {
      await click(student, "Reports");
      const row = student.getByRole("row").filter({ hasText: title });
      await expect
        .soft(row, "First visit to reports after submission")
        .toContainText("50.0%", { timeout: 5000 });
      if (!(await row.count())) {
        await capture(student, "First report visit");
        // Keep the original failure. Compare with a fresh HTTP response without mocking any data.
        await student.route("**/api/reports?**", (route) => route.continue());
        await student.reload();
      }
      await expect.soft(row).toContainText("50.0%", { timeout: 5000 });
      await expect.soft(row).toContainText("1/2", { timeout: 1500 });
      await capture(student, "Student report");
      await test
        .info()
        .attach("Student report requests", {
          body: JSON.stringify(reportTraffic, null, 2),
          contentType: "application/json",
        });
      await admin.goto("/admin/reports");
      await click(admin, "View results");
      const entry = admin.getByRole("row").filter({ hasText: "Asha Rao" });
      await expect(entry).toContainText("50.0%");
      await expect(entry).toContainText("1/2");
      await expect(text(admin, "Did not attempt (1)")).toBeVisible();
      await expect(text(admin, "Ravi Das")).toBeVisible();
      await capture(admin, "Admin results");
    });
    await test.step("Close exam, verify score and reveal both correct answers", async () => {
      await admin.goto("/admin/tests");
      const actions = button(admin, "More actions for " + title);
      await expect
        .soft(
          actions,
          "Exam should still be listed when the administrator returns",
        )
        .toBeVisible({ timeout: 4500 });
      if (!(await actions.isVisible())) {
        await capture(admin, "Returning to All Tests");
        await admin.route("**/api/admin/tests?**", (route) => route.continue());
        await admin.reload();
      }
      await actions.click();
      await test
        .info()
        .attach("Admin test list requests", {
          body: JSON.stringify(testTraffic, null, 2),
          contentType: "application/json",
        });
      await click(admin, "Mark Complete");
      await button(admin, "Confirm").click();
      await expect(
        admin.getByRole("row").filter({ hasText: title }),
      ).toContainText("Completed");
      await student.goto(resultURL);
      await expect(text(student, "Review unlocked")).toBeVisible();
      await expect(text(student, "1 of 2 marks")).toBeVisible();
      await expect(text(student, "50%").first()).toBeVisible();
      await expect(text(student, "1 correct out of 2")).toBeVisible();
      await capture(student, "Unlocked results");
      await click(student, "Question Review");
      await click(student, "View Answers");
      await expect(text(student, "Nine").first()).toBeVisible();
      await expect(text(student, "Thirteen")).toHaveCount(2);
      await capture(student, "Answer review");
    });
    expect(errors).toEqual([]);
  } finally {
    await admin.close();
  }
});
