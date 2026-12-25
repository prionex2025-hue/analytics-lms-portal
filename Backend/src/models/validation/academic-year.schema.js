const mongoose = require("mongoose");
const { referenceValidator } = require("./shared");

const AcademicYearValidationSchema = new mongoose.Schema(
  {
    collegeId: { type: String, required: true, validate: referenceValidator },
    name: { type: String, required: true, trim: true, minlength: 3, maxlength: 32 },
    startDate: { type: Date, default: null },
    endDate: { type: Date, default: null },
    isCurrent: { type: Boolean, default: false },
    status: { type: String, enum: ["ACTIVE", "INACTIVE", "ARCHIVED"], default: "ACTIVE" },
  },
  { _id: false, minimize: false, strict: false }
);

AcademicYearValidationSchema.index({ collegeId: 1, name: 1 }, { unique: true });
AcademicYearValidationSchema.index({ collegeId: 1, isCurrent: 1 });

module.exports =
  mongoose.models.AcademicYearValidation || mongoose.model("AcademicYearValidation", AcademicYearValidationSchema);
