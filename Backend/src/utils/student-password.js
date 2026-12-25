const { randomBytes } = require("node:crypto");

// Student chooses a password via verified email. Store only the bcrypt hash.
const createStudentPassword = () => randomBytes(32).toString("base64url");

module.exports = { createStudentPassword };
