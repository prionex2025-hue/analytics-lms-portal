const mongoose = require("mongoose");
const { referenceValidator, optionalReferenceValidator } = require("./shared");

const SubscriptionValidationSchema = new mongoose.Schema(
  {
    collegeId: { type: String, required: true, validate: referenceValidator },
    departmentId: { type: String, default: null, validate: optionalReferenceValidator },
    planCode: { type: String, required: true, trim: true, maxlength: 64 },
    planName: { type: String, default: null, trim: true, maxlength: 120 },
    startAt: { type: Date, required: true },
    endAt: { type: Date, required: true },
    graceUntil: { type: Date, default: null },
    maxStudents: { type: Number, min: 0, default: null },
    features: { type: mongoose.Schema.Types.Mixed, default: {} },
    status: { type: String, enum: ["TRIAL", "ACTIVE", "GRACE", "EXPIRED", "SUSPENDED", "CANCELLED"], default: "ACTIVE" },
    renewedFromId: { type: String, default: null, validate: optionalReferenceValidator },
    notes: { type: String, default: null, trim: true, maxlength: 1000 },
    createdBy: { type: String, default: null, validate: optionalReferenceValidator },
  },
  { _id: false, minimize: false, strict: false }
);

SubscriptionValidationSchema.index({ collegeId: 1, status: 1, endAt: -1 });
SubscriptionValidationSchema.index({ collegeId: 1, departmentId: 1, status: 1 });

module.exports = mongoose.models.SubscriptionValidation || mongoose.model("SubscriptionValidation", SubscriptionValidationSchema);
