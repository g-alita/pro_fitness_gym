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
const slotHead = document.getElementById("slot-head");
const slotRows = document.getElementById("slot-rows");
const slotHelp = document.getElementById("slot-help");
const priceGuide = document.getElementById("price-guide");
const turfRulesList = document.getElementById("turf-rules-list");
const heroPhotoPlaceholder = document.getElementById("hero-photo-placeholder");
const turfSlides = [
  { src: "photos/truf.jpeg", position: "center 62%" },
  { src: "photos/turf-2.jpg", position: "center" },
  { src: "photos/turf-3.jpg", position: "center" }
];
const regularTimeSlots = ["6:00 AM", "7:00 AM", "8:00 AM", "4:00 PM", "5:00 PM", "6:00 PM", "7:00 PM", "8:00 PM"];
const tournamentTimeSlots = ["6:00 AM - 12:00 PM", "3:00 PM - 11:00 PM"];
const regularSlotPrices = new Map([
  ["6:00 AM", 900], ["7:00 AM", 900], ["8:00 AM", 900], ["4:00 PM", 900],
  ["5:00 PM", 1200], ["6:00 PM", 1200], ["7:00 PM", 1200], ["8:00 PM", 1200]
]);
const tournamentSlotPrices = new Map([
  ["6:00 AM - 12:00 PM", 6000],
  ["3:00 PM - 11:00 PM", 8000]
]);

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

function getSelectedBookingType() {
  return bookingForm.querySelector('input[name="bookingType"]:checked').value;
}

function getTimeSlotsForType(type = getSelectedBookingType()) {
  return type === "Tournament" ? tournamentTimeSlots : regularTimeSlots;
}

function getPriceForSlot(time, type = getSelectedBookingType()) {
  return (type === "Tournament" ? tournamentSlotPrices : regularSlotPrices).get(time) || 0;
}

function getMinimumBookingDate(type = getSelectedBookingType()) {
  return type === "Tournament" ? addDaysToDateKey(todayKey, 7) : todayKey;
}

