const customerForm = document.getElementById("customer-form");
const paymentMessage = document.getElementById("payment-message");
const paymentResult = document.getElementById("payment-result");
const payButton = document.getElementById("pay-button");
const slotList = document.getElementById("selected-slot-list");
const noSlotsMessage = document.getElementById("no-slots-message");
const bookingTypeLabel = document.getElementById("booking-type-label");
let storedBooking = null;
try {
  storedBooking = sessionStorage.getItem("proFitnessTurfBooking");
} catch (error) {
  console.error("Unable to read saved turf booking details:", error);
}
const indianCurrency = new Intl.NumberFormat("en-IN", {
  style: "currency",
  currency: "INR",
  maximumFractionDigits: 2
});
let bookingDraft = null;
let totalAmount = 0;

function slotPrice(time) {
  const [timePart, meridiem] = time.split(" ");
  const hour = Number(timePart.split(":")[0]) % 12 + (meridiem === "PM" ? 12 : 0);
  return hour >= 17 ? 1200 : 900;
}

function parseBookingDraft(value) {
  try {
    const parsed = JSON.parse(value);
    if (!parsed || !["Group", "Tournament"].includes(parsed.type) ||
        !Array.isArray(parsed.slots) || !parsed.slots.length) return null;
    const slots = parsed.slots.filter((slot) =>
      slot && /^\d{4}-\d{2}-\d{2}$/.test(slot.date) &&
      ["6:00 AM", "7:00 AM", "8:00 AM", "4:00 PM", "5:00 PM", "6:00 PM", "7:00 PM", "8:00 PM"].includes(slot.time)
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
    totalAmount += price;
    listItem.append(dateLabel, priceLabel);
    slotList.appendChild(listItem);
  });

  document.getElementById("subtotal").textContent = indianCurrency.format(totalAmount);
  document.getElementById("final-price").textContent = indianCurrency.format(totalAmount);
}

function loadScript(src) {
  return new Promise((resolve, reject) => {
    const existingScript = document.querySelector(`script[src="${src}"]`);
    if (existingScript) {
      if (existingScript.dataset.loaded === "true") {
        resolve();
      } else {
        existingScript.addEventListener("load", resolve, { once: true });
        existingScript.addEventListener("error", reject, { once: true });
      }
      return;
    }

    const script = document.createElement("script");
    script.src = src;
    script.async = true;
    script.addEventListener("load", () => {
      script.dataset.loaded = "true";
      resolve();
    }, { once: true });
    script.addEventListener("error", () => reject(new Error("Payment gateway could not be loaded. Please try again.")), {
      once: true
    });
    document.head.appendChild(script);
  });
}

async function postApi(path, body) {
  const response = await window.proFitnessApiFetch(path, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body)
  });
  const result = await response.json();
  if (!response.ok || result.success === false) {
    throw new Error(result.message || "Unable to process payment. Please try again.");
  }
  return result;
}

function showPaymentResult(message, success, bookingId) {
  paymentResult.replaceChildren();
  const heading = document.createElement("h2");
  heading.textContent = success ? "Payment received" : "Payment update";
  const detail = document.createElement("p");
  detail.textContent = message;
  const reference = document.createElement("p");
  reference.textContent = `Booking reference: ${bookingId}`;
  paymentResult.append(heading, detail, reference);
  paymentResult.hidden = false;
}

async function verifyCashfreePayment(bookingId) {
  paymentMessage.textContent = "Checking payment status securely…";
  try {
    const result = await postApi("/api/turf-bookings/verify", {
      bookingId,
      gateway: "cashfree"
    });
    showPaymentResult(
      result.paid
        ? "Your payment is confirmed. The Pro Fitness team will contact you on WhatsApp to confirm slot availability."
        : "Payment has not been confirmed yet. If your account was charged, please contact the gym with your booking reference.",
      result.paid,
      bookingId
    );
  } catch (error) {
    paymentMessage.textContent = error.message;
  }
}

