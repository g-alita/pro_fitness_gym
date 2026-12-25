const assert = require("node:assert/strict");
const test = require("node:test");
const { getTurfSlotAvailability, turfSlotsOverlap } = require("./server");

test("tournament sessions block overlapping Group and Individual slots", () => {
  for (const type of ["Group", "Individual"]) {
    for (const time of ["4:00 PM", "5:15 PM", "6:30 PM", "7:45 PM", "9:00 PM"]) {
      assert.equal(turfSlotsOverlap("Tournament", "3:00 PM - 11:00 PM", type, time), true);
    }
  }
});

test("tournament slot boundaries and different dates remain available", () => {
  assert.equal(turfSlotsOverlap("Tournament", "3:00 PM - 11:00 PM", "Group", "2:00 PM"), false);

  const booking = {
    type: "Tournament",
    slots: [{ date: "2027-01-01", time: "3:00 PM - 11:00 PM" }]
  };
  assert.deepEqual(
    getTurfSlotAvailability("Individual", "2027-01-01", "5:15 PM", [booking], "2020-01-01", 0),
    { available: false, status: "booked" }
  );
  assert.deepEqual(
    getTurfSlotAvailability("Individual", "2027-01-02", "5:15 PM", [booking], "2020-01-01", 0),
    { available: true, status: "available" }
  );
});

test("availability reads the explicit persisted selected slot timings", () => {
  const booking = {
    type: "Tournament",
    selectedSlotTimings: [{ date: "2027-01-01", time: "3:00 PM - 11:00 PM" }],
    slots: []
  };
  assert.deepEqual(
    getTurfSlotAvailability("Group", "2027-01-01", "5:15 PM", [booking], "2020-01-01", 0),
    { available: false, status: "booked" }
  );
});
