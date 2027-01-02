const assert = require("node:assert/strict");
const test = require("node:test");
const {
  getActiveTurfBookingSlot,
  getStaffEmailCollectionName,
  createTurfPassVerificationData,
  getTurfSlotWindow,
  hasTurfVerifierRole,
  isTurfPassVerificationValid
} = require("./server");

test("staff email allowlists are isolated by staff role", () => {
  const collections = [
    getStaffEmailCollectionName("trainer"),
    getStaffEmailCollectionName("receptionist"),
    getStaffEmailCollectionName("turf-staff")
  ];
  assert.equal(new Set(collections).size, 3);
  assert.equal(getStaffEmailCollectionName("staff"), null);
});

test("only turf staff and admin roles can verify turf entry", () => {
  assert.equal(hasTurfVerifierRole({ role: "admin" }), true);
  assert.equal(hasTurfVerifierRole({ role: "staff", staffRole: "turf-staff" }), true);
  assert.equal(hasTurfVerifierRole({ role: "staff", staffRole: "trainer" }), false);
  assert.equal(hasTurfVerifierRole({ role: "staff", staffRole: "receptionist" }), false);
  assert.equal(hasTurfVerifierRole({ role: "user" }), false);
});

test("turf QR verification starts 15 minutes before the slot and expires at the exact end", () => {
  const booking = {
    type: "Group",
    slots: [{ date: "2026-12-28", time: "5:15 PM" }]
  };
  const window = getTurfSlotWindow("2026-12-28", "Group", "5:15 PM");
  assert.equal(window.startAt.toISOString(), "2026-12-28T11:45:00.000Z");
  assert.equal(window.endAt.toISOString(), "2026-12-28T12:45:00.000Z");
  const checkInStart = new Date(window.startAt.getTime() - 15 * 60 * 1000);
  assert.deepEqual(getActiveTurfBookingSlot(booking, checkInStart), booking.slots[0]);
  assert.equal(
    getActiveTurfBookingSlot(booking, new Date(checkInStart.getTime() - 1)),
    null
  );
  assert.deepEqual(
    getActiveTurfBookingSlot(booking, new Date(window.endAt.getTime() - 1)),
    booking.slots[0]
  );
  assert.equal(getActiveTurfBookingSlot(booking, window.endAt), null);
});

test("tournament QR validity uses the selected session end time", () => {
  const booking = {
    type: "Tournament",
    slots: [{ date: "2026-12-28", time: "3:00 PM - 11:00 PM" }]
  };
  const window = getTurfSlotWindow(
    "2026-12-28",
    "Tournament",
    "3:00 PM - 11:00 PM"
  );
  assert.equal(window.startAt.toISOString(), "2026-12-28T09:30:00.000Z");
  assert.equal(window.endAt.toISOString(), "2026-12-28T17:30:00.000Z");
  assert.deepEqual(
    getActiveTurfBookingSlot(
      booking,
      new Date(window.startAt.getTime() - 15 * 60 * 1000)
    ),
    booking.slots[0]
  );
  assert.equal(
    getActiveTurfBookingSlot(
      booking,
      new Date(window.startAt.getTime() - 15 * 60 * 1000 - 1)
    ),
    null
  );
  assert.deepEqual(
    getActiveTurfBookingSlot(booking, new Date("2026-12-28T17:29:59.999Z")),
    booking.slots[0]
  );
  assert.equal(
    getActiveTurfBookingSlot(booking, new Date("2026-12-28T17:30:00.000Z")),
    null
  );
});

test("QR pass proof requires the separately encrypted server verification key", () => {
  const token = "a".repeat(64);
  const verification = createTurfPassVerificationData(token);
  assert.ok(verification.qrVerificationKeyEncrypted);
  assert.ok(verification.qrVerificationProofHash);
  assert.equal(
    isTurfPassVerificationValid(
      token,
      verification.qrVerificationKeyEncrypted,
      verification.qrVerificationProofHash
    ),
    true
  );
  assert.equal(
    isTurfPassVerificationValid(
      "b".repeat(64),
      verification.qrVerificationKeyEncrypted,
      verification.qrVerificationProofHash
    ),
    false
  );
  assert.equal(
    isTurfPassVerificationValid(
      token,
      verification.qrVerificationKeyEncrypted,
      "0".repeat(64)
    ),
    false
  );
  assert.throws(() =>
    isTurfPassVerificationValid(token, "tampered", verification.qrVerificationProofHash)
  );
});
