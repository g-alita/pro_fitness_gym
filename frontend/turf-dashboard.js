const accessStatus = document.getElementById("turf-access-status");
const dashboard = document.getElementById("turf-dashboard");
const alertBox = document.getElementById("turf-alert");
const calendarDays = document.getElementById("calendar-days");
const calendarWeekdays = document.getElementById("calendar-weekdays");
const bookingRows = document.getElementById("booking-rows");
const bookingsEmpty = document.getElementById("bookings-empty");
const scannerCard = document.getElementById("scanner-card");
const scannerStatus = document.getElementById("scanner-status");
const qrVideo = document.getElementById("qr-video");
const scanButton = document.getElementById("scan-qr-button");
const monthNames = new Intl.DateTimeFormat("en-IN", {
  month: "long",
  year: "numeric",
  timeZone: "UTC"
});
const currency = new Intl.NumberFormat("en-IN", {
  style: "currency",
  currency: "INR",
  maximumFractionDigits: 2
});
const STAFF_ROLE_LABELS = Object.freeze({
  trainer: "Trainer",
  receptionist: "Receptionist",
  "turf-staff": "Turf Staff"
});

let currentSession = null;
let monthData = null;
let selectedDate = getIndiaDateKey();
let activeMonth = selectedDate.slice(0, 7);
let cameraStream = null;
let cameraFrame = 0;
let verificationInProgress = false;

function getIndiaDateKey(date = new Date()) {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Kolkata",
    year: "numeric",
    month: "2-digit",
    day: "2-digit"
  }).formatToParts(date);
  const values = Object.fromEntries(parts
    .filter((part) => part.type !== "literal")
    .map(({ type, value }) => [type, value]));
  return `${values.year}-${values.month}-${values.day}`;
}

function setAlert(message, isError = false) {
  alertBox.textContent = message;
  alertBox.classList.toggle("is-error", isError);
  alertBox.hidden = !message;
}

function getCanVerify() {
  return currentSession?.role === "admin" ||
    (currentSession?.role === "staff" && currentSession.staffRole === "turf-staff");
}

function getReturnUrl(token) {
  const returnPath = `${window.location.pathname}#checkInToken=${encodeURIComponent(token)}`;
  return `signin-staff.html?role=turf-staff&next=${encodeURIComponent(returnPath)}`;
}

function clearCheckInQuery() {
  window.history.replaceState(null, "", window.location.pathname);
}

function showLoginRedirect(token) {
  window.location.replace(token ? getReturnUrl(token) : "signin-user.html");
}

function renderCalendar() {
  if (!monthData) return;
  const [year, month] = activeMonth.split("-").map(Number);
  document.getElementById("calendar-month-label").textContent =
    monthNames.format(new Date(Date.UTC(year, month - 1, 1)));
  document.getElementById("calendar-date-picker").value = selectedDate;
  calendarWeekdays.replaceChildren();
  calendarDays.replaceChildren();

  ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].forEach((weekday) => {
    const cell = document.createElement("span");
    cell.className = "turf-calendar-weekday";
    cell.textContent = weekday;
    calendarWeekdays.appendChild(cell);
  });

  const firstWeekday = new Date(Date.UTC(year, month - 1, 1)).getUTCDay();
  const daysInMonth = new Date(Date.UTC(year, month, 0)).getUTCDate();
  for (let index = 0; index < firstWeekday; index += 1) {
    const blank = document.createElement("span");
    blank.className = "turf-calendar-blank";
    blank.setAttribute("aria-hidden", "true");
    calendarDays.appendChild(blank);
  }

  const today = getIndiaDateKey();
  for (let day = 1; day <= daysInMonth; day += 1) {
    const date = `${activeMonth}-${String(day).padStart(2, "0")}`;
    const dayData = monthData.calendar[date];
    const button = document.createElement("button");
    button.className = "turf-calendar-day";
    button.type = "button";
    button.setAttribute("role", "gridcell");
    button.setAttribute("aria-pressed", String(date === selectedDate));
    button.setAttribute("aria-label", `${date}${dayData ? `, ${dayData.bookings} bookings` : ""}`);
    if (date === today) button.classList.add("is-today");
    if (dayData?.bookings) button.classList.add("has-bookings");

    const dayNumber = document.createElement("span");
    dayNumber.className = "calendar-day-number";
    dayNumber.textContent = String(day);
    button.appendChild(dayNumber);
    if (dayData?.bookings) {
      const count = document.createElement("span");
      count.className = "calendar-day-count";
      count.textContent = `${dayData.bookings} booking${dayData.bookings === 1 ? "" : "s"}`;
      button.appendChild(count);
    }
    if (dayData?.verifiedSlots) {
      const verified = document.createElement("span");
      verified.className = "calendar-verified-count";
      verified.textContent = `${dayData.verifiedSlots} verified`;
      button.appendChild(verified);
    }
    button.addEventListener("click", () => selectDate(date));
    calendarDays.appendChild(button);
  }

  renderSelectedDate();
}

