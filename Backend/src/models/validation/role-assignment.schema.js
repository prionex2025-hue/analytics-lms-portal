const mongoose = require("mongoose");
const { referenceValidator, optionalReferenceValidator } = require("./shared");

const RoleAssignmentValidationSchema = new mongoose.Schema(
  {
    principalType: { type: String, enum: ["ADMIN", "USER"], required: true },
    principalId: { type: String, required: true, validate: referenceValidator },
    collegeId: { type: String, required: true, validate: referenceValidator },
    departmentId: { type: String, default: null, validate: optionalReferenceValidator },
    role: { type: String, required: true, trim: true, uppercase: true },
    permissions: { type: [String], default: [] },
    status: { type: String, enum: ["ACTIVE", "INACTIVE"], default: "ACTIVE" },
    startsAt: { type: Date, default: null },
    endsAt: { type: Date, default: null },
  },
  { _id: false, minimize: false, strict: false }
);

RoleAssignmentValidationSchema.index({ collegeId: 1, principalType: 1, principalId: 1, role: 1 });
RoleAssignmentValidationSchema.index({ collegeId: 1, departmentId: 1, role: 1, status: 1 });

module.exports =
  mongoose.models.RoleAssignmentValidation || mongoose.model("RoleAssignmentValidation", RoleAssignmentValidationSchema);
