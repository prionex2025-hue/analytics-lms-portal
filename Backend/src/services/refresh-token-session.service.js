const { createRefreshToken, verifyRefreshToken } = require("../utils/token");
const { ApiError } = require("../utils/http");
const {
  cacheRefreshToken,
  getCachedRefreshToken,
  hashRefreshToken,
  invalidateRefreshToken,
  invalidateRefreshTokenRecord,
} = require("./refresh-token-cache.service");

const invalidRefreshTokenError = (code = "INVALID_REFRESH_TOKEN") =>
  new ApiError(401, "Invalid refresh token", null, code);

const verifyRefreshPayloadOrThrow = (refreshToken) => {
  try {
    return verifyRefreshToken(refreshToken);
  } catch {
    throw invalidRefreshTokenError();
  }
};

const isExpired = (record) => {
  const expiresAt = new Date(record?.expiresAt || 0).getTime();
  return !Number.isFinite(expiresAt) || expiresAt < Date.now();
};

const tokenLookupWhere = (refreshToken) => ({
  tokenHash: hashRefreshToken(refreshToken),
});

const findRefreshTokenRecord = async ({ db, modelName, scope, refreshToken }) => {
  const model = db?.[modelName];
  if (!model) {
    return null;
  }

  const cached = await getCachedRefreshToken(scope, refreshToken);
  if (cached?.id) {

    const freshRecord = await model.findUnique({ where: { id: cached.id } });
    if (freshRecord?.tokenHash === hashRefreshToken(refreshToken)) {
      return freshRecord;
    }
  }

  const record = await model.findFirst({
    where: tokenLookupWhere(refreshToken),
  });

  if (record && !record.revokedAt && !isExpired(record)) {
    await cacheRefreshToken(scope, refreshToken, record);
  }

  return record;
};

const createRefreshTokenRecord = async ({
  db,
  modelName,
  scope,
  principal,
  ownerField,
  type = null,
  metadata = {},
  cache = true,
}) => {
  const refreshToken = createRefreshToken(principal);
  const payload = verifyRefreshPayloadOrThrow(refreshToken);
  const data = {
    ...metadata,
    tokenHash: hashRefreshToken(refreshToken),
    [ownerField]: principal.id,
    expiresAt: new Date(payload.exp * 1000),
  };

  if (type) {
    data.type = type;
  }

  const refreshRecord = await db[modelName].create({ data });
  if (cache) await cacheRefreshToken(scope, refreshToken, refreshRecord);

  return {
    refreshToken,
    refreshRecord,
    payload,
  };
};

const revokeAllRefreshTokensForOwner = async ({
  db,
  modelName,
  scope,
  ownerField,
  ownerId,
  reason = "revoked",
}) => {
  if (!ownerId) {
    return { count: 0 };
  }

  const model = db[modelName];
  const activeTokens = await model.findMany({
    where: { [ownerField]: ownerId, revokedAt: null },
  });

  const revokedAt = new Date();
  const result = await model.updateMany({
    where: { [ownerField]: ownerId, revokedAt: null },
    data: { revokedAt, revokedReason: reason },
  });

  await Promise.all(activeTokens.map((record) => invalidateRefreshTokenRecord(scope, record)));
  return result;
};

const assertRefreshTokenRecordUsable = async ({
  db,
  modelName,
  scope,
  ownerField,
  record,
  ownerId = null,
}) => {
  if (!record || (ownerId && String(record[ownerField]) !== String(ownerId))) {
    throw invalidRefreshTokenError();
  }

  if (record.revokedAt) {
    await invalidateRefreshTokenRecord(scope, record);
    const age = Date.now() - new Date(record.rotatedAt).getTime();
    if (record.revokedReason === "rotated" && age >= 0 && age < 10000) {
      throw new ApiError(409, "Session refresh already completed", null, "REFRESH_IN_PROGRESS");
    }
    await revokeAllRefreshTokensForOwner({
      db,
      modelName,
      scope,
      ownerField,
      ownerId: ownerId || record[ownerField],
      reason: "reused_refresh_token",
    });
    throw invalidRefreshTokenError("REFRESH_TOKEN_REUSED");
  }

  if (isExpired(record)) {
    await invalidateRefreshTokenRecord(scope, record);
    throw invalidRefreshTokenError();
  }

  return record;
};

const rotateRefreshTokenRecord = async ({
  db,
  modelName,
  scope,
  ownerField,
  oldRefreshToken,
  oldRecord,
  principal,
  type = null,
  metadata = {},
}) => {
  const claims = verifyRefreshPayloadOrThrow(oldRefreshToken);
  if (claims.type !== "refresh" || String(claims.sub) !== String(principal.id) ||
      Number(claims.tokenVersion || 0) !== Number(principal.tokenVersion || 0)) {
    throw invalidRefreshTokenError();
  }
  const rotate = async (tx) => {
    const model = tx[modelName];
    const rotatedAt = new Date();
    const result = await model.updateMany({
      where: {
        ...tokenLookupWhere(oldRefreshToken),
        revokedAt: null,
      },
      data: {
        revokedAt: rotatedAt,
        rotatedAt,
        revokedReason: "rotated",
      },
    });

    if ((result?.count || 0) < 1) {
      throw new ApiError(409, "Session refresh already completed", null, "REFRESH_IN_PROGRESS");
    }

    const rotated = await createRefreshTokenRecord({
      db: tx,
      cache: false,
      modelName,
      scope,
      principal,
      ownerField,
      type,
      metadata,
    });

    if (oldRecord?.id && rotated.refreshRecord?.id) {
      await model.update({
        where: { id: oldRecord.id },
        data: { replacedByTokenId: rotated.refreshRecord.id },
      });
    }
    return rotated;
  };
  const rotated = db.$transaction ? await db.$transaction(rotate) : await rotate(db);
  await invalidateRefreshToken(scope, oldRefreshToken);
  await cacheRefreshToken(scope, rotated.refreshToken, rotated.refreshRecord);
  return rotated;
};

const revokeRefreshTokenValue = async ({
  db,
  modelName,
  scope,
  refreshToken,
  reason = "logout",
}) => {
  if (!refreshToken) {
    return { count: 0 };
  }

  const result = await db[modelName].updateMany({
    where: {
      ...tokenLookupWhere(refreshToken),
      revokedAt: null,
    },
    data: {
      revokedAt: new Date(),
      revokedReason: reason,
    },
  });

  await invalidateRefreshToken(scope, refreshToken);
  return result;
};

module.exports = {
  assertRefreshTokenRecordUsable,
  createRefreshTokenRecord,
  findRefreshTokenRecord,
  revokeAllRefreshTokensForOwner,
  revokeRefreshTokenValue,
  rotateRefreshTokenRecord,
  verifyRefreshPayloadOrThrow,
};
