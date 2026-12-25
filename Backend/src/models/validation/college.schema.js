const mongoose = require("mongoose");

const CollegeValidationSchema = new mongoose.Schema(
  {
    name: { type: String, required: true, trim: true, minlength: 2 },
    code: { type: String, required: true, trim: true, minlength: 2, maxlength: 32 },
    location: { type: String, trim: true, default: null },
    isActive: { type: Boolean, default: true },
    institutionType: { type: String, trim: true, default: null },
    affiliatedUniversity: { type: String, trim: true, default: null },
    officialEmail: { type: String, trim: true, lowercase: true, default: null },
    officialPhone: { type: String, trim: true, default: null },
    website: { type: String, trim: true, default: null },
    logoUrl: { type: String, trim: true, default: null },
    address: { type: mongoose.Schema.Types.Mixed, default: null },
    timezone: { type: String, trim: true, default: "Asia/Kolkata" },
    academicCalendarConfig: { type: mongoose.Schema.Types.Mixed, default: null },
    maxStudentCapacity: { type: Number, min: 0, default: null },
    status: { type: String, enum: ["ACTIVE", "INACTIVE", "SUSPENDED", "EXPIRED", "ARCHIVED"], default: "ACTIVE" },
    featurePermissions: { type: mongoose.Schema.Types.Mixed, default: {} },
    subscriptionId: { type: String, default: null },
  },
  {
    _id: false,
    minimize: false,
    strict: false,
  }
);

module.exports = mongoose.models.CollegeValidation || mongoose.model("CollegeValidation", CollegeValidationSchema);