function selectDate(date) {
  selectedDate = date;
  document.getElementById("calendar-date-picker").value = selectedDate;
  renderCalendar();
}

function renderSelectedDate() {
  if (!monthData) return;
  const dayBookings = monthData.bookings
    .map((booking) => ({
      ...booking,
      slots: booking.slots.filter((slot) => slot.date === selectedDate)
    }))
    .filter((booking) => booking.slots.length);
  const search = document.getElementById("booking-search").value.trim().toLowerCase();
  const visibleBookings = dayBookings.filter((booking) => {
    const searchable = [
      booking.bookingId,
      booking.customer?.name,
      booking.customer?.email,
      booking.customer?.phone,
      booking.type,
      booking.eventName
    ].filter(Boolean).join(" ").toLowerCase();
    return searchable.includes(search);
  });
  const dateLabel = new Date(`${selectedDate}T00:00:00.000Z`).toLocaleDateString("en-IN", {
    weekday: "long",
    day: "numeric",
    month: "long",
    year: "numeric",
    timeZone: "UTC"
  });
  document.getElementById("selected-date-label").textContent = `· ${dateLabel}`;
  document.getElementById("summary-bookings").textContent = String(dayBookings.length);
  document.getElementById("summary-confirmed").textContent = String(
    dayBookings.filter((booking) => booking.status === "confirmed").length
  );
  document.getElementById("summary-verified").textContent = String(
    dayBookings.reduce((total, booking) =>
      total + booking.slots.filter((slot) => slot.checkedIn).length, 0
    )
  );
  document.getElementById("summary-value").textContent = currency.format(
    dayBookings
      .filter((booking) => booking.status === "confirmed")
      .reduce((total, booking) => total + booking.amountInPaise, 0) / 100
  );

  bookingRows.replaceChildren();
  visibleBookings.forEach((booking) => bookingRows.appendChild(createBookingRow(booking)));
  bookingsEmpty.hidden = visibleBookings.length > 0;
  bookingsEmpty.textContent = dayBookings.length
    ? "No bookings match your search."
    : "No bookings are scheduled for this date.";
}

