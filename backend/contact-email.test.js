const assert = require("node:assert/strict");
const test = require("node:test");
const { formatContactEnquiryEmail } = require("./server");

test("Individual turf emails contain only the supplied booking details", () => {
  const message = [
    "Name: Anna",
    "Email: preco0011@gmail.com",
    "WhatsApp number: 7488639814",
    "Participants: 1",
    "Requested slots:",
    "Monday, December 28, 2026 · 4:00 PM — ₹900.00",
    "Estimated slot price (GST and service charges not included): ₹900.00",
    "",
    "Please confirm availability and final booking details."
  ].join("\n");

  assert.equal(formatContactEnquiryEmail({
    fitnessGoal: "Individual turf booking",
    message
  }), message);
});
