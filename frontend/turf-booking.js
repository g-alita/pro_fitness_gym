const heroPhoto = document.querySelector(".hero-photo");
const carouselDots = [...document.querySelectorAll(".carousel-dot")];
const bookingForm = document.getElementById("booking-form");
const bookingMessage = document.getElementById("booking-message");
const menu = document.querySelector(".nav-links");
const navbar = document.querySelector("nav");
const monthLabel = document.getElementById("calendar-month");
const calendarDays = document.getElementById("calendar-days");
const previousMonthButton = document.getElementById("previous-month");
const nextMonthButton = document.getElementById("next-month");
const selectedDateLabel = document.getElementById("selected-date-label");
const slotOptions = document.getElementById("slot-options");
const selectionSummary = document.getElementById("selection-summary");
const selectionSummaryLabel = document.getElementById("selection-summary-label");
const selectedSlotList = document.getElementById("selected-slot-list");
const slotHelp = document.getElementById("slot-help");
const priceGuide = document.getElementById("price-guide");
const turfRulesList = document.getElementById("turf-rules-list");
const heroPhotoPlaceholder = document.getElementById("hero-photo-placeholder");
const individualBookingDialog = document.getElementById("individual-booking-dialog");
const individualBookingForm = document.getElementById("individual-booking-form");
const individualSelectedSlots = document.getElementById("individual-selected-slots");
const individualEstimatedPrice = document.getElementById("individual-estimated-price");
const individualDialogMessage = document.getElementById("individual-dialog-message");
const turfSlides = [
  { src: "photos/truf.jpeg", position: "center 62%" },
  { src: "photos/turf-2.jpg", position: "center" },
  { src: "photos/turf-3.jpg", position: "center" }
];
const indianCurrency = new Intl.NumberFormat("en-IN", {
  style: "currency",
  currency: "INR",
  minimumFractionDigits: 2,
  maximumFractionDigits: 2
});
function getIndiaDateKey(date = new Date()) {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Kolkata",
    year: "numeric",
    month: "2-digit",
    day: "2-digit"
  }).formatToParts(date);
  const values = Object.fromEntries(parts.map(({ type, value }) => [type, value]));
  return `${values.year}-${values.month}-${values.day}`;
}

function dateFromKey(dateKey) {
  const [year, month, day] = dateKey.split("-").map(Number);
  return new Date(year, month - 1, day);
}

