const crypto = require("node:crypto");
const mongoose = require("mongoose");

const BUCKET_NAME = "reportPayloads";

const getBucket = () => {
  const database = mongoose.connection.db;
  if (!database) {
    throw new Error("MongoDB connection is not ready for report payload storage");
  }
  return new mongoose.mongo.GridFSBucket(database, { bucketName: BUCKET_NAME });
};

const { pipeline } = require("node:stream/promises");
const { MAX_BYTES } = require("./report-limits");
const { ApiError } = require("../utils/http");

const checkSize = (bytes) => {
  if (bytes > MAX_BYTES) throw new ApiError(413, "Report exceeds payload limit", null, "REPORT_TOO_LARGE");
};

// Serialize large arrays one element at a time. Preserve the existing JSON
// GridFS format so earlier releases can still read new exports.
async function* encodeReport(payload) {
  let bytes = 0;
  let batch = "";
  function* parts(value) {
    if (Array.isArray(value)) {
      yield "[";
      for (let i = 0; i < value.length; i++) {
        if (i) yield ",";
        yield* parts(value[i]);
      }
      yield "]";
    } else if (value && Object.getPrototypeOf(value) === Object.prototype && !value.toJSON) {
      yield "{";
      let comma = false;
      for (const [key, item] of Object.entries(value)) {
        if (item === undefined || typeof item === "function") continue;
        if (comma) yield ",";
        comma = true;
        yield JSON.stringify(key) + ":";
        yield* parts(item);
      }
      yield "}";
    } else yield JSON.stringify(value) ?? "null";
  }
  for (const part of parts(payload)) {
    bytes += Buffer.byteLength(part);
    checkSize(bytes);
    batch += part;
    if (batch.length >= 32768) {
      yield batch;
      batch = "";
    }
  }
  if (batch) yield batch;
}

const deleteExistingPayloads = async ({ scope, jobId }) => {
  const bucket = getBucket();
  const files = await mongoose.connection.db
    .collection(`${BUCKET_NAME}.files`)
    .find({ "metadata.scope": scope, "metadata.jobId": jobId })
    .project({ _id: 1 })
    .toArray();

  await Promise.all(files.map((file) => bucket.delete(file._id).catch(() => {})));
};

const saveReportPayload = async ({ scope, jobId, payload }) => {
  if (!scope || !jobId) {
    throw new Error("scope and jobId are required to save report payload");
  }

  await deleteExistingPayloads({ scope, jobId });

  const bucket = getBucket();
  const payloadId = crypto.randomUUID();
  const uploadStream = bucket.openUploadStream(`${scope}-${jobId}-${payloadId}.json`, {
    metadata: {
      scope,
      jobId,
      payloadId,
      contentType: "application/json",
      createdAt: new Date(),
    },
  });

  try {
    await pipeline(encodeReport(payload ?? {}), uploadStream);
  } catch (error) {
    await uploadStream.abort().catch(() => {});
    throw error;
  }

  return {
    bucket: BUCKET_NAME,
    fileId: String(uploadStream.id),
    payloadId,
    scope,
    jobId,
  };
};

const readReportPayload = async (ref) => {
  if (!ref?.fileId) {
    return null;
  }

  const bucket = getBucket();
  const stream = bucket.openDownloadStream(new mongoose.Types.ObjectId(ref.fileId));
  stream.setEncoding("utf8");
  let text = "";
  let bytes = 0;
  for await (const chunk of stream) {
    bytes += Buffer.byteLength(chunk);
    checkSize(bytes);
    text += chunk;
  }
  return JSON.parse(text || "{}");
};

module.exports = {
  encodeReport,
  saveReportPayload,
  readReportPayload,
};
