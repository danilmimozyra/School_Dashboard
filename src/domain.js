export const CATEGORIES = {
  equipment: "Technika",
  lighting: "Osvětlení",
  furniture: "Nábytek",
  plumbing: "Voda a topení",
  building: "Budova",
  other: "Ostatní",
};
export const STATUSES = {
  new: "Nová",
  in_progress: "V řešení",
  resolved: "Vyřešená",
};
export const PRIORITIES = {
  low: "Nízká",
  normal: "Běžná",
  high: "Vysoká",
  urgent: "Havárie",
};
export const ROLES = {
  teacher: "Učitel",
  caretaker: "Technik",
  admin: "Administrátor",
};
export const DEADLINE_HOURS = { low: 168, normal: 72, high: 24, urgent: 4 };
export const MAX_IMAGE_BYTES = 5 * 1024 * 1024;
export const PAGE_SIZE = 8;

// Checks whether the user can manage repairs.
export function canManage(user) {
  return ["caretaker", "admin"].includes(user?.role);
}
// Returns the status changes available to this user.
export function transitions(report, user) {
  if (!canManage(user)) return [];
  return (
    { new: ["in_progress"], in_progress: ["resolved"], resolved: ["new"] }[
      report.status
    ] ?? []
  );
}

// Calculates the repair deadline, overdue flag, and queue score.
export function triage(report, now = Date.now()) {
  const start = Date.parse(report.openedAt || report.createdAt);
  const due = start + DEADLINE_HOURS[report.priority] * 3_600_000;
  const age = Math.max(0, now - start);
  const base = { low: 10, normal: 30, high: 60, urgent: 90 }[report.priority];
  return {
    due,
    overdue: report.status !== "resolved" && now > due,
    score:
      report.status === "resolved"
        ? -1
        : base +
          Math.min(
            50,
            Math.floor(
              (age / (DEADLINE_HOURS[report.priority] * 3_600_000)) * 10,
            ),
          ),
  };
}

// Filters and sorts reports without changing the original array.
export function selectReports(reports, filters, now = Date.now()) {
  const query = normalize(filters.query || "").trim();
  return reports
    .filter((r) => {
      const text = normalize(
        `${r.id} ${r.title} ${r.location} ${r.description} ${r.reporter.name}`,
      );
      return (
        (!query || text.includes(query)) &&
        (!filters.status || r.status === filters.status) &&
        (!filters.category || r.category === filters.category) &&
        (!filters.priority || r.priority === filters.priority) &&
        (!filters.mine || r.reporter.id === filters.userId) &&
        (!filters.overdue || triage(r, now).overdue)
      );
    })
    .sort((a, b) => {
      if (filters.sort === "oldest")
        return (
          Date.parse(a.createdAt) - Date.parse(b.createdAt) ||
          a.id.localeCompare(b.id)
        );
      if (filters.sort === "newest")
        return (
          Date.parse(b.createdAt) - Date.parse(a.createdAt) ||
          a.id.localeCompare(b.id)
        );
      return (
        triage(b, now).score - triage(a, now).score ||
        Date.parse(a.createdAt) - Date.parse(b.createdAt) ||
        a.id.localeCompare(b.id)
      );
    });
}

// Prepares text for case- and accent-insensitive searching.
export function normalize(value) {
  return value
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLocaleLowerCase("cs");
}

// Returns field errors for a new report.
export function validateReport(input) {
  const errors = {};
  if (
    typeof input.title !== "string" ||
    input.title.trim().length < 5 ||
    input.title.trim().length > 100
  )
    errors.title = "Zadejte název o délce 5–100 znaků.";
  if (
    typeof input.location !== "string" ||
    input.location.trim().length < 2 ||
    input.location.trim().length > 60
  )
    errors.location = "Zadejte místo o délce 2–60 znaků.";
  if (
    typeof input.description !== "string" ||
    input.description.trim().length < 10 ||
    input.description.trim().length > 2000
  )
    errors.description = "Popište závadu v 10–2000 znacích.";
  if (!Object.hasOwn(CATEGORIES, input.category))
    errors.category = "Vyberte kategorii.";
  if (!Object.hasOwn(PRIORITIES, input.priority))
    errors.priority = "Vyberte naléhavost.";
  return errors;
}

// Validates a status change and its required explanation.
export function validateTransition(report, next, user, note = "") {
  if (!transitions(report, user).includes(next))
    return "Tato změna stavu není povolena.";
  if ((next === "resolved" || next === "new") && note.trim().length < 5)
    return "Doplňte alespoň 5 znaků: co bylo opraveno, nebo proč závadu znovu otevíráte.";
  if (note.trim().length > 1000) return "Poznámka může mít nejvýše 1000 znaků.";
  return null;
}

// Checks the structure of an authenticated user's profile.
export function isUser(user) {
  return (
    user &&
    typeof user.id === "string" &&
    typeof user.name === "string" &&
    typeof user.email === "string" &&
    Object.hasOwn(ROLES, user.role)
  );
}
// Checks a public user reference containing an ID and name.
function isActor(actor) {
  return (
    actor && typeof actor.id === "string" && typeof actor.name === "string"
  );
}
// Checks the structure of a report received from the API.
export function isReport(r) {
  return (
    r &&
    typeof r.id === "string" &&
    Number.isInteger(r.version) &&
    r.version > 0 &&
    typeof r.title === "string" &&
    typeof r.description === "string" &&
    typeof r.location === "string" &&
    Object.hasOwn(CATEGORIES, r.category) &&
    Object.hasOwn(STATUSES, r.status) &&
    Object.hasOwn(PRIORITIES, r.priority) &&
    isActor(r.reporter) &&
    (r.assignedTo === null || isActor(r.assignedTo)) &&
    Number.isFinite(Date.parse(r.createdAt)) &&
    Number.isFinite(Date.parse(r.updatedAt)) &&
    Number.isFinite(Date.parse(r.openedAt)) &&
    (r.photoUrl === null || typeof r.photoUrl === "string") &&
    Array.isArray(r.history) &&
    r.history.every(
      (h) =>
        h &&
        Object.hasOwn(STATUSES, h.status) &&
        isActor(h.actor) &&
        Number.isFinite(Date.parse(h.at)) &&
        typeof h.note === "string",
    )
  );
}
