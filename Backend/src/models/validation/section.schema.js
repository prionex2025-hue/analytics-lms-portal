const mongoose = require("mongoose");
const { referenceValidator } = require("./shared");

const SectionValidationSchema = new mongoose.Schema(
  {
    collegeId: { type: String, required: true, validate: referenceValidator },
    departmentId: { type: String, required: true, validate: referenceValidator },
    programmeId: { type: String, required: true, validate: referenceValidator },
    batchId: { type: String, required: true, validate: referenceValidator },
    name: { type: String, required: true, trim: true, minlength: 1, maxlength: 32 },
    capacity: { type: Number, min: 0, default: null },
    status: { type: String, enum: ["ACTIVE", "INACTIVE", "ARCHIVED"], default: "ACTIVE" },
  },
  { _id: false, minimize: false, strict: false }
);

SectionValidationSchema.index({ batchId: 1, name: 1 }, { unique: true });
SectionValidationSchema.index({ collegeId: 1, programmeId: 1, batchId: 1 });

module.exports = mongoose.models.SectionValidation || mongoose.model("SectionValidation", SectionValidationSchema);
