const { REPORT_WORKSPACE, normalizeReportWorkspace } = require("../constants/studentStatus");

/**
 * Binds a trusted report workspace to the request, server-side.
 *
 * Current Reports and the Passout Reports Library are exposed through distinct
 * route mounts; each mount declares its workspace here. Report controllers read
 * `req.reportWorkspace` (via report-scope.service) so the persisted
 * ACTIVE/PASSOUT filter can never be switched by a client query parameter.
 *
 * The workspace is *not* written into `req.query` on purpose: request
 * validation strips unknown query keys, so a server-set workspace would be lost
 * if it travelled as a query field.
 */
const bindReportWorkspace = (workspace) => (req, _res, next) => {
  req.reportWorkspace = normalizeReportWorkspace(workspace || REPORT_WORKSPACE.CURRENT);
  next();
};

module.exports = { bindReportWorkspace };
