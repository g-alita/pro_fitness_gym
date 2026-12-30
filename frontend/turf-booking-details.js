const customerForm = document.getElementById("customer-form");
const paymentMessage = document.getElementById("payment-message");
const paymentResult = document.getElementById("payment-result");
const confirmButton = document.getElementById("pay-button");
const slotList = document.getElementById("selected-slot-list");
const noSlotsMessage = document.getElementById("no-slots-message");
const bookingTypeLabel = document.getElementById("booking-type-label");
const requiredFields = [...customerForm.querySelectorAll("[required]")];
const optionalFields = [...customerForm.querySelectorAll('[name="eventName"]')];
let storedBooking = null;
try {
  storedBooking = sessionStorage.getItem("proFitnessTurfBooking");
  sessionStorage.removeItem("proFitnessTurfBooking");
} catch (error) {
  console.error("Unable to read or clear saved turf booking details:", error);
}

const indianCurrency = new Intl.NumberFormat("en-IN", {
  style: "currency",
  currency: "INR",
  minimumFractionDigits: 2,
  maximumFractionDigits: 2
});
let bookingDraft = null;
let subtotalInPaise = 0;

function getFieldError(field) {
  const value = field.type === "checkbox" ? field.checked : field.value.trim();
  if (!value) {
    if (field.name === "eventName") return "";
    const emptyMessages = {
      name: "Enter your name.",
      email: "Enter your email address.",
      phone: "Enter your WhatsApp number.",
      whatsappConsent: "Consent is required to send your entry pass on WhatsApp.",
      participants: "Enter the number of participants."
    };
    return emptyMessages[field.name] || "This field is required.";
  }

  if (field.name === "name" && (value.length < 2 || value.length > 120)) {
    return "Enter a name between 2 and 120 characters.";
  }
  if (field.name === "email" &&
      (value.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value))) {
    return "Enter a valid email address.";
  }
  if (field.name === "phone" && !/^(?:\+91)?[6-9]\d{9}$/.test(value)) {
    return "Enter one valid 10-digit Indian number. +91 may be included once.";
  }
  if (field.name === "eventName" && (value.length < 2 || value.length > 100)) {
    return "Enter a name between 2 and 100 characters.";
  }
  if (field.name === "participants") {
    const count = Number(value);
    const maximum = Number(field.max);
    if (!Number.isInteger(count) || count < 2 || count > maximum) {
      return `Enter a whole number between 2 and ${maximum}.`;
    }
  }
  return "";
}

function validateField(field) {
  const error = getFieldError(field);
  const errorElement = document.getElementById(
    field.name === "whatsappConsent" ? "consent-error" : `${field.name === "eventName" ? "event-name" : field.name}-error`
  );
  errorElement.textContent = error;
  errorElement.hidden = !error;
  if (error) {
    field.setAttribute("aria-invalid", "true");
    field.classList.add("is-invalid");
  } else {
    field.removeAttribute("aria-invalid");
    field.classList.remove("is-invalid");
  }
  return !error;
}

requiredFields.concat(optionalFields).forEach((field) => {
  field.addEventListener(field.type === "checkbox" ? "change" : "input", () => validateField(field));
  field.addEventListener("blur", () => validateField(field));
});

function slotPrice(time) {
  if (time === "6:00 AM - 12:00 PM") return 6000;
  if (time === "3:00 PM - 11:00 PM") return 8000;
  const [timePart, meridiem] = time.split(" ");
  const hour = Number(timePart.split(":")[0]) % 12 + (meridiem === "PM" ? 12 : 0);
  return hour >= 17 ? 1200 : 800;
}

function parseBookingDraft(value) {
  try {
    const parsed = JSON.parse(value);
    if (!parsed || !["Group", "Tournament"].includes(parsed.type) ||
        !Array.isArray(parsed.slots) || !parsed.slots.length) return null;
    const allowedTimes = parsed.type === "Tournament"
      ? ["6:00 AM - 12:00 PM", "3:00 PM - 11:00 PM"]
      : [
        "6:00 AM", "7:15 AM", "8:30 AM", "9:45 AM", "11:00 AM",
        "12:15 PM", "1:30 PM", "2:45 PM", "4:00 PM", "5:15 PM",
        "6:30 PM", "7:45 PM", "9:00 PM"
      ];
    const slots = parsed.slots.filter((slot) =>
      slot && /^\d{4}-\d{2}-\d{2}$/.test(slot.date) &&
      allowedTimes.includes(slot.time)
    );
    return slots.length === parsed.slots.length ? { type: parsed.type, slots } : null;
  } catch {
    return null;
  }
}

