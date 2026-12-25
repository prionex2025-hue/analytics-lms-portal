const { test: base, expect } = require("@playwright/test");
const { fork } = require("node:child_process");
const { once } = require("node:events");

const test = base.extend({
  stack: [
    async ({}, use) => {
      const { PATH, HOME, MONGOMS_SYSTEM_BINARY } = process.env;
      const child = fork(require.resolve("./stack.cjs"), [], {
        cwd: __dirname,
        env: { PATH, HOME, MONGOMS_SYSTEM_BINARY },
        silent: true,
      });
      let log = "";
      for (const stream of [child.stdout, child.stderr])
        stream.on("data", (buf) => {
          log = (log + buf).slice(-4000);
        });
      const exited = once(child, "exit");
      try {
        const info = await Promise.race([
          once(child, "message").then(([data]) => data),
          exited.then(() => {
            throw new Error("LMS exited before startup: " + log);
          }),
        ]);
        await use(info);
      } finally {
        if (child.connected) child.disconnect();
        await exited;
      }
    },
    { scope: "worker", timeout: 120000 },
  ],
  baseURL: async ({ stack }, use) => use(stack.url),
  page: async ({ page }, use) => {
    const errors = [];
    page.on("pageerror", (error) => errors.push(error.message));
    page.on("response", (r) => {
      if (r.status() >= 500) errors.push(r.status() + " " + r.url());
    });
    await use(page);
    expect(errors, "Browser exceptions or server errors").toEqual([]);
  },
});
async function login(page, stack, identifier, path = "/login") {
  await page.goto(path);
  await page
    .locator("input[name=email],input[name=identifier],input[type=email]")
    .first()
    .fill(identifier);
  await page.locator("input[type=password]").fill(stack.password);
  await page.locator("input[type=password]").press("Enter");
}
const text = (page, name) => page.getByText(name, { exact: true });
const click = (page, name) => text(page, name).last().click();
const button = (page, name) => page.getByRole("button", { name, exact: true });
async function capture(page, name) {
  await test
    .info()
    .attach(name, {
      body: await page.screenshot({ animations: "disabled", fullPage: true }),
      contentType: "image/png",
    });
}
module.exports = { test, expect, login, text, click, button, capture };
