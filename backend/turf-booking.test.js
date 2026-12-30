const assert = require("node:assert/strict");
const test = require("node:test");
const {
  getTurfSlotAvailability,
  getTurfSlotPrice,
  getTurfBookingDateQuery,
  TURF_SLOT_PRICES,
  turfSlotsOverlap
} = require("./server");

test("regular turf slots and prices match the published schedule", () => {
  assert.deepEqual(Object.keys(TURF_SLOT_PRICES), [
    "6:00 AM",
    "7:15 AM",
    "8:30 AM",
    "9:45 AM",
    "11:00 AM",
    "12:15 PM",
    "1:30 PM",
    "2:45 PM",
    "4:00 PM",
    "5:15 PM",
    "6:30 PM",
    "7:45 PM",
    "9:00 PM"
  ]);
  for (const [time, price] of Object.entries(TURF_SLOT_PRICES)) {
    assert.equal(getTurfSlotPrice(time, "Group"), time === "5:15 PM" ||
      time === "6:30 PM" || time === "7:45 PM" || time === "9:00 PM" ? 1200 : 800);
    assert.equal(price, getTurfSlotPrice(time, "Individual"));
  }
});

test("booking date queries include both current and legacy persisted slot arrays", () => {
  const dateQuery = { $gte: "2027-01-01", $lte: "2027-01-31" };
  assert.deepEqual(getTurfBookingDateQuery(dateQuery), {
    $or: [
      { "slots.date": dateQuery },
      { "selectedSlotTimings.date": dateQuery }
    ]
  });
});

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
