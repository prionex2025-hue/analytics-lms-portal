const mongoose = require("mongoose");

const DegreeTypeValidationSchema = new mongoose.Schema(
  {
    name: { type: String, required: true, trim: true, minlength: 2, maxlength: 120 },
    code: { type: String, required: true, trim: true, uppercase: true, minlength: 2, maxlength: 32 },
    level: {
      type: String,
      required: true,
      enum: ["UG", "PG", "DIPLOMA", "DOCTORAL", "OTHER"],
      default: "UG",
    },
    defaultDurationMonths: { type: Number, min: 1, max: 144, default: 48 },
    defaultTermSystem: {
      type: String,
      enum: ["ANNUAL", "SEMESTER", "TRIMESTER", "QUARTER", "CUSTOM"],
      default: "SEMESTER",
    },
    defaultTotalTerms: { type: Number, min: 1, max: 24, default: 8 },
    isSystem: { type: Boolean, default: false },
    isActive: { type: Boolean, default: true },
  },
  { _id: false, minimize: false, strict: false }
);

DegreeTypeValidationSchema.index({ code: 1 }, { unique: true });

module.exports =
  mongoose.models.DegreeTypeValidation || mongoose.model("DegreeTypeValidation", DegreeTypeValidationSchema);
