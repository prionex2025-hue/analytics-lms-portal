const mongoose = require("mongoose");
const { referenceValidator, optionalReferenceValidator } = require("./shared");

const AcademicTermValidationSchema = new mongoose.Schema(
  {
    collegeId: { type: String, required: true, validate: referenceValidator },
    academicYearId: { type: String, required: true, validate: referenceValidator },
    programmeId: { type: String, default: null, validate: optionalReferenceValidator },
    name: { type: String, required: true, trim: true, minlength: 1, maxlength: 64 },
    termNumber: { type: Number, required: true, min: 1, max: 24 },
    startDate: { type: Date, default: null },
    endDate: { type: Date, default: null },
    examStartDate: { type: Date, default: null },
    examEndDate: { type: Date, default: null },
    status: { type: String, enum: ["PLANNED", "ACTIVE", "COMPLETED", "ARCHIVED"], default: "PLANNED" },
  },
  { _id: false, minimize: false, strict: false }
);

AcademicTermValidationSchema.index({ collegeId: 1, academicYearId: 1, termNumber: 1, programmeId: 1 }, { unique: true });

module.exports =
  mongoose.models.AcademicTermValidation || mongoose.model("AcademicTermValidation", AcademicTermValidationSchema);
