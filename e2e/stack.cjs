const { createRequire } = require("node:module");
const { randomBytes } = require("node:crypto");
const { once } = require("node:events");
const { resolve } = require("node:path");
const { existsSync } = require("node:fs");
const { pathToFileURL } = require("node:url");
const backend = createRequire(resolve(__dirname, "../Backend/package.json"));
const frontend = createRequire(resolve(__dirname, "../Frontend/package.json"));
const { MongoMemoryReplSet } = backend("mongodb-memory-server");
const secret = () => randomBytes(40).toString("hex");

async function seed(db, password) {
  const passwordHash = await backend("bcrypt").hash(password, 10);
  const college = await db.college.create({
    data: {
      name: "Orchid Institute",
      code: "ORCH",
      location: "Chennai",
      isActive: true,
    },
  });
  const collegeId = college.id;
  const department = await db.department.create({
    data: { name: "Computer Science", collegeId },
  });
  const scope = { collegeId, departmentId: department.id };
  const batch = await db.batch.create({
    data: {
      ...scope,
      name: "Orchid Alpha",
      capacity: 40,
      academicYear: "2026-2030",
      section: "A",
      status: "ACTIVE",
      isActive: true,
      isArchived: false,
    },
  });
  const person = { passwordHash, isActive: true };
  await db.superAdmin.create({
    data: {
      ...person,
      fullName: "Robin Super",
      role: "SUPER_ADMIN",
      email: "super@example.com",
    },
  });
  for (const [role, name] of [
    ["ADMIN", "admin"],
    ["COLLEGE_ADMIN", "college"],
  ]) {
    await db.admin.create({
      data: {
        ...person,
        ...scope,
        role,
        email: name + "@example.com",
        fullName: "Orchid " + name,
        employeeId: "E-" + name,
        accessProfile: "EDITOR",
        permissions: [],
      },
    });
  }
  for (const [id, name] of [
    ["S1001", "Asha Rao"],
    ["S1002", "Ravi Das"],
  ]) {
    await db.student.create({
      data: {
        ...person,
        ...scope,
        fullName: name,
        role: "STUDENT",
        email: id.toLowerCase() + "@example.com",
        studentId: id,
        enrollNumber: id,
        year: 1,
        studentStatus: "ACTIVE",
        lifecycleStatus: "ACTIVE",
        expectedPassoutYear: new Date().getFullYear() + 4,
        batchIds: [batch.id],
        batchId: batch.id,
      },
    });
  }
}

async function start() {
  const systemBinary =
    process.env.MONGOMS_SYSTEM_BINARY ||
    (existsSync("/usr/local/bin/mongod") ? "/usr/local/bin/mongod" : undefined);
  const mongo = await MongoMemoryReplSet.create({
    binary: { systemBinary },
    replSet: { count: 1, ip: "127.0.0.1" },
  });
  let api, db;
  const { mkdtempSync, rmSync } = require("node:fs");
  const outDir = mkdtempSync(
    resolve(require("node:os").tmpdir(), "lms-playwright-"),
  );
  async function stop() {
    rmSync(outDir, { recursive: true, force: true });
    api?.closeAllConnections();
    api?.close();
    await db?.$disconnect();
    await mongo.stop();
  }
  try {
    const password = "Test1!" + randomBytes(10).toString("hex");
    const { build } = await import(pathToFileURL(frontend.resolve("vite")));
    const root = resolve(__dirname, "../Frontend");
    const http = require("node:http");
    api = http.createServer();
    api.listen(0, "127.0.0.1");
    await once(api, "listening");
    const url = "http://127.0.0.1:" + api.address().port;
    await build({
      root,
      envDir: false,
      logLevel: "error",
      build: { outDir, emptyOutDir: false },
    });
    Object.assign(process.env, {
      NODE_ENV: "test",
      MONGODB_URI: mongo.getUri("lms_e2e"),
      MONGODB_DB_NAME: "lms_e2e",
      JWT_ACCESS_SECRET: secret(),
      JWT_REFRESH_SECRET: secret(),
      FRONTEND_ORIGIN: url,
      REDIS_ENABLED: "false",
      REDIS_QUEUE_ENABLED: "false",
      AUTH_COOKIE_SECURE: "false",
    });
    db = backend("./src/config/db");
    await seed(db, password);
    const express = backend("express");
    const web = express();
    web.use(express.static(outDir));
    web.get(/^(?!\/api(?:\/|$)).*/, (req, res) =>
      res.sendFile(resolve(outDir, "index.html")),
    );
    web.use(backend("./src/app"));
    api.on("request", web);
    backend("./src/realtime/socket").initSocket(api, [url]);
    return { url, password, stop };
  } catch (error) {
    await stop();
    throw error;
  }
}
module.exports = { start };

if (require.main === module && process.send) {
  start()
    .then(async ({ url, password, stop }) => {
      if (process.connected) {
        const disconnected = once(process, "disconnect");
        process.send({ url, password });
        await disconnected;
      }
      await stop();
      process.exit(0);
    })
    .catch((error) => {
      console.error(error);
      process.exit(1);
    });
}