function displayBookingDraft() {
  if (!bookingDraft) {
    noSlotsMessage.hidden = false;
    customerForm.querySelectorAll("input, textarea, button").forEach((control) => {
      control.disabled = true;
    });
    return;
  }

  bookingTypeLabel.textContent = `${bookingDraft.type} booking`;
  document.getElementById("event-name-label").textContent =
    bookingDraft.type === "Tournament" ? "Tournament name" : "Group / team name";
  customerForm.elements.participants.max = bookingDraft.type === "Group" ? "30" : "100";

  bookingDraft.slots.forEach(({ date, time }) => {
    const listItem = document.createElement("li");
    const dateLabel = document.createElement("span");
    const priceLabel = document.createElement("strong");
    dateLabel.textContent = `${new Date(`${date}T00:00:00`).toLocaleDateString(undefined, {
      weekday: "long",
      month: "long",
      day: "numeric",
      year: "numeric"
    })} · ${time}`;
    const price = slotPrice(time);
    priceLabel.textContent = indianCurrency.format(price);
    subtotalInPaise += price * 100;
    listItem.append(dateLabel, priceLabel);
    slotList.appendChild(listItem);
  });

  const platformFeeInPaise = Math.round(subtotalInPaise * 195 / 10000);
  const platformFeeGstInPaise = Math.round(platformFeeInPaise * 18 / 100);
  document.getElementById("subtotal").textContent = indianCurrency.format(subtotalInPaise / 100);
  document.getElementById("platform-fee").textContent = indianCurrency.format(platformFeeInPaise / 100);
  document.getElementById("fee-gst").textContent = indianCurrency.format(platformFeeGstInPaise / 100);
  document.getElementById("final-price").textContent =
    indianCurrency.format((subtotalInPaise + platformFeeInPaise + platformFeeGstInPaise) / 100);
}

async function postApi(path, body) {
  const response = await window.proFitnessApiFetch(path, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body)
  });
  const result = await response.json();
  if (!response.ok || result.success === false) {
    throw new Error(result.message || "Unable to confirm the booking. Please try again.");
  }
  return result;
}

function showBookingResult(result) {
  paymentResult.replaceChildren();
  const heading = document.createElement("h2");
  heading.textContent = "Booking confirmed";
  const message = document.createElement("p");
  message.textContent = result.message;
  const reference = document.createElement("p");
  reference.textContent = `Booking reference: ${result.bookingId}`;
  const billing = document.createElement("div");
  billing.className = "price-summary";
  [
    ["Slot subtotal", result.subtotalInPaise],
    ["Platform charges (1.95%)", result.platformFeeInPaise],
    ["GST (18%)", result.platformFeeGstInPaise],
    ["Final price", result.amountInPaise]
  ].forEach(([label, amount]) => {
    const row = document.createElement("p");
    const rowLabel = document.createElement("span");
    const rowAmount = document.createElement("strong");
    rowLabel.textContent = label;
    rowAmount.textContent = indianCurrency.format(amount / 100);
    row.append(rowLabel, rowAmount);
    billing.appendChild(row);
  });
  const qrImage = document.createElement("img");
  qrImage.className = "entry-pass-image";
  qrImage.alt = `QR entry pass for booking ${result.bookingId}`;
  qrImage.src = result.qrCodeDataUrl;
  const downloadLink = document.createElement("a");
  downloadLink.className = "entry-pass-download";
  downloadLink.href = result.qrCodeDataUrl;
  downloadLink.download = `pro-fitness-turf-pass-${result.bookingId}.png`;
  downloadLink.innerHTML = '<i class="fas fa-download" aria-hidden="true"></i> Download entry pass';
  paymentResult.append(heading, message, reference, billing, qrImage, downloadLink);

  if (result.delivery?.email !== "sent" || result.delivery?.whatsapp !== "sent" ||
      result.delivery?.statusSaved === false) {
    const deliveryMessage = document.createElement("p");
    deliveryMessage.textContent =
      `Pass delivery status — email: ${result.delivery?.email || "unknown"}, WhatsApp: ${result.delivery?.whatsapp || "unknown"}. Keep the downloaded QR pass and contact the gym if a message is missing.`;
    paymentResult.appendChild(deliveryMessage);
  }
  paymentResult.hidden = false;
}

function getCustomerDetails() {
  const formData = new FormData(customerForm);
  return {
    name: String(formData.get("name") || "").trim(),
    email: String(formData.get("email") || "").trim(),
    phone: String(formData.get("phone") || "").trim(),
    eventName: String(formData.get("eventName") || "").trim(),
    whatsappConsent: formData.get("whatsappConsent") === "on",
    participants: Number(formData.get("participants")),
    notes: String(formData.get("notes") || "").trim()
  };
}

customerForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  paymentMessage.textContent = "";
  if (!bookingDraft) return;
  const invalidFields = requiredFields.concat(optionalFields).filter((field) => !validateField(field));
  if (invalidFields.length) {
    paymentMessage.textContent = "Please correct the highlighted fields.";
    invalidFields[0].focus();
    return;
  }

  confirmButton.disabled = true;
  confirmButton.innerHTML = '<i class="fas fa-spinner fa-spin" aria-hidden="true"></i> Confirming booking…';
  try {
    const result = await postApi(window.PRO_FITNESS_API_ROUTES.turfConfirm, {
      type: bookingDraft.type,
      slots: bookingDraft.slots,
      ...getCustomerDetails()
    });
    customerForm.hidden = true;
    document.querySelector(".details-layout").hidden = true;
    showBookingResult(result);
    try {
      sessionStorage.removeItem("proFitnessTurfBooking");
    } catch (error) {
      console.error("Unable to clear saved turf booking details:", error);
    }
  } catch (error) {
    paymentMessage.textContent = error.message;
    confirmButton.disabled = false;
    confirmButton.innerHTML = '<i class="far fa-check-circle" aria-hidden="true"></i> Confirm booking';
  }
});

bookingDraft = parseBookingDraft(storedBooking);
displayBookingDraft();