function addDaysToDateKey(dateKey, days) {
  const date = new Date(`${dateKey}T00:00:00.000Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

const todayKey = getIndiaDateKey();
const today = dateFromKey(todayKey);
let activeView = 0;
let displayedMonth = new Date(today.getFullYear(), today.getMonth(), 1);
let selectedDate = new Date(today);
const selectedSlots = new Map();
const availabilityByDate = new Map();
const bookingStorageKey = "proFitnessTurfBooking";
let availabilityLoading = true;
let availabilityError = "";
let availabilityRequestId = 0;
let individualRequestSlots = [];
let slotCatalog = [];

try {
  sessionStorage.removeItem(bookingStorageKey);
} catch (error) {
  console.error("Unable to clear the previous turf booking draft:", error);
}

function getSelectedBookingType() {
  return bookingForm.querySelector('input[name="bookingType"]:checked').value;
}

function getTimeSlotsForType() {
  return slotCatalog.map((slot) => slot.time);
}

function getPriceForSlot(time) {
  return slotCatalog.find((slot) => slot.time === time)?.priceInRupees || 0;
}

function getMinimumBookingDate(type = getSelectedBookingType()) {
  return type === "Tournament" ? addDaysToDateKey(todayKey, 7) : todayKey;
}

function saveBookingDraft() {
  const selectedType = bookingForm.querySelector('input[name="bookingType"]:checked').value;
  if (selectedType === "Individual") {
    try {
      sessionStorage.removeItem(bookingStorageKey);
    } catch (error) {
      console.error("Unable to clear the saved turf booking:", error);
    }
    return true;
  }

  const slots = [...selectedSlots.entries()]
    .flatMap(([date, times]) => [...times].map((time) => ({ date, time })));
  if (!slots.length) {
    try {
      sessionStorage.removeItem(bookingStorageKey);
      return true;
    } catch (error) {
      console.error("Unable to clear the saved turf booking:", error);
      bookingMessage.textContent = "Unable to update saved slots. Please enable browser storage and try again.";
      return false;
    }
  }
  try {
    sessionStorage.setItem(bookingStorageKey, JSON.stringify({ type: selectedType, slots }));
    return true;
  } catch (error) {
    console.error("Unable to save the turf booking:", error);
    bookingMessage.textContent = "Unable to save your slot changes. Please enable browser storage and try again.";
    return false;
  }
}

function showTurfView(index) {
  activeView = index;
  const slide = turfSlides[index];
  const image = new Image();
  heroPhoto.style.backgroundPosition = slide.position;
  heroPhoto.style.transform = "scale(1.04)";
  heroPhotoPlaceholder.hidden = true;
  image.onload = () => {
    if (activeView === index) {
      heroPhoto.style.backgroundImage = `url("${slide.src}")`;
    }
  };
  image.onerror = () => {
    if (activeView === index) {
      heroPhoto.style.backgroundImage = "linear-gradient(135deg, #123b45, #102b46)";
      heroPhotoPlaceholder.textContent = `Add this image to the frontend folder: ${slide.src}`;
      heroPhotoPlaceholder.hidden = false;
    }
  };
  image.src = slide.src;
  carouselDots.forEach((dot, dotIndex) => {
    const isActive = dotIndex === index;
    dot.classList.toggle("is-active", isActive);
    dot.setAttribute("aria-pressed", String(isActive));
  });
}

carouselDots.forEach((dot, index) => {
  dot.addEventListener("click", () => showTurfView(index));
});

if (!window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
  window.setInterval(() => showTurfView((activeView + 1) % turfSlides.length), 5000);
}

function toggleMenu() {
  menu.classList.toggle("show");
}

window.toggleMenu = toggleMenu;
menu.addEventListener("click", (event) => {
  if (event.target.closest("a[href]")) menu.classList.remove("show");
});

function updateScrollNavbar() {
  navbar.classList.toggle("scrolled", window.scrollY > 50);
}

window.addEventListener("scroll", updateScrollNavbar, { passive: true });
updateScrollNavbar();

document.querySelectorAll('input[name="bookingType"]').forEach((input) => {
  input.addEventListener("change", () => {
    document.querySelectorAll(".type-option").forEach((option) => {
      option.classList.toggle("is-selected", option.querySelector("input").checked);
    });
    selectedSlots.clear();
    availabilityByDate.clear();
    slotCatalog = [];
    renderSelectedSlots();
    const minimumDate = getMinimumBookingDate();
    if (getDateKey(selectedDate) < minimumDate) {
      selectedDate = dateFromKey(minimumDate);
      displayedMonth = new Date(selectedDate.getFullYear(), selectedDate.getMonth(), 1);
    }
    renderBookingTypeInformation();
    saveBookingDraft();
    loadAvailabilityForMonth();
  });
});

function renderBookingTypeInformation() {
  const type = getSelectedBookingType();
  const submitButton = bookingForm.querySelector('button[type="submit"]');
  const rules = [
    "Please arrive 15 mins before your slot.",
    "Each session is 60 minutes long, including warm-up and cooldown.",
    "Only available slots can be selected. Booked slots are marked Booked, and dates with no available slots are unavailable.",
    "Please bring your own shoes, towel and water bottle."
  ];

  if (type === "Tournament") {
    rules.unshift(
      "Tournament bookings must be made at least 7 days before the selected date.",
      "Choose one or both sessions: 6:00 AM–12:00 PM for ₹6,000, or 3:00 PM–11:00 PM for ₹8,000.",
      
    );
    slotHelp.textContent = "Select one or both available tournament sessions.";
    renderPriceGuide([
      ["6:00 AM–12:00 PM", "₹6,000 / session"],
      ["3:00 PM–11:00 PM", "₹8,000 / session"]
    ]);
  } else {
    rules.unshift(
      "Group and Individual sessions can be booked until 30 minutes before the session starts.",
      "Session prices are ₹800 for 6:00 AM–4:00 PM starts and ₹1,200 from 5:00 PM onwards."
    );
    if (type === "Individual") {
      rules.push("Submit an Individual booking inquiry; staff will review availability and confirm it by email.");
      slotHelp.textContent = "Select an available session, then add your contact details in the booking dialog.";
      submitButton.innerHTML = '<i class="far fa-envelope" aria-hidden="true"></i> Email booking inquiry';
    } else {
      rules.push("Select up to 100 sessions for a Group booking.");
      slotHelp.textContent = "Select one or more available sessions. Group bookings are confirmed on the booking details page.";
      submitButton.innerHTML = '<i class="far fa-check-circle" aria-hidden="true"></i> Continue to confirm booking';
    }
    renderPriceGuide([
      ["6:00 AM–4:00 PM starts", "₹800 / session"],
      ["5:00 PM onwards", "₹1,200 / session"]
    ]);
  }

  turfRulesList.replaceChildren(...rules.map((text) => {
    const item = document.createElement("li");
    item.textContent = text;
    return item;
  }));
}

function renderPriceGuide(prices) {
  priceGuide.replaceChildren(...prices.map(([label, price]) => {
    const item = document.createElement("p");
    const labelElement = document.createElement("span");
    const priceElement = document.createElement("strong");
    labelElement.textContent = label;
    priceElement.textContent = price;
    item.append(labelElement, priceElement);
    return item;
  }));
}

function hasOnlyCutoffSlots(dateAvailability) {
  return Boolean(
    dateAvailability?.slots.length &&
    dateAvailability.slots.every((slot) => slot.status === "cutoff")
  );
}

function renderCalendar() {
  const year = displayedMonth.getFullYear();
  const month = displayedMonth.getMonth();
  const firstWeekday = new Date(year, month, 1).getDay();
  const daysInMonth = new Date(year, month + 1, 0).getDate();
  const currentMonthIsToday = year === today.getFullYear() && month === today.getMonth();

  monthLabel.textContent = displayedMonth.toLocaleDateString(undefined, {
    month: "long",
    year: "numeric"
  });
  previousMonthButton.disabled = currentMonthIsToday;
  calendarDays.replaceChildren();

  for (let index = 0; index < firstWeekday; index += 1) {
    const emptyCell = document.createElement("span");
    emptyCell.className = "calendar-day is-empty";
    emptyCell.setAttribute("aria-hidden", "true");
    calendarDays.appendChild(emptyCell);
  }

  for (let day = 1; day <= daysInMonth; day += 1) {
    const date = new Date(year, month, day);
    const dateKey = getDateKey(date);
    const dateAvailability = availabilityByDate.get(dateKey);
    const fullyBooked = Boolean(
      dateAvailability?.slots.length &&
      dateAvailability.slots.every((slot) => slot.status === "booked")
    );
    const selectedCount = selectedSlots.get(dateKey)?.size || 0;
    const beforeMinimumDate = dateKey < getMinimumBookingDate();
    const hasAvailableSlots = Boolean(dateAvailability?.slots.some((slot) => slot.available));
    const noRemainingSlotsToday = dateKey === todayKey && hasOnlyCutoffSlots(dateAvailability);
    const unavailable = dateKey < todayKey || beforeMinimumDate ||
      availabilityLoading || Boolean(availabilityError) || !hasAvailableSlots;
    const dayButton = document.createElement("button");
    dayButton.type = "button";
    dayButton.className = "calendar-day";
    dayButton.textContent = String(day);
    const dateLabel = date.toLocaleDateString(undefined, {
      weekday: "long",
      month: "long",
      day: "numeric",
      year: "numeric"
    });
    const availabilityLabel = fullyBooked
      ? " Fully booked."
      : noRemainingSlotsToday
        ? " No remaining slots today; check upcoming dates."
      : beforeMinimumDate
        ? " Tournament booking opens at least 7 days before the session."
        : hasAvailableSlots
          ? ""
          : " Unavailable.";
    dayButton.setAttribute(
      "aria-label",
      `${dateLabel}.${availabilityLabel}${selectedCount ? ` ${selectedCount} slot${selectedCount === 1 ? "" : "s"} selected.` : ""}`
    );
    dayButton.disabled = unavailable;
    if (fullyBooked) dayButton.classList.add("is-fully-booked");
    if (selectedCount) dayButton.classList.add("has-selection");

    if (!unavailable) {
      dayButton.addEventListener("click", () => {
        selectedDate = date;
        renderCalendar();
        renderTimeSlots();
      });
    }

    if (date.getTime() === today.getTime()) dayButton.classList.add("is-today");
    if (date.getTime() === selectedDate.getTime()) {
      dayButton.classList.add("is-selected");
      dayButton.setAttribute("aria-pressed", "true");
    } else {
      dayButton.setAttribute("aria-pressed", "false");
    }
    calendarDays.appendChild(dayButton);
  }

}

function renderTimeSlots() {
  slotOptions.replaceChildren();
  const dateKey = getDateKey(selectedDate);
  const dateAvailability = availabilityByDate.get(dateKey);
  selectedDateLabel.textContent = selectedDate.toLocaleDateString(undefined, {
    weekday: "long",
    month: "long",
    day: "numeric",
    year: "numeric"
  });
  if (availabilityError) {
    slotHelp.textContent = availabilityError;
    slotHelp.classList.add("is-error");
    return;
  }
  slotHelp.classList.remove("is-error");
  if (availabilityLoading) {
    slotHelp.textContent = "Loading live slot availability…";
    return;
  }
  if (!dateAvailability || !dateAvailability.slots.length) {
    slotHelp.textContent = "No slots are available for this date. Choose another date.";
    return;
  }

  dateAvailability.slots.forEach((slot) => {
    const button = document.createElement("button");
    const timeLabel = document.createElement("strong");
    const priceLabel = document.createElement("span");
    const statusLabel = document.createElement("small");
    const isSelected = selectedSlots.get(dateKey)?.has(slot.time) || false;
    button.type = "button";
    button.className = "time-slot";
    button.dataset.time = slot.time;
    button.disabled = !slot.available;
    button.setAttribute("aria-pressed", String(isSelected));
    button.setAttribute(
      "aria-label",
      `${slot.available ? (isSelected ? "Deselect" : "Select") : slot.status === "booked" ? "Booked" : "Unavailable"} ${slot.time}, ${indianCurrency.format(slot.priceInRupees)}`
    );
    if (isSelected) button.classList.add("is-selected");
    if (!slot.available) button.classList.add("is-unavailable");
    timeLabel.textContent = slot.time;
    priceLabel.textContent = indianCurrency.format(slot.priceInRupees);
    statusLabel.textContent = slot.available ? (isSelected ? "Selected" : "Available")
      : slot.status === "booked" ? "Booked" : "Unavailable";
    button.append(timeLabel, priceLabel, statusLabel);
    button.addEventListener("click", () => {
      if (!slot.available) return;
      let daySlots = selectedSlots.get(dateKey);
      if (!daySlots) {
        daySlots = new Set();
        selectedSlots.set(dateKey, daySlots);
      }
      if (daySlots.has(slot.time)) {
        daySlots.delete(slot.time);
        if (!daySlots.size) selectedSlots.delete(dateKey);
      } else {
        daySlots.add(slot.time);
      }
      saveBookingDraft();
      renderCalendar();
      renderTimeSlots();
      renderSelectedSlots();
      const focusedButton = [...slotOptions.querySelectorAll(".time-slot")]
        .find((candidate) => candidate.dataset.time === slot.time);
      focusedButton?.focus();
    });
    slotOptions.appendChild(button);
  });

  if (!dateAvailability.slots.some((slot) => slot.available)) {
    slotHelp.textContent = dateKey === todayKey && hasOnlyCutoffSlots(dateAvailability)
      ? "No remaining slots today. Check upcoming dates."
      : "No available slots. Choose another date.";
  } else {
    slotHelp.textContent = "Choose one or more sessions. Select another calendar date to add sessions on other days.";
  }
}

function renderSelectedSlots() {
  const slots = [...selectedSlots.entries()]
    .sort(([first], [second]) => first.localeCompare(second))
    .flatMap(([date, times]) => [...times]
      .sort((first, second) => getTimeSlotsForType().indexOf(first) - getTimeSlotsForType().indexOf(second))
      .map((time) => ({ date, time })));
  const total = slots.reduce((sum, slot) => sum + getPriceForSlot(slot.time), 0);
  selectionSummary.hidden = !slots.length;
  selectedSlotList.replaceChildren();
  selectionSummaryLabel.textContent =
    `${slots.length} session${slots.length === 1 ? "" : "s"} selected · ${indianCurrency.format(total)} · Review selection`;
  slots.forEach(({ date, time }) => {
    const item = document.createElement("li");
    const label = document.createElement("span");
    label.textContent = `${formatTurfDate(date)} · ${time} — ${indianCurrency.format(getPriceForSlot(time))}`;
    item.appendChild(label);
    selectedSlotList.appendChild(item);
  });
}

function getDateKey(date) {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

function pruneUnavailableSelections() {
  let removed = false;
  for (const [date, times] of [...selectedSlots.entries()]) {
    const dateAvailability = availabilityByDate.get(date);
    if (!dateAvailability) continue;
    for (const time of [...times]) {
      if (!dateAvailability.slots.find((slot) => slot.time === time)?.available) {
        times.delete(time);
        removed = true;
      }
    }
    if (!times.size) selectedSlots.delete(date);
  }
  if (removed) {
    saveBookingDraft();
    bookingMessage.textContent = "A selected slot is no longer available and has been removed. Please review your selection.";
  }
}

async function loadAvailabilityForMonth() {
  const requestId = ++availabilityRequestId;
  const startDate = getDateKey(new Date(displayedMonth.getFullYear(), displayedMonth.getMonth(), 1));
  const type = getSelectedBookingType();
  availabilityLoading = true;
  availabilityError = "";
  slotHelp.textContent = "Loading live slot availability…";
  renderCalendar();
  renderTimeSlots();

  const query = new URLSearchParams({ startDate, days: "42", type });
  try {
    const response = await window.proFitnessApiFetch(
      `${window.PRO_FITNESS_API_ROUTES.turfSlots}?${query.toString()}`
    );
    const result = await response.json();
    if (!response.ok || result.success !== true || !Array.isArray(result.dates)) {
      throw new Error(result.message || "Unable to load live turf availability.");
    }
    if (requestId !== availabilityRequestId) return false;
    const catalog = result.dates[0]?.slots;
    if (!Array.isArray(catalog) || !catalog.length ||
        catalog.some((slot) => typeof slot.time !== "string" ||
          !Number.isFinite(slot.priceInRupees) || slot.priceInRupees < 0)) {
      throw new Error("The turf availability response has an invalid slot catalog.");
    }

    slotCatalog = catalog.map(({ time, priceInRupees }) => ({ time, priceInRupees }));
    result.dates.forEach((dateAvailability) => {
      if (typeof dateAvailability.date === "string" && Array.isArray(dateAvailability.slots)) {
        availabilityByDate.set(dateAvailability.date, dateAvailability);
      }
    });
    availabilityLoading = false;
    pruneUnavailableSelections();
    renderBookingTypeInformation();
    renderCalendar();
    renderTimeSlots();
    renderSelectedSlots();
    return true;
  } catch (error) {
    if (requestId !== availabilityRequestId) return false;
    console.error("Unable to load turf slot availability:", error);
    availabilityLoading = false;
    availabilityError = "Unable to load live availability. Refresh the page and try again.";
    renderCalendar();
    renderTimeSlots();
    return false;
  }
}

previousMonthButton.addEventListener("click", () => {
  displayedMonth = new Date(displayedMonth.getFullYear(), displayedMonth.getMonth() - 1, 1);
  loadAvailabilityForMonth();
});

nextMonthButton.addEventListener("click", () => {
  displayedMonth = new Date(displayedMonth.getFullYear(), displayedMonth.getMonth() + 1, 1);
  loadAvailabilityForMonth();
});

renderBookingTypeInformation();
renderCalendar();
renderTimeSlots();
loadAvailabilityForMonth();
window.addEventListener("focus", () => loadAvailabilityForMonth());

function formatTurfDate(dateKey) {
  return new Date(`${dateKey}T00:00:00`).toLocaleDateString(undefined, {
    weekday: "long",
    month: "long",
    day: "numeric",
    year: "numeric"
  });
}

function openIndividualBookingDialog(slots) {
  individualRequestSlots = slots;
  individualSelectedSlots.replaceChildren();
  const estimatedTotal = slots.reduce((total, slot) => {
    const price = getPriceForSlot(slot.time);
    const item = document.createElement("li");
    const details = document.createElement("span");
    const priceLabel = document.createElement("strong");
    details.textContent = `${formatTurfDate(slot.date)} · ${slot.time}`;
    priceLabel.textContent = indianCurrency.format(price);
    item.append(details, priceLabel);
    individualSelectedSlots.appendChild(item);
    return total + price;
  }, 0);

  individualEstimatedPrice.textContent = indianCurrency.format(estimatedTotal);
  individualDialogMessage.textContent = "";
  individualBookingForm.reset();
  individualBookingDialog.showModal();
}

document.getElementById("close-individual-dialog").addEventListener("click", () => {
  individualBookingDialog.close();
});

individualBookingForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  const nameField = document.getElementById("individual-name");
  const name = nameField.value.trim();
  nameField.setCustomValidity(name.length >= 2 ? "" : "Enter a name with at least 2 characters.");
  if (!individualBookingForm.reportValidity()) return;

  const formData = new FormData(individualBookingForm);
  const email = String(formData.get("email") || "").trim();
  const phone = String(formData.get("phone") || "").trim();
  const participants = String(formData.get("participants") || "").trim();
  const estimatedTotal = individualRequestSlots.reduce(
    (total, slot) => total + getPriceForSlot(slot.time),
    0
  );
  const requestedSlots = individualRequestSlots.map((slot) =>
    `${formatTurfDate(slot.date)} · ${slot.time} — ${indianCurrency.format(getPriceForSlot(slot.time))}`
  ).join("\n");
  const body = [
    `Name: ${name}`,
    `Email: ${email}`,
    `WhatsApp number: ${phone}`,
    `Participants: ${participants}`,
    "Requested slots:",
    requestedSlots,
    `Estimated slot price (GST and service charges not included): ${indianCurrency.format(estimatedTotal)}`,
    "",
    "Please confirm availability and final booking details."
  ].join("\n");
  if (body.length > 2000) {
    individualDialogMessage.classList.remove("is-success");
    individualDialogMessage.textContent =
      "This request is too long to send. Please reduce the number of selected slots.";
    return;
  }

  const submitButton = individualBookingForm.querySelector('button[type="submit"]');
  const originalButtonMarkup = submitButton.innerHTML;
  submitButton.disabled = true;
  submitButton.textContent = "Sending inquiry…";
  individualDialogMessage.classList.remove("is-success");
  individualDialogMessage.textContent = "Sending your inquiry…";

  let emailSent = false;
  try {
    const response = await window.proFitnessApiFetch(window.PRO_FITNESS_API_ROUTES.contact, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        name,
        phone,
        fitnessGoal: "Individual turf booking",
        message: body,
        membershipPlan: ""
      })
    });
    const result = await response.json();
    if (!response.ok || result.success !== true) {
      throw new Error(result.message || "Unable to send your inquiry right now. Please try again.");
    }

    emailSent = true;
    individualDialogMessage.classList.add("is-success");
    individualDialogMessage.textContent = "Email sent successfully. We’ll contact you soon.";
    window.setTimeout(() => window.location.reload(), 2500);
  } catch (error) {
    console.error("Individual turf inquiry email failed:", error);
    individualDialogMessage.textContent = error.message ||
      "Unable to send your inquiry right now. Please try again.";
  } finally {
    if (!emailSent) {
      submitButton.disabled = false;
      submitButton.innerHTML = originalButtonMarkup;
    }
  }
});

bookingForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  bookingMessage.textContent = "";
  const selectedType = bookingForm.querySelector('input[name="bookingType"]:checked').value;
  const hasSelectedSlots = [...selectedSlots.values()].some((daySlots) => daySlots.size > 0);
  if (!hasSelectedSlots) {
    bookingMessage.textContent = "Please select at least one time slot to continue.";
    return;
  }

  const getSelectedSlots = () => [...selectedSlots.entries()]
    .sort(([firstDate], [secondDate]) => firstDate.localeCompare(secondDate))
    .flatMap(([date, times]) => [...times]
      .sort((first, second) =>
      getTimeSlotsForType().indexOf(first) - getTimeSlotsForType().indexOf(second)
      )
      .map((time) => ({ date, time })));

  const refreshed = await loadAvailabilityForMonth();
  if (!refreshed || availabilityError) {
    bookingMessage.textContent = "Current availability could not be verified. Please try again.";
    return;
  }

  const hasAvailableSelection = [...selectedSlots.values()].some((daySlots) => daySlots.size > 0);
  if (!hasAvailableSelection) {
    bookingMessage.textContent = "Your selected slots are no longer available. Please choose another time.";
    return;
  }

  const slots = getSelectedSlots();
  if (selectedType === "Individual") {
    openIndividualBookingDialog(slots);
    return;
  }

  if (slots.length > 100) {
    bookingMessage.textContent = "Group and tournament checkout supports up to 100 selected slots per booking.";
    return;
  }
  if (!saveBookingDraft()) return;
  window.location.href = "turf-booking-details.html";
});
