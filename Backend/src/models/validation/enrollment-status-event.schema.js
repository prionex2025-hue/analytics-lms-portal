const mongoose = require("mongoose");
const { referenceValidator, optionalReferenceValidator } = require("./shared");

const EnrollmentStatusEventValidationSchema = new mongoose.Schema(
  {
    collegeId: { type: String, required: true, validate: referenceValidator },
    enrollmentId: { type: String, required: true, validate: referenceValidator },
    studentId: { type: String, required: true, validate: referenceValidator },
    fromStatus: { type: String, default: null },
    toStatus: { type: String, required: true },
    fromTermNumber: { type: Number, min: 1, max: 24, default: null },
    toTermNumber: { type: Number, min: 1, max: 24, default: null },
    reason: { type: String, default: null, trim: true, maxlength: 500 },
    actorId: { type: String, default: null, validate: optionalReferenceValidator },
    actorType: { type: String, default: null, trim: true },
    metadata: { type: mongoose.Schema.Types.Mixed, default: null },
  },
  { _id: false, minimize: false, strict: false }
);

EnrollmentStatusEventValidationSchema.index({ collegeId: 1, enrollmentId: 1, createdAt: -1 });
EnrollmentStatusEventValidationSchema.index({ collegeId: 1, studentId: 1, createdAt: -1 });

module.exports =
  mongoose.models.EnrollmentStatusEventValidation ||
  mongoose.model("EnrollmentStatusEventValidation", EnrollmentStatusEventValidationSchema);
