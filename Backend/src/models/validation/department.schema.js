const mongoose = require("mongoose");
const { referenceValidator, optionalReferenceValidator } = require("./shared");

const DepartmentValidationSchema = new mongoose.Schema(
  {
    name: { type: String, required: true, trim: true, minlength: 2 },
    code: { type: String, trim: true, uppercase: true, default: null, maxlength: 32 },
    category: { type: String, trim: true, default: null, maxlength: 64 },
    description: { type: String, trim: true, default: null, maxlength: 500 },
    hodName: { type: String, trim: true, default: null, maxlength: 120 },
    maxStudentCapacity: { type: Number, min: 0, default: null },
    status: { type: String, enum: ["ACTIVE", "INACTIVE", "ARCHIVED"], default: "ACTIVE" },
    accessStartAt: { type: Date, default: null },
    accessEndAt: { type: Date, default: null },
    collegeId: { type: String, required: true, validate: referenceValidator },
    headId: { type: String, default: null, validate: optionalReferenceValidator },
    isActive: { type: Boolean, default: true },
  },
  {
    _id: false,
    minimize: false,
    strict: false,
  }
);

DepartmentValidationSchema.index({ collegeId: 1, code: 1 }, { unique: true, sparse: true });

module.exports = mongoose.models.DepartmentValidation || mongoose.model("DepartmentValidation", DepartmentValidationSchema);
