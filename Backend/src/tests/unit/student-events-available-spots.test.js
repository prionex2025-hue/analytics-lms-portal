/**
 * Regression test for the "unlimited-registration event shown as FULL" bug.
 *
 * Events with no registration limit (legacy/null) have unlimited spots and must
 * report `availableSpots: null` instead of `0`, so the student panel does not
 * mark them FULL or block registration.
 */
const { describe, it, expect, beforeEach, afterEach } = require("@jest/globals");

const { getEvents } = require("../../controllers/Students/events.controller");

const buildRes = () => {
  return {
    statusCode: 200,
    status(code) {
      this.statusCode = code;
      return this;
    },
    setHeader() {},
    json(payload) {
      this.body = payload;
      return this;
    },
  };
};

describe("student events - availableSpots", () => {
  let db;

  beforeEach(() => {
    jest.spyOn(require("../../models"), "init").mockImplementation(async () => ({ dbClient: db }));
    db = {
      event: {
        count: jest.fn(),
        findMany: jest.fn(),
      },
    };
    jest
      .spyOn(require("../../services/event-cache.service"), "getCachedEventFeed")
      .mockResolvedValue(null);
    jest
      .spyOn(require("../../services/event-cache.service"), "setCachedEventFeed")
      .mockResolvedValue();
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it("reports null availableSpots for unlimited-registration events", async () => {
    db.event.count.mockResolvedValue(1);
    db.event.findMany.mockResolvedValue([
      {
        id: "evt-unlimited",
        title: "Open Workshop",
        eventType: "Workshop",
        collegeId: "college-1",
        isInterCollege: false,
        visibilityScope: "COLLEGE",
        registrationLimit: null,
        registrants: [],
      },
    ]);

    const req = {
      user: { id: "student-1", collegeId: "college-1" },
      query: {},
    };
    const res = buildRes();

    await getEvents(req, res);

    expect(res.statusCode).toBe(200);
    const event = res.body.data[0];
    expect(event.availableSpots).toBeNull();
  });

  it("reports 0 availableSpots when a capped event is full", async () => {
    db.event.count.mockResolvedValue(1);
    db.event.findMany.mockResolvedValue([
      {
        id: "evt-full",
        title: "Full Hackathon",
        eventType: "Hackathon",
        collegeId: "college-1",
        isInterCollege: false,
        visibilityScope: "COLLEGE",
        registrationLimit: 5,
        registrants: Array.from({ length: 5 }, (_, i) => ({ studentId: `s${i}` })),
      },
    ]);

    const req = {
      user: { id: "student-1", collegeId: "college-1" },
      query: {},
    };
    const res = buildRes();

    await getEvents(req, res);

    expect(res.statusCode).toBe(200);
    const event = res.body.data[0];
    expect(event.availableSpots).toBe(0);
    expect(event).not.toHaveProperty("registrants");
  });
});