function createBookingRow(booking) {
  const row = document.createElement("tr");
  const referenceCell = document.createElement("td");
  referenceCell.textContent = booking.bookingId;
  if (booking.details?.createdAt) {
    const created = document.createElement("span");
    created.className = "turf-customer-contact";
    created.textContent = `Created ${new Date(booking.details.createdAt).toLocaleString("en-IN")}`;
    referenceCell.appendChild(created);
  }

  const customerCell = document.createElement("td");
  if (booking.customer) {
    const name = document.createElement("span");
    name.className = "turf-customer-name";
    name.textContent = booking.customer.name || "Customer";
    customerCell.appendChild(name);
    [booking.customer.email, booking.customer.phone].filter(Boolean).forEach((value) => {
      const contact = document.createElement("span");
      contact.className = "turf-customer-contact";
      contact.textContent = value;
      customerCell.appendChild(contact);
    });
  } else {
    customerCell.textContent = "Customer details restricted";
  }

  const typeCell = document.createElement("td");
  const bookingType = document.createElement("span");
  bookingType.textContent = booking.eventName
    ? `${booking.type} · ${booking.eventName}`
    : booking.type;
  typeCell.appendChild(bookingType);
  if (booking.details?.notes) {
    const notes = document.createElement("span");
    notes.className = "turf-customer-contact";
    notes.textContent = `Notes: ${booking.details.notes}`;
    typeCell.appendChild(notes);
  }
  const slotsCell = document.createElement("td");
  booking.slots.forEach((slot) => {
    const slotLine = document.createElement("div");
    slotLine.className = "turf-slot-line";
    const time = document.createElement("span");
    time.className = "turf-slot-time";
    time.textContent = slot.price
      ? `${slot.time} · ${currency.format(slot.price)}`
      : slot.time;
    slotLine.appendChild(time);
    if (slot.checkedIn) {
      const verified = document.createElement("span");
      verified.className = "turf-slot-verified";
      verified.textContent = "Entry verified";
      slotLine.appendChild(verified);
    }
    slotsCell.appendChild(slotLine);
  });

  const participantsCell = document.createElement("td");
  participantsCell.textContent = String(booking.participants ?? "—");
  const amountCell = document.createElement("td");
  amountCell.textContent = currency.format(booking.amountInPaise / 100);
  if (booking.details?.subtotalInPaise) {
    const priceBreakdown = document.createElement("span");
    priceBreakdown.className = "turf-customer-contact";
    priceBreakdown.textContent =
      `Subtotal ${currency.format(booking.details.subtotalInPaise / 100)}`;
    amountCell.appendChild(priceBreakdown);
  }
  if (booking.details?.platformFeeInPaise || booking.details?.platformFeeGstInPaise) {
    const fees = document.createElement("span");
    fees.className = "turf-customer-contact";
    fees.textContent =
      `Fees + GST ${currency.format((booking.details.platformFeeInPaise + booking.details.platformFeeGstInPaise) / 100)}`;
    amountCell.appendChild(fees);
  }
  const statusCell = document.createElement("td");
  const status = document.createElement("span");
  status.className = `turf-status-pill ${booking.status === "pending_payment" ? "pending" : booking.status}`;
  status.textContent = booking.status.replace(/_/g, " ");
  statusCell.appendChild(status);
  const payment = document.createElement("span");
  payment.className = "turf-customer-contact";
  payment.textContent = booking.paymentStatus.replace(/_/g, " ");
  statusCell.appendChild(payment);
  if (booking.details) {
    const delivery = document.createElement("span");
    delivery.className = "turf-customer-contact";
    delivery.textContent =
      `Email ${booking.details.emailDeliveryStatus} · WhatsApp ${booking.details.whatsappDeliveryStatus}`;
    statusCell.appendChild(delivery);
  }
  if (booking.details?.whatsappConsent) {
    const consent = document.createElement("span");
    consent.className = "turf-customer-contact";
    consent.textContent = "WhatsApp consent recorded";
    statusCell.appendChild(consent);
  }
  const entryCell = document.createElement("td");
  if (booking.status === "confirmed" && booking.slots.some((slot) => !slot.checkedIn)) {
    entryCell.textContent = getCanVerify() ? "Scan QR to verify" : "Not verified";
  } else if (booking.slots.every((slot) => slot.checkedIn)) {
    entryCell.textContent = "Verified";
  } else {
    entryCell.textContent = "—";
  }

  row.append(
    referenceCell,
    customerCell,
    typeCell,
    slotsCell,
    participantsCell,
    amountCell,
    statusCell,
    entryCell
  );
  return row;
}

async function loadMonth(month) {
  activeMonth = month;
  setAlert("");
  try {
    const response = await window.proFitnessApiFetch(
      `${window.PRO_FITNESS_API_ROUTES.turfDashboard}?month=${encodeURIComponent(month)}`
    );
    const result = await response.json();
    if (!response.ok || !result.success) {
      throw new Error(result.message || "Unable to load the turf calendar.");
    }
    monthData = result;
    document.getElementById("turf-privacy-note").hidden =
      result.permissions.canViewCustomerDetails;
    renderCalendar();
  } catch (error) {
    console.error("Turf booking calendar request failed:", error);
    setAlert(error.message || "Unable to load turf bookings.", true);
    bookingRows.replaceChildren();
    bookingsEmpty.hidden = false;
  }
}

