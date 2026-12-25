const { test, expect, login, text, click, capture } = require("./fixture.cjs");
test("Anonymous visitors are redirected from student and administrator pages", async ({
  page,
}) => {
  for (const [path, loginPath] of [
    ["/reports", "/login"],
    ["/admin/tests", "/admin/login"],
    ["/super-admin/dashboard", "/super-admin/login"],
  ]) {
    await page.goto(path);
    await expect(page).toHaveURL(loginPath);
    await expect(page.locator("input[type=password]")).toBeVisible();
  }
});
test("Wrong password is rejected, student ID works, logout blocks return to reports", async ({
  page,
  stack,
}) => {
  await login(page, { password: stack.password + "x" }, "S1002");
  await expect(
    page
      .getByText(/invalid student|invalid credentials|incorrect password/i)
      .first(),
  ).toBeVisible();
  await page.locator("input[type=password]").fill(stack.password);
  await page.locator("input[type=password]").press("Enter");
  await expect(text(page, "Ravi Das").first()).toBeVisible();
  await click(page, "Log out");
  await expect(page).toHaveURL("/login");
  await page.goto("/reports");
  await expect(page).toHaveURL("/login");
});
test("Student session cannot open department or super admin workspaces", async ({
  page,
  stack,
}) => {
  await login(page, stack, "s1002@example.com");
  await expect(text(page, "Ravi Das").first()).toBeVisible();
  for (const portal of ["admin", "super-admin"]) {
    await page.goto("/" + portal + "/dashboard");
    await expect(page).toHaveURL("/" + portal + "/login");
  }
});
test("College admin is routed to the college workspace and sees the department", async ({
  page,
  stack,
}) => {
  await login(page, stack, "college@example.com", "/admin/login");
  await expect(page).toHaveURL("/college-admin/dashboard");
  await expect(text(page, "Total Students")).toBeVisible();
  await click(page, "Departments");
  await expect(text(page, "Computer Science").first()).toBeVisible();
});
test("Super admin can find the new institution", async ({ page, stack }) => {
  await login(page, stack, "super@example.com", "/super-admin/login");
  await expect(page).toHaveURL("/super-admin/dashboard");
  await expect(text(page, "Total Colleges")).toBeVisible();
  await click(page, "Colleges");
  await expect(
    page.getByRole("row", { name: /Orchid Institute ORCH/ }),
  ).toBeVisible();
});
test("Mobile student login and profile survive reload without horizontal overflow", async ({
  page,
  stack,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await login(page, stack, "s1002@example.com");
  await expect(page).toHaveURL("/tests/ongoing");
  await page.goto("/profile");
  await expect(page.getByRole("heading", { name: "Ravi Das" })).toBeVisible();
  await page.reload();
  await expect(page.getByRole("heading", { name: "Ravi Das" })).toBeVisible();
  await capture(page, "Mobile profile");
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth),
  ).toBeLessThanOrEqual(390);
});