function getCustomerDetails() {
  const formData = new FormData(customerForm);
  return {
    name: String(formData.get("name") || "").trim(),
    email: String(formData.get("email") || "").trim(),
    phone: String(formData.get("phone") || "").trim(),
    eventName: String(formData.get("eventName") || "").trim(),
    participants: Number(formData.get("participants")),
    notes: String(formData.get("notes") || "").trim()
  };
}

async function startCashfreeCheckout(order) {
  await loadScript("https://sdk.cashfree.com/js/v3/cashfree.js");
  if (!window.Cashfree) throw new Error("Cashfree checkout is unavailable. Please try again.");
  const cashfree = window.Cashfree({ mode: order.environment });
  await cashfree.checkout({
    paymentSessionId: order.paymentSessionId,
    redirectTarget: "_self"
  });
}

async function startRazorpayCheckout(order, details) {
  await loadScript("https://checkout.razorpay.com/v1/checkout.js");
  if (!window.Razorpay) throw new Error("Razorpay checkout is unavailable. Please try again.");
  const checkout = new window.Razorpay({
    key: order.keyId,
    amount: order.amountInPaise,
    currency: "INR",
    name: "Pro Fitness Gym",
    description: `${bookingDraft.type} turf booking`,
    order_id: order.providerOrderId,
    prefill: {
      name: details.name,
      email: details.email,
      contact: details.phone
    },
    notes: { booking_reference: order.bookingId },
    handler: async (payment) => {
      paymentMessage.textContent = "Verifying your payment securely…";
      try {
        const result = await postApi("/api/turf-bookings/verify", {
          bookingId: order.bookingId,
          gateway: "razorpay",
          razorpayOrderId: payment.razorpay_order_id,
          razorpayPaymentId: payment.razorpay_payment_id,
          razorpaySignature: payment.razorpay_signature
        });
        showPaymentResult(
          result.paid
            ? "Your payment is confirmed. The Pro Fitness team will contact you on WhatsApp to confirm slot availability."
            : "Your payment has not been captured yet. If your account was charged, please contact the gym with your booking reference.",
          result.paid,
          order.bookingId
        );
        paymentMessage.textContent = "";
      } catch (error) {
        paymentMessage.textContent = error.message;
      } finally {
        payButton.disabled = false;
      }
    },
    modal: {
      ondismiss: () => {
        payButton.disabled = false;
        paymentMessage.textContent = "Payment was not completed. You can try again.";
      }
    },
    theme: { color: "#0876f9" }
  });
  checkout.open();
}

customerForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  paymentMessage.textContent = "";
  if (!bookingDraft || !customerForm.reportValidity()) return;

  const details = getCustomerDetails();
  const gateway = customerForm.querySelector('input[name="gateway"]:checked').value;
  payButton.disabled = true;
  payButton.innerHTML = '<i class="fas fa-spinner fa-spin" aria-hidden="true"></i> Preparing secure checkout…';
  try {
    const order = await postApi("/api/turf-bookings/checkout", {
      gateway,
      type: bookingDraft.type,
      slots: bookingDraft.slots,
      ...details
    });
    if (gateway === "cashfree") {
      await startCashfreeCheckout(order);
    } else {
      await startRazorpayCheckout(order, details);
      payButton.innerHTML = '<i class="fas fa-lock" aria-hidden="true"></i> Make payment';
    }
  } catch (error) {
    paymentMessage.textContent = error.message;
    payButton.disabled = false;
    payButton.innerHTML = '<i class="fas fa-lock" aria-hidden="true"></i> Make payment';
  }
});

bookingDraft = parseBookingDraft(storedBooking);
displayBookingDraft();

const returnUrl = new URL(window.location.href);
const returnedBookingId = returnUrl.searchParams.get("booking_id");
if (returnedBookingId && returnUrl.searchParams.get("gateway") === "cashfree") {
  document.querySelector(".details-layout").hidden = true;
  verifyCashfreePayment(returnedBookingId);
}