async function verifyEntryToken(token) {
  if (verificationInProgress) return;
  verificationInProgress = true;
  setAlert("Verifying this booking pass...");
  stopScanner();
  try {
    const response = await window.proFitnessApiFetch(
      window.PRO_FITNESS_API_ROUTES.staffTurfCheckIn,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ token })
      }
    );
    const result = await response.json();
    if (response.status === 401) {
      showLoginRedirect(token);
      return;
    }
    if (!response.ok || !result.success) {
      throw new Error(result.message || "Unable to verify this booking pass.");
    }
    if (result.date.slice(0, 7) !== activeMonth) {
      selectedDate = result.date;
      await loadMonth(result.date.slice(0, 7));
    } else {
      selectedDate = result.date;
      renderCalendar();
    }
    setAlert(`${result.message} Booking ${result.bookingId} · ${result.date} · ${result.time}`);
  } catch (error) {
    console.error("Turf entry QR verification failed:", error);
    setAlert(error.message || "Unable to verify this booking pass.", true);
  } finally {
    verificationInProgress = false;
  }
}

function extractToken(value) {
  try {
    const url = new URL(value, window.location.origin);
    const token = url.searchParams.get("checkInToken") ||
      new URLSearchParams(url.hash.slice(1)).get("checkInToken");
    if (token) return token;
  } catch (error) {
    console.error("Scanned QR content was not a valid URL:", error);
  }
  return /^[a-f0-9]{64}$/.test(value) ? value : null;
}

async function scanFrame(detector) {
  if (!cameraStream || scannerCard.hidden) return;
  try {
    const codes = await detector.detect(qrVideo);
    const token = codes.length ? extractToken(codes[0].rawValue) : null;
    if (token) {
      scannerStatus.textContent = "QR detected. Verifying entry...";
      await verifyEntryToken(token);
      return;
    }
  } catch (error) {
    console.error("Unable to read a QR code from the camera:", error);
    scannerStatus.textContent = "Unable to read the QR code. Try using your phone camera to open the pass.";
    stopScanner();
    return;
  }
  cameraFrame = window.requestAnimationFrame(() => scanFrame(detector));
}

async function startScanner() {
  if (!("BarcodeDetector" in window) || !navigator.mediaDevices?.getUserMedia) {
    setAlert("In-page QR scanning is not supported on this device. Use the phone camera to open the QR pass.", true);
    return;
  }
  scannerCard.hidden = false;
  scannerStatus.textContent = "Requesting camera access...";
  try {
    const detector = new BarcodeDetector({ formats: ["qr_code"] });
    cameraStream = await navigator.mediaDevices.getUserMedia({
      video: { facingMode: { ideal: "environment" } },
      audio: false
    });
    qrVideo.srcObject = cameraStream;
    await qrVideo.play();
    scannerStatus.textContent = "Point the camera at the customer's QR pass.";
    cameraFrame = window.requestAnimationFrame(() => scanFrame(detector));
  } catch (error) {
    console.error("Turf QR camera could not be started:", error);
    scannerStatus.textContent = "Camera access was unavailable. Use the phone camera to open the QR pass.";
    stopScanner();
  }
}

function stopScanner() {
  if (cameraFrame) window.cancelAnimationFrame(cameraFrame);
  cameraFrame = 0;
  if (cameraStream) {
    cameraStream.getTracks().forEach((track) => track.stop());
    cameraStream = null;
  }
  qrVideo.srcObject = null;
}

