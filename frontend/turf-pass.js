const passMessage = document.getElementById("pass-message");
const passCard = document.getElementById("pass-card");
const passStatusHeading = document.getElementById("pass-status-heading");
const passDetails = document.getElementById("pass-details");
const checkInButton = document.getElementById("check-in-button");
const checkInMessage = document.getElementById("check-in-message");
const staffSigninLink = document.getElementById("staff-signin-link");
const passToken = new URLSearchParams(window.location.search).get("token");

function showPassStatus(heading, message) {
  passStatusHeading.textContent = heading;
  passMessage.textContent = message;
}

function showPassDetails(booking) {
  const reference = document.createElement("p");
  reference.textContent = `Booking reference: ${booking.bookingId}`;
  const event = document.createElement("p");
  event.textContent = booking.eventName
    ? `${booking.type}: ${booking.eventName} (${booking.participants} participants)`
    : `${booking.type} booking (${booking.participants} participants)`;
  const slotsHeading = document.createElement("h3");
  slotsHeading.textContent = "Booked slots";
  const slotsList = document.createElement("ul");
  slotsList.className = "selected-slot-list";
  booking.slots.forEach((slot) => {
    const item = document.createElement("li");
    const time = document.createElement("span");
    const date = new Date(`${slot.date}T00:00:00`).toLocaleDateString(undefined, {
      weekday: "long",
      month: "long",
      day: "numeric",
      year: "numeric"
    });
    time.textContent = `${date} - ${slot.time}`;
    item.appendChild(time);
    slotsList.appendChild(item);
  });
  passDetails.replaceChildren(reference, event, slotsHeading, slotsList);
}

async function loadEntryPass() {
  if (!passToken || !/^[a-f0-9]{64}$/.test(passToken)) {
    passMessage.textContent = "This entry pass link is invalid.";
    return;
  }

  try {
    const response = await window.proFitnessApiFetch(
      `${window.PRO_FITNESS_API_ROUTES.turfPass}?token=${encodeURIComponent(passToken)}`
    );
    const result = await response.json();
    if (!response.ok || result.success === false) {
      throw new Error(result.message || "Unable to validate this entry pass.");
    }

    passCard.hidden = false;
    if (result.booking) showPassDetails(result.booking);
    if (!result.valid) {
      showPassStatus(
        result.status === "already_used" ? "Pass already used" : "Pass not valid today",
        result.message
      );
      return;
    }

    passStatusHeading.textContent = "Valid entry pass";
    passMessage.textContent = "Show this page to Pro Fitness staff at the turf entrance.";
    checkInButton.hidden = false;
  } catch (error) {
    passMessage.textContent = error.message;
  }
}

checkInButton.addEventListener("click", async () => {
  checkInButton.disabled = true;
  checkInMessage.textContent = "Recording entry…";
  staffSigninLink.hidden = true;
  try {
    const response = await window.proFitnessApiFetch(window.PRO_FITNESS_API_ROUTES.staffTurfCheckIn, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ token: passToken })
    });
    const result = await response.json();
    if (!response.ok || result.success === false) {
      if (response.status === 401) staffSigninLink.hidden = false;
      throw new Error(result.message || "Unable to record entry.");
    }
    passStatusHeading.textContent = "Entry recorded";
    passMessage.textContent = `Booking ${result.bookingId} has been checked in.`;
    checkInMessage.textContent = "";
    checkInButton.hidden = true;
  } catch (error) {
    checkInMessage.textContent = error.message;
    checkInButton.disabled = false;
  }
});

if (passToken && /^[a-f0-9]{64}$/.test(passToken)) {
  window.location.replace(`turf.html#checkInToken=${encodeURIComponent(passToken)}`);
} else {
  loadEntryPass();
}
