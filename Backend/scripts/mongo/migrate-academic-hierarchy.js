require("dotenv").config();
const mongoose = require("mongoose");
const env = require("../../src/config/env");
const { runAcademicMigration } = require("../../src/services/academic-migration.service");

const parseArgs = (argv = process.argv.slice(2)) => {
  const options = { apply: false, collegeId: null, seedDegreeTypes: true };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--apply") options.apply = true;
    else if (arg === "--dry-run") options.apply = false;
    else if (arg === "--no-seed-degree-types") options.seedDegreeTypes = false;
    else if (arg === "--college-id") options.collegeId = argv[++i];
  }
  return options;
};

const main = async () => {
  if (!env.mongoUri) throw new Error("MONGODB_URI is required");
  const options = parseArgs();
  await mongoose.connect(env.mongoUri, { dbName: env.mongoDbName || undefined });
  try {
    const report = await runAcademicMigration(options);
    console.log(JSON.stringify(report, null, 2));
    if (!options.apply) {
      console.log("\nDRY RUN ONLY. Re-run with --apply after reviewing the report.");
    }
  } finally {
    await mongoose.disconnect();
  }
};

if (require.main === module) {
  main().catch((error) => {
    console.error("Academic hierarchy migration failed", error);
    process.exitCode = 1;
  });
}

module.exports = { parseArgs, main };