async function initializeDashboard() {
  const params = new URLSearchParams(window.location.search);
  const hashParams = new URLSearchParams(window.location.hash.slice(1));
  const checkInToken = params.get("checkInToken") || hashParams.get("checkInToken");
  const invalidCheckInToken = Boolean(checkInToken && !/^[a-f0-9]{64}$/.test(checkInToken));
  if (invalidCheckInToken) {
    clearCheckInQuery();
  }

  try {
    const response = await window.proFitnessApiFetch("/api/auth/session");
    if (response.status === 401) {
      showLoginRedirect(checkInToken);
      return;
    }
    const result = await response.json();
    if (!response.ok || !result.success) {
      throw new Error(result.message || "Unable to verify sign-in.");
    }
    currentSession = result;
    const staffLabel = STAFF_ROLE_LABELS[result.staffRole];
    const roleLabel = result.role === "staff"
      ? staffLabel || "Staff"
      : result.role.charAt(0).toUpperCase() + result.role.slice(1);
    document.getElementById("turf-role-badge").textContent = roleLabel;
    document.getElementById("turf-role-description").textContent =
      getCanVerify()
        ? "Review bookings and verify entry passes during the booked session."
        : result.role === "user"
          ? "View your own turf bookings and their entry status."
          : "View the turf schedule. Customer contact information is restricted.";
    scanButton.hidden = !getCanVerify();
    if (checkInToken && !getCanVerify()) {
      showLoginRedirect(checkInToken);
      return;
    }

    accessStatus.hidden = true;
    dashboard.hidden = false;
    await loadMonth(activeMonth);
    if (invalidCheckInToken) setAlert("This QR entry pass is invalid.", true);
    if (checkInToken && /^[a-f0-9]{64}$/.test(checkInToken)) {
      clearCheckInQuery();
      await verifyEntryToken(checkInToken);
    }
  } catch (error) {
    console.error("Turf dashboard sign-in check failed:", error);
    accessStatus.textContent = error.message || "Unable to verify sign-in.";
  }
}

document.getElementById("previous-month").addEventListener("click", () => {
  const [year, month] = activeMonth.split("-").map(Number);
  const previous = new Date(Date.UTC(year, month - 2, 1));
  activeMonth = previous.toISOString().slice(0, 7);
  selectedDate = `${activeMonth}-01`;
  loadMonth(activeMonth);
});

document.getElementById("next-month").addEventListener("click", () => {
  const [year, month] = activeMonth.split("-").map(Number);
  const next = new Date(Date.UTC(year, month, 1));
  activeMonth = next.toISOString().slice(0, 7);
  selectedDate = `${activeMonth}-01`;
  loadMonth(activeMonth);
});

document.getElementById("calendar-date-picker").addEventListener("change", (event) => {
  const date = event.target.value;
  if (!date) return;
  if (date.slice(0, 7) !== activeMonth) {
    selectedDate = date;
    loadMonth(date.slice(0, 7));
  } else {
    selectDate(date);
  }
});

document.getElementById("booking-search").addEventListener("input", renderSelectedDate);
scanButton.addEventListener("click", startScanner);
document.getElementById("close-scanner").addEventListener("click", () => {
  stopScanner();
  scannerCard.hidden = true;
});

document.getElementById("turf-logout").addEventListener("click", async () => {
  const button = document.getElementById("turf-logout");
  button.disabled = true;
  try {
    const response = await window.proFitnessApiFetch("/api/auth/logout", { method: "POST" });
    const result = await response.json();
    if (!response.ok || !result.success) {
      throw new Error(result.message || "Unable to sign out.");
    }
    ["userLoggedIn", "userEmail", "userPhone", "adminLoggedIn", "adminEmail", "adminPhone",
      "staffLoggedIn", "staffEmail", "staffPhone", "staffRole"]
      .forEach((key) => localStorage.removeItem(key));
    window.location.replace("gym.html");
  } catch (error) {
    console.error("Turf dashboard sign-out failed:", error);
    setAlert(error.message || "Unable to sign out.", true);
    button.disabled = false;
  }
});

const menuButton = document.querySelector(".turf-dashboard-header .hamburger");
const navLinks = document.querySelector(".turf-dashboard-header .nav-links");
menuButton.addEventListener("click", () => {
  const open = navLinks.classList.toggle("show");
  menuButton.setAttribute("aria-expanded", String(open));
});

window.addEventListener("pagehide", stopScanner);
initializeDashboard();