function restoreBookingDraft() {
  try {
    const savedBooking = JSON.parse(sessionStorage.getItem(bookingStorageKey) || "null");
    if (!savedBooking || !["Group", "Tournament"].includes(savedBooking.type) ||
        !Array.isArray(savedBooking.slots)) return;
    const savedTimeSlots = getTimeSlotsForType(savedBooking.type);
    const bookingTypeInput = bookingForm.querySelector(
      `input[name="bookingType"][value="${savedBooking.type}"]`
    );
    if (!bookingTypeInput) return;
    bookingTypeInput.checked = true;
    document.querySelectorAll(".type-option").forEach((option) => {
      option.classList.toggle("is-selected", option.querySelector("input").checked);
    });
    let firstSelectedDate = null;
    savedBooking.slots.forEach((slot) => {
      if (!slot || typeof slot.date !== "string" ||
          !/^\d{4}-\d{2}-\d{2}$/.test(slot.date) ||
          !savedTimeSlots.includes(slot.time)) return;
      const daySlots = selectedSlots.get(slot.date) || new Set();
      daySlots.add(slot.time);
      selectedSlots.set(slot.date, daySlots);
      if (!firstSelectedDate || slot.date < firstSelectedDate) firstSelectedDate = slot.date;
    });
    if (firstSelectedDate) {
      selectedDate = new Date(`${firstSelectedDate}T00:00:00`);
      displayedMonth = new Date(selectedDate.getFullYear(), selectedDate.getMonth(), 1);
    }
  } catch (error) {
    console.error("Unable to restore the saved turf booking:", error);
  }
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

restoreBookingDraft();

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
    "Booked status reflects reservations saved in the system. Individual email requests are not held until the team confirms them.",
    "Only available slots can be selected. Booked slots are marked Booked, and dates with no available slots are unavailable.",
    "Please arrive a few minutes before your session and wear suitable sports shoes."
  ];

  if (type === "Tournament") {
    rules.unshift(
      "Tournament bookings must be made at least 7 days before the selected date.",
      "Choose one or both sessions: 6:00 AM–12:00 PM for ₹6,000, or 3:00 PM–11:00 PM for ₹8,000.",
      "A date is unavailable when both tournament sessions, or an overlapping turf session, are booked."
    );
    slotHelp.textContent = "Select one or both available tournament sessions.";
    renderPriceGuide([
      ["6:00 AM–12:00 PM", "₹6,000 / session"],
      ["3:00 PM–11:00 PM", "₹8,000 / session"]
    ]);
  } else {
    rules.unshift(
      "Group and Individual sessions can be booked until 30 minutes before the session starts.",
      "Session prices are ₹900 for 6:00 AM–4:00 PM starts and ₹1,200 from 5:00 PM onwards."
    );
    if (type === "Individual") {
      rules.push("Email your Individual booking inquiry; staff will handle the slot manually and confirm it with you.");
      slotHelp.textContent = "Select an available session; your Individual request will open in your email app.";
      submitButton.innerHTML = '<i class="far fa-envelope" aria-hidden="true"></i> Email booking inquiry';
    } else {
      rules.push("Select up to 100 sessions for a Group booking.");
      slotHelp.textContent = "Select one or more available sessions. Group bookings are confirmed on the booking details page.";
      submitButton.innerHTML = '<i class="far fa-check-circle" aria-hidden="true"></i> Continue to confirm booking';
    }
    renderPriceGuide([
      ["6:00 AM–4:00 PM starts", "₹900 / session"],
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
    dayButton.setAttribute("aria-label", `${dateLabel}.${availabilityLabel}`);
    dayButton.disabled = unavailable;
    if (fullyBooked) dayButton.classList.add("is-fully-booked");

    if (!unavailable) {
      dayButton.addEventListener("click", () => {
        selectedDate = date;
        renderCalendar();
        renderTimeSlots();
        showTurfView(0);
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

  selectedDateLabel.textContent = `Selected: ${selectedDate.toLocaleDateString(undefined, {
    weekday: "long",
    month: "long",
    day: "numeric",
    year: "numeric"
  })}`;
}

function renderTimeSlots() {
  slotHead.replaceChildren();
  slotRows.replaceChildren();
  const type = getSelectedBookingType();
  const timeSlots = getTimeSlotsForType(type);

  const dateHeading = document.createElement("th");
  dateHeading.scope = "col";
  dateHeading.textContent = "Date";
  slotHead.appendChild(dateHeading);

  timeSlots.forEach((time) => {
    const heading = document.createElement("th");
    heading.scope = "col";
    heading.textContent = time;
    slotHead.appendChild(heading);
  });

  for (let dayOffset = 0; dayOffset < 7; dayOffset += 1) {
    const date = new Date(selectedDate);
    date.setDate(selectedDate.getDate() + dayOffset);
    const dateKey = getDateKey(date);
    const dateAvailability = availabilityByDate.get(dateKey);
    const row = document.createElement("tr");
    const dateCell = document.createElement("td");
    dateCell.textContent = date.toLocaleDateString(undefined, {
      weekday: "short",
      month: "short",
      day: "numeric"
    });
    const fullyBooked = Boolean(
      dateAvailability?.slots.length &&
      dateAvailability.slots.every((slot) => slot.status === "booked")
    );
    if (!availabilityLoading && !dateAvailability?.slots.some((slot) => slot.available)) {
      const status = document.createElement("span");
      status.className = "day-status";
      status.textContent = fullyBooked
        ? "Unavailable"
        : dateKey === todayKey && hasOnlyCutoffSlots(dateAvailability)
          ? "No remaining slots today"
          : "No available slots";
      dateCell.appendChild(status);
    }
    row.appendChild(dateCell);

    timeSlots.forEach((time) => {
      const cell = document.createElement("td");
      const slotAvailability = dateAvailability?.slots.find((slot) => slot.time === time);
      if (slotAvailability?.status === "booked") {
        const status = document.createElement("span");
        status.className = "slot-booked";
        status.textContent = "Booked";
        cell.appendChild(status);
      } else {
        const button = document.createElement("button");
        const isSelected = selectedSlots.get(dateKey)?.has(time) || false;
        const isAvailable = Boolean(!availabilityLoading && !availabilityError && slotAvailability?.available);
        button.type = "button";
        button.className = "time-slot";
        button.disabled = !isAvailable;
        button.setAttribute(
          "aria-label",
          `${isAvailable ? (isSelected ? "Deselect" : "Select") : "Unavailable"} ${time} on ${date.toLocaleDateString()}`
        );
        button.setAttribute("aria-pressed", String(isSelected));
        if (isSelected) button.classList.add("is-selected");
        button.addEventListener("click", () => {
          if (!slotAvailability?.available) return;
          let daySlots = selectedSlots.get(dateKey);
          if (!daySlots) {
            daySlots = new Set();
            selectedSlots.set(dateKey, daySlots);
          }
          if (daySlots.has(time)) {
            daySlots.delete(time);
            if (!daySlots.size) selectedSlots.delete(dateKey);
          } else {
            daySlots.add(time);
          }
          const selected = selectedSlots.get(dateKey)?.has(time) || false;
          button.classList.toggle("is-selected", selected);
          button.setAttribute("aria-pressed", String(selected));
          saveBookingDraft();
        });
        cell.appendChild(button);
      }
      row.appendChild(cell);
    });
    slotRows.appendChild(row);
  }

  if (availabilityError) {
    slotHelp.textContent = availabilityError;
    slotHelp.classList.add("is-error");
  } else {
    slotHelp.classList.remove("is-error");
  }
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

bookingForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  bookingMessage.textContent = "";
  const refreshed = await loadAvailabilityForMonth();
  if (!refreshed || availabilityError) {
    bookingMessage.textContent = "Current availability could not be verified. Please try again.";
    return;
  }

  const hasSelectedSlots = [...selectedSlots.values()].some((daySlots) => daySlots.size > 0);
  if (!hasSelectedSlots) {
    bookingMessage.textContent = "Please select at least one time slot to continue.";
    return;
  }

  const selectedType = bookingForm.querySelector('input[name="bookingType"]:checked').value;
  const slots = [...selectedSlots.entries()]
    .sort(([firstDate], [secondDate]) => firstDate.localeCompare(secondDate))
    .flatMap(([date, times]) => [...times]
      .sort((first, second) =>
        getTimeSlotsForType(selectedType).indexOf(first) - getTimeSlotsForType(selectedType).indexOf(second)
      )
      .map((time) => ({ date, time })));

  if (selectedType !== "Individual") {
    if (slots.length > 100) {
      bookingMessage.textContent = "Group and tournament checkout supports up to 100 selected slots per booking.";
      return;
    }
    if (!saveBookingDraft()) return;
    window.location.href = "turf-booking-details.html";
    return;
  }

  const bookingDetails = [...selectedSlots.entries()]
    .sort(([firstDate], [secondDate]) => firstDate.localeCompare(secondDate))
    .map(([dateKey, times]) => {
      const date = new Date(`${dateKey}T00:00:00`).toLocaleDateString(undefined, { dateStyle: "long" });
      const orderedTimes = [...times].sort((first, second) =>
        getTimeSlotsForType(selectedType).indexOf(first) - getTimeSlotsForType(selectedType).indexOf(second)
      );
      return `${date}: ${orderedTimes.join(", ")}`;
    })
    .join("\n");
  const subject = encodeURIComponent("Pro Fitness Turf booking request");
  const body = encodeURIComponent(
    `Hello Pro Fitness,\n\nI would like to request a turf booking.\n\nType: ${selectedType}\nRequested slots:\n${bookingDetails}\n\nPlease confirm availability and booking details.`
  );
  bookingMessage.textContent = "Opening your email app to send this request. Your booking is not confirmed until the team replies.";
  window.location.href = `mailto:profitnessgym26@gmail.com?subject=${subject}&body=${body}`;
});
